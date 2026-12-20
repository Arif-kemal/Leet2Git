import {repositoryVisibility} from "./repositories.js";
import {classifyRateLimit,githubRequest} from "./api.js";
import {getManagedFiles,hashManagedContent,managedSubmissionPaths,parseManagedMetadata,planManagedSubmission} from "./managed-submission-files.js";
import {indexEntryFromMetadata,IndexConflictError,inspectReadmeIndex,updateReadmeIndex} from "./readme-index.js";
import {generateSubmissionFiles,isSafeSubmissionPath,submissionFolder} from "./submission-files.js";
import {normalizeProblem,normalizeSubmission} from "./submission.js";

export class GitHubSyncError extends Error{
    constructor(code,message){
        super(message);
        this.code=code;
    }
}

function invalidResponse(){
    return new GitHubSyncError("invalidResponse","GitHub returned an invalid synchronization response.");
}

function validObjectId(value,length){
    return typeof value==="string" && [40,64].includes(value.length) && !/[^0-9a-f]/i.test(value) &&
        (length===undefined || value.length===length);
}

function objectId(value,length){
    //git names SHA-1 and SHA-256 objects with full hexadecimal IDs
    if(!validObjectId(value,length)){
        throw new GitHubSyncError("unsupportedObjectId","GitHub returned an unsupported or inconsistent Git object ID.");
    }
    return value.toLowerCase();
}

function branchSegments(branch){
    if(typeof branch!=="string" || !branch.isWellFormed() || branch==="@" || branch.includes("..") ||
        branch.includes("@{") || branch.endsWith(".") || /[\x00-\x20\x7f~^:?*\[\\]/.test(branch) ||
        branch.split("/").some((part)=>!part || part.startsWith(".") || part.endsWith(".lock"))){
        throw new GitHubSyncError("invalidResponse","GitHub returned an invalid branch name.");
    }
    return branch.split("/").map(encodeURIComponent).join("/");
}

async function classifySyncError(response){
    const {status}=response;
    const data=[403,409,422].includes(status)?await response.json().catch(()=>null):undefined;
    const rateLimit=await classifyRateLimit(response,data);
    if(rateLimit){
        return rateLimit;
    }
    if(data){
        const details=Array.isArray(data?.errors)?data.errors.map((error)=>error?.message):[];
        const message=[data?.message,...details].filter((text)=>typeof text==="string").join(" ");
        if(/protected branch|branch protection|repository rule violations?|\bGH006\b|\bGH013\b/i.test(message)){
            return {code:"branchProtected"};
        }
        if(/not a fast[ -]forward|non[ -]fast[ -]forward/i.test(message)){
            return {code:"branchChanged"};
        }
    }
}

function repositoryRequest(accessToken,repository){
    const {id,owner,name}=repository;
    if(!Number.isSafeInteger(id) || id<=0 || typeof owner!=="string" || !owner || /[^a-z0-9_-]/i.test(owner) || typeof name!=="string" ||
        !name || /[^a-z0-9._-]/i.test(name) || name==="." || name===".."){
        throw new GitHubSyncError("invalidResponse","GitHub returned an invalid repository destination.");
    }
    return (path,method="GET",body)=>githubRequest(`/repos/${owner}/${name}${path}`,{
        method,body:body===undefined?undefined:JSON.stringify(body),
        headers:{Authorization:`Bearer ${accessToken}`,"Content-Type":"application/json"},
        cache:"no-store",signal:AbortSignal.timeout(20000),redirect:"error",includeHeaders:true,
        classifyError:classifySyncError
    });
}

function referenceSha(data,branch,length){
    if(data?.ref!==`refs/heads/${branch}` || data.object?.type!=="commit"){
        throw invalidResponse();
    }
    return objectId(data.object.sha,length);
}

async function getReferenceSha(request,branch,length){
    const {data}=await request(`/git/ref/heads/${branchSegments(branch)}`);
    return referenceSha(data,branch,length);
}

function validTree(tree){
    return Array.isArray(tree) && tree.every((entry)=>typeof entry?.path==="string" && entry.path && !entry.path.includes("/"));
}

async function getTree(request,sha,cache){
    const cached=cache?.get("tree",sha);
    if(validTree(cached)){
        return cached;
    }
    const {data}=await request(`/git/trees/${sha}`);
    if(objectId(data?.sha,sha.length)!==sha || !validTree(data.tree)){
        throw invalidResponse();
    }
    if(data.truncated!==false){
        throw new GitHubSyncError("incompleteTree","GitHub did not return a complete tree. The target paths could not be checked.");
    }
    if(cache){
        const entries=await verifiedTreeEntries(data.tree,sha).catch(()=>undefined);
        if(entries){
            cache.set("tree",sha,entries);
        }
    }
    return data.tree;
}

function fileConflict(){
    return new GitHubSyncError("fileConflict","A target path conflicts with existing files. The repository was not updated.");
}

function comparableName(name){
    return name.replace(/[ .]+$/,"").toLowerCase();
}

function findEntry(tree,name){
    const matches=tree.filter((entry)=>comparableName(entry.path)===name.toLowerCase());
    if(matches.length>1 || (matches.length===1 && matches[0].path!==name)){
        throw fileConflict();
    }
    return matches[0];
}

const encoder=new TextEncoder();
const gitModes=new Map([["040000","tree"],["100644","blob"],["100755","blob"],["120000","blob"],["160000","commit"]]);

async function gitObjectId(type,bytes,length){
    const header=encoder.encode(`${type} ${bytes.length}\0`);
    const input=new Uint8Array(header.length+bytes.length);
    input.set(header);
    input.set(bytes,header.length);
    const hash=await crypto.subtle.digest(length===40?"SHA-1":"SHA-256",input);
    return Array.from(new Uint8Array(hash),(byte)=>byte.toString(16).padStart(2,"0")).join("");
}

function blobId(content,length){
    return gitObjectId("blob",typeof content==="string"?encoder.encode(content):content,length);
}

async function verifiedTreeEntries(tree,sha){
    if(tree.length>512){
        return;
    }
    const entries=[];
    const parts=[];
    let size=0;
    for(const {path,mode,type,sha:entryId,size:entrySize} of tree){
        if(!path.isWellFormed() || path.includes("\0") || !gitModes.has(mode) || gitModes.get(mode)!==type || !validObjectId(entryId,sha.length) ||
            (entrySize!==undefined && (!Number.isSafeInteger(entrySize) || entrySize<0))){
            return;
        }
        const name=encoder.encode(`${mode.replace(/^0/,"")} ${path}\0`);
        const id=Uint8Array.from(entryId.match(/../g),(byte)=>parseInt(byte,16));
        parts.push(name,id);
        size+=name.length+id.length;
        if(size>64*1024){
            return;
        }
        entries.push({path,mode,type,sha:entryId,size:entrySize});
    }
    const content=new Uint8Array(size);
    let offset=0;
    for(const part of parts){
        content.set(part,offset);
        offset+=part.length;
    }
    //only retain a tree if the entries reconstruct its Git object ID
    if(await gitObjectId("tree",content,sha.length)===sha){
        return entries;
    }
}

async function getProblemTree(readTree,rootSha,directories){
    let tree=await readTree(rootSha);
    //walk just the relevant directories without scanning the whole repository
    for(const directory of directories){
        const entry=findEntry(tree,directory);
        if(!entry){
            return [];
        }
        if(entry.type!=="tree" || entry.mode!=="040000"){
            throw fileConflict();
        }
        tree=await readTree(objectId(entry.sha,rootSha.length));
    }
    return tree;
}

export async function getProblemNotesUrl({accessToken,repository,problem,objectCache}){
    const folder=submissionFolder(normalizeProblem(problem));
    const name="NOTES.md";
    const path=`${folder}/${name}`;
    const branch=repository.defaultBranch;
    const request=repositoryRequest(accessToken,repository);
    const head=await getReferenceSha(request,branch);
    const root=await getCommitTree(request,head,objectCache);
    const tree=await getProblemTree((sha)=>getTree(request,sha,objectCache),root,folder.split("/"));
    const entry=findEntry(tree,name);
    if(entry && (entry.type!=="blob" || !["100644","100755"].includes(entry.mode))){
        throw fileConflict();
    }
    const base=`https://github.com/${repository.owner}/${repository.name}`;
    const branchPath=encodeURIComponent(branch);
    //prefill the full path so notes can come before the first solution
    return entry?`${base}/edit/${branchPath}/${path}`:`${base}/new/${branchPath}?${new URLSearchParams({filename:path})}`;
}

async function inspectFiles(readTree,rootSha,files){
    const directories=files[0].path.split("/").slice(0,-1);
    const tree=await getProblemTree(readTree,rootSha,directories);
    const entries=files.map(({path})=>findEntry(tree,path.split("/").at(-1)));
    if(entries.every((entry)=>!entry)){
        return false;
    }
    for(const [index,entry] of entries.entries()){
        if(entry?.type!=="blob" || !["100644","100755"].includes(entry.mode) ||
            objectId(entry.sha,rootSha.length)!==await blobId(files[index].content,rootSha.length)){
            throw fileConflict();
        }
    }
    return true;
}

function managedBlobSha(entry,length){
    if(entry?.type!=="blob" || entry.mode!=="100644"){
        throw fileConflict();
    }
    return objectId(entry.sha,length);
}

function matchesBlobSize(size,entry){
    return Number.isSafeInteger(size) && size>=0 && (entry.size===undefined || size===entry.size);
}

async function getManagedBlob(request,entry,length){
    const sha=managedBlobSha(entry,length);
    const {data}=await request(`/git/blobs/${sha}`);
    if(data?.encoding!=="base64" || typeof data.content!=="string" || objectId(data.sha,length)!==sha ||
        !matchesBlobSize(data.size,entry)){
        throw invalidResponse();
    }
    let bytes;
    try{
        bytes=Uint8Array.from(atob(data.content),(character)=>character.charCodeAt(0));
    }catch{
        throw invalidResponse();
    }
    if(bytes.length!==data.size || await blobId(bytes,length)!==sha){
        throw invalidResponse();
    }
    return bytes;
}

function decodeUtf8(bytes){
    return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);
}

function matchesProblem(metadata,submission){
    const problem=metadata?.problem;
    if(metadata?.version!==1 || !metadata.files || !metadata.languages || !problem){
        return false;
    }
    return !submission || (problem.id===submission.problemId && problem.title===submission.problemTitle &&
        problem.slug===submission.problemSlug && problem.difficulty===submission.difficulty && problem.url===submission.problemUrl);
}

async function readProblemMetadata(request,tree,length,submission,cache){
    const entry=findEntry(tree,".leet2git.json");
    if(entry){
        const sha=managedBlobSha(entry,length);
        const cached=cache?.get("metadata",sha);
        if(matchesBlobSize(cached?.size,entry) && matchesProblem(cached.metadata,submission)){
            return cached.metadata;
        }
        const bytes=await getManagedBlob(request,entry,length);
        try{
            const metadata=await parseManagedMetadata(decodeUtf8(bytes),submission);
            cache?.set("metadata",sha,{size:bytes.length,metadata});
            return metadata;
        }catch{
            throw new GitHubSyncError("invalidManagedMetadata","Leet2Git could not verify the existing submission metadata.");
        }
    }
}

async function managedBlobHash(request,entry,length,cache,expectedHash){
    const sha=managedBlobSha(entry,length);
    const proof=cache?.get("proof",sha);
    if(matchesBlobSize(proof?.size,entry) && validObjectId(expectedHash,64) && proof.hash===expectedHash){
        return expectedHash;
    }
    const bytes=await getManagedBlob(request,entry,length);
    const hash=await hashManagedContent(bytes);
    cache?.set("proof",sha,{size:bytes.length,hash});
    return hash;
}

async function verifyManagedFiles(request,tree,length,submission,paths,metadata,cache){
    const {readmePath,solutionPaths}=paths;
    const entryFor=(path)=>findEntry(tree,path.split("/").at(-1));
    const pathsToCheck=[readmePath,...Object.values(solutionPaths)];
    const managedNames=new Set(pathsToCheck.map((path)=>path.split("/").at(-1).toLowerCase()));
    if(tree.some(({path})=>{
        const name=comparableName(path);
        return /^(?:readme(?:\.[a-z0-9]+)?|solution\.[a-z0-9+_-]+)$/.test(name) && !managedNames.has(name);
    })){
        throw fileConflict();
    }
    const candidates=new Map(pathsToCheck.map((path)=>[path,entryFor(path)]));
    const managed=new Map(metadata?getManagedFiles(metadata,submission).map(({path,hash})=>[path,hash]):[]);
    //every reserved path must agree with the ownership record before we update anything
    for(const [path,entry] of candidates){
        if(Boolean(entry)!==managed.has(path)){
            throw fileConflict();
        }
    }
    for(const [path,hash] of managed){
        if(await managedBlobHash(request,candidates.get(path),length,cache,hash)!==hash){
            throw fileConflict();
        }
    }
}

async function inspectManagedFiles(request,readTree,rootSha,submission,paths,cache){
    const tree=await getProblemTree(readTree,rootSha,paths.folder.split("/"));
    const metadata=await readProblemMetadata(request,tree,rootSha.length,submission,cache);
    await verifyManagedFiles(request,tree,rootSha.length,submission,paths,metadata,cache);
    try{
        return await planManagedSubmission(submission,metadata);
    }catch(error){
        if(error instanceof TypeError){
            throw new GitHubSyncError("submissionConflict",error.message);
        }
        throw error;
    }
}

async function readIndexEntries(request,readTree,rootSha,root,currentFolder,cache){
    const entries=[];
    //only inspect the direct problem folders under the three managed difficulties
    for(const difficulty of ["Easy","Medium","Hard"]){
        const group=findEntry(root,difficulty);
        if(group?.type!=="tree" || group.mode!=="040000"){
            continue;
        }
        const problems=await readTree(objectId(group.sha,rootSha.length));
        for(const problem of problems){
            const folder=`${difficulty}/${problem.path}`;
            if(folder===currentFolder || !/^\d{4,16}-[a-z0-9][a-z0-9-]*$/.test(problem.path) ||
                !isSafeSubmissionPath(folder) || problem.type!=="tree" || problem.mode!=="040000"){
                continue;
            }
            const tree=await readTree(objectId(problem.sha,rootSha.length));
            const metadata=await readProblemMetadata(request,tree,rootSha.length,undefined,cache);
            if(metadata){
                const entry=indexEntryFromMetadata(metadata);
                const paths=managedSubmissionPaths(entry);
                if(paths.folder!==folder){
                    throw fileConflict();
                }
                findEntry(problems,problem.path);
                await verifyManagedFiles(request,tree,rootSha.length,entry,paths,metadata,cache);
                entries.push(entry);
            }
        }
    }
    return entries;
}

async function planIndexUpdate(request,readTree,rootSha,folder,metadata,allowInitialize,reuseEntries,cache){
    const indexPath="README.md";
    let indexReady=false;
    try{
        const root=await readTree(rootSha);
        if(root.some(({path})=>{
            const name=comparableName(path);
            return /^readme(?:\.[a-z0-9]+)?$/.test(name) && name!=="readme.md";
        })){
            return {indexWarning:"README index skipped because another root README filename is present."};
        }
        const entry=findEntry(root,indexPath);
        const content=entry?decodeUtf8(await getManagedBlob(request,entry,rootSha.length)):undefined;
        const inspection=await inspectReadmeIndex(content);
        indexReady=inspection.state==="managed";
        if(!indexReady && !allowInitialize){
            return {indexWarning:"The README index is missing. Verify the root README, then enable indexing again to approve initialization."};
        }

        const current=indexEntryFromMetadata(metadata);
        let entries=inspection.entries;
        if(indexReady && reuseEntries){
            const previous=entries.find(({problemId})=>problemId===current.problemId);
            if(previous && (previous.problemSlug!==current.problemSlug || previous.difficulty!==current.difficulty)){
                throw fileConflict();
            }
            entries=entries.filter(({problemId})=>problemId!==current.problemId);
        }else{
            entries=await readIndexEntries(request,readTree,rootSha,root,folder,cache);
        }
        const updated=await updateReadmeIndex(content,[...entries,current],{allowInitialize,inspection});
        if(updated===content){
            return {indexReady:true,indexVerified:true};
        }
        return {file:{path:indexPath,content:updated},indexReady:true,indexVerified:true,indexUpdated:true};
    }catch(error){
        const {status}=error;
        if(error.rateLimited || error.code==="network" || [401,408,429].includes(status) || (status>=500 && status<600)){
            throw error;
        }
        const indexWarning=error instanceof IndexConflictError?`README index skipped. ${error.message}`:
            "README index skipped because Leet2Git could not verify the root README or managed problem data.";
        return {...(indexReady?{indexReady:true}:{}),indexWarning};
    }
}

function synced(repository,commitSha){
    return {state:"synced",commitSha,commitUrl:`https://github.com/${repository.owner}/${repository.name}/commit/${commitSha}`};
}

function branchChanged(){
    return new GitHubSyncError("branchChanged","The remote branch changed during synchronization. Try again from the latest version.");
}

function branchProtected(){
    return new GitHubSyncError("branchProtected","GitHub protects this branch. Direct synchronization is unavailable.");
}

export async function synchronizeSubmission(options){
    const files=generateSubmissionFiles(options.submission);
    return synchronizeFiles(options,async(request,readTree,rootSha)=>({files:await inspectFiles(readTree,rootSha,files)?[]:files}));
}

export async function synchronizeManagedSubmission(options){
    const submission=normalizeSubmission(options.submission);
    const paths=managedSubmissionPaths(submission);
    const cache=options.objectCache;
    return synchronizeFiles(options,async(request,readTree,rootSha,{branch,sha})=>{
        const {files,metadata}=await inspectManagedFiles(request,readTree,rootSha,submission,paths,cache);
        if(!files.length || !options.readmeIndex){
            return {files,metadata};
        }
        const {allowInitialize,verifiedHead}=options.readmeIndex;
        const reuseEntries=verifiedHead?.branch===branch && verifiedHead.sha===sha;
        const {file,...indexResult}=await planIndexUpdate(request,readTree,rootSha,paths.folder,metadata,allowInitialize===true,reuseEntries,cache);
        return {files:file?[...files,file]:files,metadata,...indexResult};
    });
}

async function getCommitTree(request,sha,cache){
    const cached=cache?.get("commit",sha);
    if(validObjectId(cached,sha.length)){
        return cached.toLowerCase();
    }
    const {data:commit}=await request(`/git/commits/${sha}`);
    if(objectId(commit?.sha,sha.length)!==sha){
        throw invalidResponse();
    }
    const tree=objectId(commit.tree?.sha,sha.length);
    cache?.set("commit",sha,tree);
    return tree;
}

async function rememberPublishedFiles(cache,files,metadata,length){
    if(!metadata){
        return;
    }
    for(const {path,content} of files){
        if(!path.includes("/") || content.length>64*1024){
            continue;
        }
        const name=path.split("/").at(-1);
        const bytes=encoder.encode(content);
        const sha=await blobId(bytes,length);
        //reuse generated content only when a later verified tree names the same Git blob
        if(name===".leet2git.json"){
            cache.set("metadata",sha,{size:bytes.length,metadata});
        }else if(Object.hasOwn(metadata.files,name)){
            cache.set("proof",sha,{size:bytes.length,hash:metadata.files[name]});
        }
    }
}

async function synchronizeFiles({accessToken,repository,objectCache,commitMessage="Add Leet2Git solution",
    beforeWrite=()=>{},recordReferenceUpdate=()=>{}},planFiles){
    const {defaultBranch:branch}=repository;
    const refPath=`/git/refs/heads/${branchSegments(branch)}`;
    const request=repositoryRequest(accessToken,repository);
    let previousSha;
    try{
        previousSha=await getReferenceSha(request,branch);
    }catch(error){
        if(error.status===409){
            throw new GitHubSyncError("initialCommitRequired","The repository needs an initial commit before synchronization.");
        }
        throw error;
    }

    const baseTreeSha=await getCommitTree(request,previousSha,objectCache);
    const trees=new Map();
    const readTree=(sha)=>{
        if(!trees.has(sha)){
            trees.set(sha,getTree(request,sha,objectCache));
        }
        return trees.get(sha);
    };
    const {files,metadata,...indexResult}=await planFiles(request,readTree,baseTreeSha,{branch,sha:previousSha});
    if(files.length===0){
        return {state:"unchanged"};
    }

    async function checkRepository(){
        const {data:currentRepository}=await request("");
        if(currentRepository?.id!==repository.id){
            throw new GitHubSyncError("repositoryChanged","The GitHub repository changed during synchronization. Refresh repositories before trying again.");
        }
        if(repository.visibility!==undefined && repositoryVisibility(currentRepository)!==repository.visibility){
            throw new GitHubSyncError("visibilityChanged","Review the repository visibility before syncing.");
        }
        if(currentRepository.default_branch!==branch){
            throw branchChanged();
        }
    }

    //GitHub stores uploaded objects even before the branch reference is updated
    if(repository.visibility!==undefined){
        await checkRepository();
    }
    await beforeWrite();
    //build on the current tree to preserve unrelated files and learning notes
    const newTree=await request("/git/trees","POST",{
        base_tree:baseTreeSha,tree:files.map((file)=>({...file,mode:"100644",type:"blob"}))
    });
    const treeSha=objectId(newTree.data?.sha,previousSha.length);
    if(newTree.status!==201 || treeSha===baseTreeSha){
        throw invalidResponse();
    }

    await beforeWrite();
    const commit=await request("/git/commits","POST",{message:commitMessage,tree:treeSha,parents:[previousSha]});
    const commitSha=objectId(commit.data?.sha,previousSha.length);
    if(commit.status!==201 || commitSha===previousSha || objectId(commit.data.tree?.sha,previousSha.length)!==treeSha ||
        !Array.isArray(commit.data.parents) || commit.data.parents.length!==1 ||
        objectId(commit.data.parents[0]?.sha,previousSha.length)!==previousSha){
        throw invalidResponse();
    }

    await recordReferenceUpdate({branch,previousSha,commitSha,...indexResult});
    await checkRepository();
    //ref updates have no expected-old-SHA field, so check the head again just before the fast-forward request
    const {data:currentBranch}=await request(`/branches/${encodeURIComponent(branch)}`);
    if(currentBranch?.name!==branch || typeof currentBranch.protected!=="boolean"){
        throw invalidResponse();
    }
    if(objectId(currentBranch.commit?.sha,previousSha.length)!==previousSha){
        throw branchChanged();
    }
    if(currentBranch.protected){
        throw branchProtected();
    }
    await beforeWrite();
    try{
        const updated=await request(refPath,"PATCH",{sha:commitSha,force:false});
        if(updated.status!==200 || referenceSha(updated.data,branch,previousSha.length)!==commitSha){
            throw invalidResponse();
        }
    }catch(error){
        if(error.status===undefined || error.status===408 || error.status>=500){
            const uncertain=new GitHubSyncError("referenceUpdateUncertain","GitHub could not confirm the branch update. Verify it before trying again.");
            uncertain.outcomeUnknown=true;
            uncertain.retryAfterMs=error.retryAfterMs;
            uncertain.retryAt=error.retryAt;
            throw uncertain;
        }
        if(error.code==="branchProtected"){
            throw branchProtected();
        }
        if(error.code==="branchChanged" || error.status===409){
            throw branchChanged();
        }
        throw error;
    }
    if(objectCache){
        objectCache.set("commit",commitSha,treeSha);
        await rememberPublishedFiles(objectCache,files,metadata,commitSha.length).catch(()=>{});
    }
    return {...synced(repository,commitSha),...indexResult};
}

export async function verifyReferenceUpdate({accessToken,repository,pending}){
    const request=repositoryRequest(accessToken,repository);
    const {branch}=pending;
    const previousSha=objectId(pending.previousSha);
    const commitSha=objectId(pending.commitSha,previousSha.length);
    const headSha=await getReferenceSha(request,branch,previousSha.length);
    if(headSha===commitSha){
        return synced(repository,commitSha);
    }
    if(headSha===previousSha){
        return {state:"notApplied"};
    }
    const {data}=await request(`/compare/${commitSha}...${headSha}?per_page=1`);
    if(objectId(data?.base_commit?.sha,commitSha.length)!==commitSha){
        throw invalidResponse();
    }
    if(data.status==="ahead" && objectId(data.merge_base_commit?.sha,commitSha.length)===commitSha){
        return synced(repository,commitSha);
    }
    if(data.status==="behind" || data.status==="diverged"){
        return {state:"notApplied"};
    }
    throw invalidResponse();
}
