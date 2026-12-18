import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {test} from "node:test";
import {getSampleSubmission} from "../dev/submission-samples.js";
import {sampleSubmission as legacySample} from "../dev/sample-submission.js";
import {createGitObjectCache} from "../src/github/git-object-cache.js";
import {planManagedSubmission} from "../src/github/managed-submission-files.js";
import {generateSubmissionFiles} from "../src/github/submission-files.js";
import {getProblemNotesUrl,synchronizeManagedSubmission} from "../src/github/synchronization.js";

const repository={id:42,owner:"test-user",name:"test-repo",defaultBranch:"trunk"};
const folder="Easy/0009-palindrome-number";
const solution=`${folder}/solution.py`;
const javascript=`${folder}/solution.js`;
const readme=`${folder}/README.md`;
const metadata=`${folder}/.leet2git.json`;
const notes=`${folder}/NOTES.md`;

function gitBlobId(content){
    return createHash("sha1").update(`blob ${Buffer.byteLength(content)}\0`).update(content).digest("hex");
}

function mockRepository(context,{folder:problemFolder=folder,files={},modes={},overrides={}}={}){
    const [difficulty,problem]=problemFolder.split("/");
    const contents=new Map(Object.entries({"README.md":"Root README\n",[`${problemFolder}/NOTES.md`]:"Study notes\n",...files}));
    const commits=[];
    const requests=[];
    const ids=()=>[1,2,3,4].map((offset)=>(commits.length*10+offset).toString(16).padStart(40,"0"));
    let stagedFiles;
    const makeTree=(sha,...tree)=>({sha,tree,truncated:false});
    const treeEntry=(path,sha)=>({path,sha,mode:"040000",type:"tree"});
    const ref=(sha)=>({ref:"refs/heads/trunk",object:{type:"commit",sha}});
    context.mock.method(globalThis,"fetch",async(request)=>{
        const {pathname,origin}=new URL(request.url);
        const basePath="/repos/test-user/test-repo";
        assert.equal(origin,"https://api.github.com");
        assert.ok(pathname===basePath || pathname.startsWith(`${basePath}/`));
        const path=pathname.slice(basePath.length);
        const route=`${request.method} ${path}`;
        requests.push(route);
        if(Object.hasOwn(overrides,route)){
            return overrides[route](request);
        }
        const [head,root,difficultyTree,problemTree]=ids();
        const nextCommit=(commits.length*10+11).toString(16).padStart(40,"0");
        const nextTree=(commits.length*10+12).toString(16).padStart(40,"0");
        if(route==="GET /git/ref/heads/trunk"){
            return Response.json(ref(head));
        }
        if(route===`GET /git/commits/${head}`){
            return Response.json({sha:head,tree:{sha:root}});
        }
        if(route===`GET /git/trees/${root}`){
            return Response.json(makeTree(root,treeEntry(difficulty,difficultyTree),{path:"README.md",type:"blob",mode:"100644",sha:gitBlobId(contents.get("README.md"))}));
        }
        if(route===`GET /git/trees/${difficultyTree}`){
            return Response.json(makeTree(difficultyTree,treeEntry(problem,problemTree)));
        }
        if(route===`GET /git/trees/${problemTree}`){
            const entries=[...contents].filter(([path])=>path.startsWith(`${problemFolder}/`)).map(([path,content])=>
                ({path:path.slice(problemFolder.length+1),sha:gitBlobId(content),type:"blob",mode:modes[path]??"100644",size:Buffer.byteLength(content)}));
            return Response.json(makeTree(problemTree,...entries));
        }
        if(route.startsWith("GET /git/blobs/")){
            const sha=path.split("/").at(-1);
            const content=[...contents.values()].find((candidate)=>gitBlobId(candidate)===sha);
            assert.equal(typeof content,"string");
            const bytes=Buffer.from(content);
            const encoded=bytes.toString("base64").match(/.{1,60}/g)?.join("\n")??"";
            return Response.json({sha,encoding:"base64",size:bytes.length,content:encoded});
        }
        if(route==="POST /git/trees"){
            const {base_tree:baseTree,tree}=await request.json();
            assert.equal(baseTree,root);
            for(const {path,mode,type,content} of tree){
                assert.ok(path.startsWith(`${problemFolder}/`));
                assert.equal(mode,"100644");
                assert.equal(type,"blob");
                assert.notEqual(contents.get(path),content);
            }
            stagedFiles=tree;
            return Response.json({sha:nextTree},{status:201});
        }
        if(route==="POST /git/commits"){
            const {tree,parents}=await request.json();
            assert.equal(tree,nextTree);
            assert.deepEqual(parents,[head]);
            assert.ok(stagedFiles.length);
            return Response.json({sha:nextCommit,tree:{sha:tree},parents:parents.map((sha)=>({sha}))},{status:201});
        }
        if(route==="GET "){
            return Response.json({id:repository.id,default_branch:"trunk"});
        }
        if(route==="GET /branches/trunk"){
            return Response.json({name:"trunk",protected:false,commit:{sha:head}});
        }
        assert.equal(route,"PATCH /git/refs/heads/trunk");
        assert.deepEqual(await request.json(),{sha:nextCommit,force:false});
        for(const {path,content} of stagedFiles){
            contents.set(path,content);
        }
        commits.push(stagedFiles.map(({path})=>path));
        stagedFiles=undefined;
        return Response.json(ref(nextCommit));
    });
    return {contents,commits,requests};
}

function sync(submission,options={}){
    return synchronizeManagedSubmission({accessToken:"ghu_test-token",repository,submission,...options});
}

function assertReadOnly(requests){
    assert.ok(requests.length);
    assert.ok(requests.every((request)=>request.startsWith("GET ")));
}

async function acceptedFiles(){
    const {files}=await planManagedSubmission(getSampleSubmission("accepted"));
    return Object.fromEntries(files.map(({path,content})=>[path,content]));
}

test("reuses verified objects on a duplicate but fetches an externally edited solution at the new head",async(context)=>{
    const contents=await acceptedFiles();
    let head="a".repeat(40);
    const trees=new Map();
    function tree(entries){
        const content=Buffer.concat(entries.flatMap(({path,mode,sha})=>[Buffer.from(`${mode.replace(/^0/,"")} ${path}\0`),Buffer.from(sha,"hex")]));
        const sha=createHash("sha1").update(`tree ${content.length}\0`).update(content).digest("hex");
        trees.set(sha,{sha,tree:entries,truncated:false});
        return sha;
    }
    const directory=(path,sha)=>({path,mode:"040000",type:"tree",sha});
    function rootTree(){
        const problemTree=tree(Object.entries(contents).sort(([left],[right])=>left<right?-1:1).map(([path,content])=>({
            path:path.split("/").at(-1),mode:"100644",type:"blob",sha:gitBlobId(content),size:Buffer.byteLength(content)
        })));
        return tree([directory("Easy",tree([directory("0009-palindrome-number",problemTree)]))]);
    }
    let root=rootTree();
    const requests=[];
    const unexpected=[];
    context.after(()=>assert.deepEqual(unexpected,[]));
    context.mock.method(globalThis,"fetch",async(request)=>{
        const url=new URL(request.url);
        const path=url.pathname.replace(/^\/repos\/test-user\/test-repo/,"");
        requests.push([request.method,path]);
        if(request.method!=="GET" || url.origin!=="https://api.github.com"){
            unexpected.push(path);
            return new Response(null,{status:418});
        }
        if(path==="/git/ref/heads/trunk"){
            return Response.json({ref:"refs/heads/trunk",object:{type:"commit",sha:head}});
        }
        if(path===`/git/commits/${head}`){
            return Response.json({sha:head,tree:{sha:root}});
        }
        const sha=path.split("/").at(-1);
        if(path.startsWith("/git/trees/") && trees.has(sha)){
            return Response.json(trees.get(sha));
        }
        const content=Object.values(contents).find((candidate)=>gitBlobId(candidate)===sha);
        if(path.startsWith("/git/blobs/") && content!==undefined){
            return Response.json({sha,encoding:"base64",size:Buffer.byteLength(content),content:Buffer.from(content).toString("base64")});
        }
        unexpected.push(path);
        return new Response(null,{status:418});
    });
    const objectCache=createGitObjectCache().scope(1,repository.id);
    const submission=getSampleSubmission("accepted");
    assert.deepEqual(await sync(submission,{objectCache}),{state:"unchanged"});
    assert.equal(requests.length,8);
    requests.length=0;
    assert.deepEqual(await sync(submission,{objectCache}),{state:"unchanged"});
    assert.deepEqual(requests,[["GET","/git/ref/heads/trunk"]]);

    contents[solution]=contents[solution].replace("class", "Class");
    const changed=gitBlobId(contents[solution]);
    head="b".repeat(40);
    root=rootTree();
    requests.length=0;
    await assert.rejects(sync(submission,{objectCache}),{code:"fileConflict"});
    assert.ok(requests.some(([,path])=>path===`/git/commits/${head}`));
    assert.ok(requests.some(([,path])=>path===`/git/blobs/${changed}`));
    assert.ok(requests.every(([method])=>method==="GET"));
});

test("falls back to the verified snapshot if cached IDs and blob proofs are inconsistent",async(context)=>{
    const files=await acceptedFiles();
    const {requests}=mockRepository(context,{files});
    const objectCache=createGitObjectCache().scope(1,repository.id);
    objectCache.set("commit","1".padStart(40,"0"),"wrong-tree");
    objectCache.set("tree","2".padStart(40,"0"),{truncated:true});
    objectCache.set("metadata",gitBlobId(files[metadata]),{size:Buffer.byteLength(files[metadata]),metadata:{version:2}});
    objectCache.set("proof",gitBlobId(files[solution]),{size:Buffer.byteLength(files[solution]),hash:"0".repeat(64)});
    assert.deepEqual(await sync(getSampleSubmission("accepted"),{objectCache}),{state:"unchanged"});
    assert.equal(requests.length,8);
    assertReadOnly(requests);
});

test("reuses published object IDs and proofs without changing commits or files",async(context)=>{
    const {contents,commits,requests}=mockRepository(context);
    const objectCache=createGitObjectCache().scope(1,repository.id);
    const submission=getSampleSubmission("accepted");
    assert.equal((await sync(submission,{objectCache})).state,"synced");
    const published=[...contents];
    requests.length=0;
    assert.deepEqual(await sync(submission,{objectCache}),{state:"unchanged"});
    assert.equal(requests.length,4);
    assert.ok(!requests.some((route)=>route.startsWith("GET /git/blobs/") || route.startsWith("GET /git/commits/")));
    assert.equal(commits.length,1);
    assert.deepEqual([...contents],published);
});

test("publishes six commits for the eight development samples and preserves unmodified paths",async(context)=>{
    const {contents,commits,requests}=mockRepository(context);
    const results=[];
    for(const key of ["wrong-answer","runtime-error","accepted","time-limit","newer-accepted","javascript","duplicate","delayed"]){
        results.push((await sync(getSampleSubmission(key))).state);
        assert.equal(contents.get(notes),"Study notes\n");
    }
    assert.deepEqual(results,["synced","synced","synced","synced","synced","synced","unchanged","unchanged"]);
    assert.deepEqual(commits,[
        [solution,readme,metadata],[solution,readme,metadata],[solution,readme,metadata],
        [readme,metadata],[solution,readme,metadata],[javascript,readme,metadata]
    ]);
    assert.equal(requests.filter((route)=>route==="POST /git/commits").length,6);
    const {languages,files}=JSON.parse(contents.get(metadata));
    assert.deepEqual(Object.keys(files),["README.md","solution.js","solution.py"]);
    assert.equal(languages.Python.retained.submissionId,getSampleSubmission("newer-accepted").submissionId);
    assert.equal(languages.Python.latest.status,"Accepted");
    assert.equal(languages.Python.latestUnsuccessful.status,"Time Limit Exceeded");
    assert.equal(languages.JavaScript.retained.status,"Accepted");
    assert.equal(contents.get(solution),getSampleSubmission("newer-accepted").code);
    assert.equal(contents.get(javascript),getSampleSubmission("javascript").code);
    assert.ok(!requests.includes(`GET /git/blobs/${gitBlobId(contents.get(notes))}`));
    assert.equal(contents.get("README.md"),"Root README\n");
});

test("preserves real accepted code when a later failed attempt is synchronized",async(context)=>{
    const {contents,commits}=mockRepository(context);
    const accepted={...getSampleSubmission("accepted"),isSample:false,submissionId:"123456",submittedAt:"2026-12-17T13:42:00Z"};
    const failed={...accepted,submissionId:"123457",submittedAt:"2026-12-17T13:43:00Z",status:"Wrong Answer",code:"return None\n"};
    assert.equal((await sync(accepted)).state,"synced");
    assert.equal((await sync(failed)).state,"synced");
    assert.equal((await sync(failed)).state,"unchanged");
    assert.deepEqual(commits,[[solution,readme,metadata],[readme,metadata]]);
    assert.equal(contents.get(solution),accepted.code);
    const {retained,latest}=JSON.parse(contents.get(metadata)).languages.Python;
    assert.equal(retained.submissionId,accepted.submissionId);
    assert.equal(latest.submissionId,failed.submissionId);
});

test("rejects unsafe problem, repository, and branch values before looking up notes",async(context)=>{
    const fetch=context.mock.method(globalThis,"fetch",()=>{throw new Error("Unexpected GitHub request.");});
    const problem=getSampleSubmission("accepted");
    const options={accessToken:"ghu_test-token",problem,repository};
    const longSlug="a".repeat(251);
    for(const invalid of [
        {problem:{...problem,problemSlug:"../palindrome-number"}},
        {problem:{...problem,problemSlug:"%2fpalindrome-number"}},
        {problem:{...problem,difficulty:"Easy/.."}},
        {problem:{...problem,problemId:0}},
        {problem:{...problem,problemSlug:longSlug,problemUrl:`https://leetcode.com/problems/${longSlug}/`}},
        {repository:{...repository,owner:"test-user@elsewhere"}},
        {repository:{...repository,name:".."}},
        {repository:{...repository,defaultBranch:"study/../main"}}
    ]){
        await assert.rejects(getProblemNotesUrl({...options,...invalid}),/valid|unsafe/);
    }
    assert.equal(fetch.mock.callCount(),0);
});

test("uses the exact branch and rejects case aliases at the notes path",async(context)=>{
    const branch="study/notes#1";
    const head="1".padStart(40,"0");
    const {contents,requests,commits}=mockRepository(context,{overrides:{
        "GET /git/ref/heads/study/notes%231":()=>Response.json({ref:`refs/heads/${branch}`,object:{type:"commit",sha:head}})
    }});
    const options={accessToken:"ghu_test-token",problem:getSampleSubmission("accepted"),repository:{...repository,defaultBranch:branch}};
    assert.equal(await getProblemNotesUrl(options),`https://github.com/test-user/test-repo/edit/study%2Fnotes%231/${notes}`);
    const alias=`${folder}/notes.md`;
    contents.set(alias,"User's notes\n");
    await assert.rejects(getProblemNotesUrl(options),{code:"fileConflict"});
    contents.delete(notes);
    await assert.rejects(getProblemNotesUrl(options),{code:"fileConflict"});
    assert.deepEqual(commits,[]);
    assertReadOnly(requests);
});

test("does not open a notes symlink in GitHub",async(context)=>{
    const {requests}=mockRepository(context,{modes:{[notes]:"120000"}});
    await assert.rejects(getProblemNotesUrl({accessToken:"ghu_test-token",repository,problem:getSampleSubmission("accepted")}),
        {code:"fileConflict"});
    assertReadOnly(requests);
});

test("updates only metadata for a new accepted submission with identical code and displayed outcome",async(context)=>{
    const {commits,contents}=mockRepository(context,{files:await acceptedFiles()});
    const previous=contents.get(readme);
    const submission={...getSampleSubmission("accepted"),submissionId:"sample-fresh",submittedAt:"2025-03-01T12:00:00.000Z"};
    assert.equal((await sync(submission)).state,"synced");
    assert.deepEqual(commits,[[metadata]]);
    assert.equal(contents.get(readme),previous);
    assert.equal(JSON.parse(contents.get(metadata)).languages.Python.retained.submissionId,"sample-fresh");
});

test("rejects a tracked submission ID with contradictory content",async(context)=>{
    const {requests}=mockRepository(context,{files:await acceptedFiles()});
    const submission={...getSampleSubmission("accepted"),code:"# A different solution\n"};
    await assert.rejects(sync(submission),{code:"submissionConflict"});
    assertReadOnly(requests);
});

test("does not claim the unchanged legacy Two Sum files",async(context)=>{
    const files=Object.fromEntries(generateSubmissionFiles(legacySample).map(({path,content})=>[path,content]));
    const {requests}=mockRepository(context,{folder:"Easy/0001-two-sum",files});
    const submission={...getSampleSubmission("accepted"),...legacySample};
    await assert.rejects(sync(submission),{code:"fileConflict"});
    assertReadOnly(requests);
});

const ownershipConflicts=[
    ["an external solution edit",{[solution]:"# New code outside Leet2Git\n"}],
    ["an external README edit",{[readme]:"Personal notes in this README\n"}],
    ["an unmanaged solution in another language",{[javascript]:"console.log(42)\n"}],
    ["an unmanaged solution in an unsupported language",{[`${folder}/SOLUTION.rs`]:"pub fn example() {}\n"}],
    ["a user README with a different extension",{[`${folder}/README.rst`]:"My problem summary\n"}],
    ["a case collision on a managed path",{[`${folder}/readme.md`]:"Duplicate README\n"}]
];
for(const [name,edits] of ownershipConflicts){
    test(`reports a conflict without changing ${name}`,async(context)=>{
        const {requests}=mockRepository(context,{files:{...await acceptedFiles(),...edits}});
        await assert.rejects(sync(getSampleSubmission("time-limit")),{code:"fileConflict"});
        assertReadOnly(requests);
    });
}

test("rejects a missing managed solution even when the new submission could replace it",async(context)=>{
    const files=await acceptedFiles();
    delete files[solution];
    const {requests}=mockRepository(context,{files});
    await assert.rejects(sync(getSampleSubmission("newer-accepted")),{code:"fileConflict"});
    assertReadOnly(requests);
});

for(const [path,mode] of [[metadata,"120000"],[readme,"120000"],[solution,"100755"]]){
    test(`does not publish over unexpected mode ${mode} at ${path}`,async(context)=>{
        const {requests}=mockRepository(context,{files:await acceptedFiles(),modes:{[path]:mode}});
        await assert.rejects(sync(getSampleSubmission("newer-accepted")),{code:"fileConflict"});
        assertReadOnly(requests);
    });
}

for(const [name,edit] of [
    ["invalid JSON",()=>"{broken"],
    ["another problem identity",(content)=>content.replace('"id": 9','"id": 10')],
    ["an unsupported schema version",(content)=>content.replace('"version": 1','"version": 99')]
]){
    test(`protects existing files when metadata contains ${name}`,async(context)=>{
        const files=await acceptedFiles();
        files[metadata]=edit(files[metadata]);
        const {requests}=mockRepository(context,{files});
        await assert.rejects(sync(getSampleSubmission("newer-accepted")),{code:"invalidManagedMetadata"});
        assertReadOnly(requests);
    });
}

test("rejects blob bytes that do not match the exact Git snapshot",async(context)=>{
    const files=await acceptedFiles();
    const content=files[metadata];
    const sha=gitBlobId(content);
    const modified=content.replace('"version": 1','"version": 2');
    const {requests}=mockRepository(context,{files,overrides:{
        [`GET /git/blobs/${sha}`]:()=>Response.json({sha,encoding:"base64",size:Buffer.byteLength(modified),content:Buffer.from(modified).toString("base64")})
    }});
    await assert.rejects(sync(getSampleSubmission("newer-accepted")),{code:"invalidResponse"});
    assertReadOnly(requests);
});

test("preserves the journal when a managed update loses the reference response",async(context)=>{
    const {requests}=mockRepository(context,{overrides:{"PATCH /git/refs/heads/trunk":()=>{
        throw new Error("Response interrupted.");
    }}});
    const journal=[];
    await assert.rejects(sync(getSampleSubmission("accepted"),{recordReferenceUpdate:(candidate)=>journal.push(candidate)}),
        {code:"referenceUpdateUncertain",outcomeUnknown:true});
    assert.equal(journal.length,1);
    assert.equal(requests.filter((route)=>route==="PATCH /git/refs/heads/trunk").length,1);
    assert.equal(requests.filter((route)=>route==="POST /git/commits").length,1);
});
