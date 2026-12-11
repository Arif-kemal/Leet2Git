import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {test} from "node:test";
import {sampleSubmission as legacySample} from "../dev/sample-submission.js";
import {getSampleSubmission} from "../dev/submission-samples.js";
import {planManagedSubmission} from "../src/github/managed-submission-files.js";
import {inspectReadmeIndex} from "../src/github/readme-index.js";
import {generateSubmissionFiles} from "../src/github/submission-files.js";
import {synchronizeManagedSubmission,verifyReferenceUpdate} from "../src/github/synchronization.js";

const accessToken="ghu_test-token";
const repository={id:42,owner:"test-user",name:"test-repo",defaultBranch:"trunk"};
const rootPath="README.md";
const folder="Easy/0009-palindrome-number";
const solutionPath=`${folder}/solution.py`;
const readmePath=`${folder}/README.md`;
const metadataPath=`${folder}/.leet2git.json`;
const notesPath=`${folder}/NOTES.md`;
const initial=getSampleSubmission("accepted");
const afterFailure=getSampleSubmission("time-limit");

function sha(content){
    return createHash("sha1").update(content).digest("hex");
}

function snapshot(contents,modes){
    const folders=new Map([["",[]]]);
    const blobs=new Map();
    for(const [path,content] of contents){
        const parts=path.split("/");
        const name=parts.pop();
        for(let index=1;index<=parts.length;index++){
            const directory=parts.slice(0,index).join("/");
            if(!folders.has(directory)){
                folders.set(directory,[]);
            }
        }
        const bytes=Buffer.from(content);
        const blobSha=sha(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`),bytes]));
        blobs.set(blobSha,{content:bytes.toString("base64"),encoding:"base64",sha:blobSha,size:bytes.length,path});
        folders.get(parts.join("/")).push({path:name,mode:modes[path]??"100644",type:"blob",sha:blobSha,size:bytes.length});
    }
    const trees=new Map();
    let root;
    for(const [path,tree] of [...folders].reverse()){
        const treeSha=sha(JSON.stringify([path,tree]));
        trees.set(treeSha,{path,sha:treeSha,truncated:false,tree});
        if(path){
            const parts=path.split("/");
            const name=parts.pop();
            folders.get(parts.join("/")).push({path:name,mode:"040000",type:"tree",sha:treeSha});
        }else{
            root=treeSha;
        }
    }
    return {root,trees,blobs};
}

function mockRepository(context,{files={},modes={},concurrentNotes,loseResponse=false,readmeRateLimit=false}={}){
    const contents=new Map(Object.entries(files));
    let current=snapshot(contents,modes);
    let head=sha("initial commit");
    let prepared;
    let candidate;
    const commits=[];
    const trees=[];
    const blobs=[];
    const routes=[];
    const ref=()=>({ref:"refs/heads/trunk",object:{type:"commit",sha:head}});
    context.mock.method(globalThis,"fetch",async(request)=>{
        const {origin,pathname}=new URL(request.url);
        const base="/repos/test-user/test-repo";
        assert.equal(origin,"https://api.github.com");
        assert.ok(pathname===base || pathname.startsWith(`${base}/`));
        const route=`${request.method} ${pathname.slice(base.length)}`;
        routes.push(route);
        if(route==="GET "){
            return Response.json({id:repository.id,default_branch:"trunk"});
        }
        if(route==="GET /git/ref/heads/trunk"){
            return Response.json(ref());
        }
        if(route===`GET /git/commits/${head}`){
            return Response.json({sha:head,tree:{sha:current.root}});
        }
        const key=pathname.split("/").at(-1);
        if(route.startsWith("GET /git/trees/")){
            const {path,...tree}=current.trees.get(key);
            trees.push(path);
            return Response.json(tree);
        }
        if(route.startsWith("GET /git/blobs/")){
            const {path,...blob}=current.blobs.get(key);
            blobs.push(path);
            if(readmeRateLimit && path===rootPath){
                return new Response(null,{status:429,headers:{"Retry-After":"120"}});
            }
            return Response.json(blob);
        }
        if(route==="POST /git/trees"){
            const {base_tree,tree}=await request.json();
            assert.equal(base_tree,current.root);
            assert.ok(tree.every(({path,content})=>contents.get(path)!==content));
            const next=new Map([...contents,...tree.map(({path,content})=>[path,content])]);
            prepared={tree,snapshot:snapshot(next,modes)};
            return Response.json({sha:prepared.snapshot.root},{status:201});
        }
        if(route==="POST /git/commits"){
            const {tree,parents}=await request.json();
            assert.equal(tree,prepared.snapshot.root);
            assert.deepEqual(parents,[head]);
            candidate=sha(`commit ${head} ${tree}`);
            return Response.json({sha:candidate,tree:{sha:tree},parents:[{sha:head}]},{status:201});
        }
        if(route==="GET /branches/trunk"){
            if(concurrentNotes!==undefined){
                contents.set(notesPath,concurrentNotes);
                current=snapshot(contents,modes);
                head=sha("user notes commit");
                concurrentNotes=undefined;
            }
            return Response.json({name:"trunk",protected:false,commit:{sha:head}});
        }
        assert.equal(route,"PATCH /git/refs/heads/trunk");
        assert.deepEqual(await request.json(),{sha:candidate,force:false});
        head=candidate;
        current=prepared.snapshot;
        for(const {path,content} of prepared.tree){
            contents.set(path,content);
        }
        commits.push(prepared.tree.map(({path})=>path));
        if(loseResponse){
            throw new Error("Interrupted reference response.");
        }
        return Response.json(ref());
    });
    return {contents,commits,trees,blobs,routes};
}

function sync(submission,readmeIndex,options={}){
    return synchronizeManagedSubmission({accessToken,repository,submission,readmeIndex,...options});
}

function fixture(problemId,problemSlug,difficulty){
    return {...initial,submissionId:`sample-${problemId}`,problemId,problemSlug,difficulty,problemTitle:`Sample ${problemId}`,
        problemUrl:`https://leetcode.com/problems/${problemSlug}/`};
}

async function filesFor(...submissions){
    const plans=await Promise.all(submissions.map((submission)=>planManagedSubmission(submission)));
    return Object.fromEntries(plans.flatMap(({files})=>files.map(({path,content})=>[path,content])));
}

test("creates an approved root index and the incoming submission in one commit",async(context)=>{
    const {contents,commits,trees,routes}=mockRepository(context);
    const journal=[];
    const result=await sync(initial,{allowInitialize:true},{recordReferenceUpdate:(update)=>journal.push(update)});
    assert.equal(result.indexUpdated,true);
    assert.equal(result.indexReady,true);
    assert.equal(result.indexVerified,true);
    assert.equal(journal[0].indexUpdated,true);
    assert.equal(journal[0].indexReady,true);
    assert.equal(journal[0].indexVerified,true);
    assert.deepEqual(commits,[[solutionPath,readmePath,metadataPath,rootPath]]);
    assert.deepEqual(trees,[""]);
    assert.equal(routes.filter((route)=>route==="POST /git/commits").length,1);
    assert.match(contents.get(rootPath),/1 development sample/);
    const {entries}=await inspectReadmeIndex(contents.get(rootPath));
    assert.deepEqual(entries.map(({problemId,languages})=>[problemId,languages]),[[9,["Python"]]]);
});

test("initializes after explicit approval, preserves root bytes, and indexes only verified managed problems",async(context)=>{
    const userReadme="\ufeff# My projects\r\n\r\nNotes with spaces  \r\nTail";
    const seed=await filesFor(fixture(2,"sample-two","Easy"),fixture(100,"sample-hundred","Easy"),
        fixture(10,"sample-ten","Easy"),fixture(14,"sample-medium","Medium"),fixture(22,"sample-hard","Hard"));
    const legacy=Object.fromEntries(generateSubmissionFiles(legacySample).map(({path,content})=>[path,content]));
    const otherNotes="Easy/0002-sample-two/NOTES.md";
    const {contents,commits,trees,blobs}=mockRepository(context,{files:{...seed,...legacy,[rootPath]:userReadme,
        "Research/notes/README.md":"Unrelated",[notesPath]:"Personal notes",[otherNotes]:"Other personal notes"}});
    const result=await sync(initial,{allowInitialize:true});
    assert.equal(result.indexUpdated,true);
    const updated=contents.get(rootPath);
    assert.ok(updated.startsWith(`${userReadme}\r\n\r\n<!-- LEET2GIT:START -->`));
    assert.deepEqual(Buffer.from(updated.slice(0,userReadme.length)),Buffer.from(userReadme));
    const {entries}=await inspectReadmeIndex(updated);
    assert.deepEqual(entries.map(({problemId})=>problemId),[2,9,10,100,14,22]);
    assert.equal(trees.filter((path)=>path==="").length,1);
    assert.equal(trees.filter((path)=>path==="Easy").length,1);
    assert.equal(trees.filter((path)=>path===folder).length,1);
    assert.ok(trees.every((path)=>!path.startsWith("Research")));
    assert.equal(contents.get(notesPath),"Personal notes");
    assert.equal(contents.get(otherNotes),"Other personal notes");
    assert.ok(!blobs.includes(notesPath) && !blobs.includes(otherNotes));
    assert.deepEqual(commits,[[solutionPath,readmePath,metadataPath,rootPath]]);
});

test("merges a new language without rescanning unrelated problems and avoids writes for outcome-only or duplicate updates",async(context)=>{
    const other=await filesFor(fixture(10,"sample-ten","Medium"));
    const {contents,commits,trees,blobs}=mockRepository(context,{files:other});
    const indexed=await sync(initial,{allowInitialize:true});
    const originalRoot=contents.get(rootPath);
    trees.length=0;
    const failure=await sync(afterFailure,{allowInitialize:false,verifiedHead:{branch:"trunk",sha:indexed.commitSha}});
    assert.equal(failure.indexReady,true);
    assert.equal(failure.indexVerified,true);
    assert.equal(failure.indexUpdated,undefined);
    assert.equal(contents.get(rootPath),originalRoot);
    assert.deepEqual(commits[1],[readmePath,metadataPath]);
    assert.deepEqual(trees,["","Easy",folder]);

    const javascript=getSampleSubmission("javascript");
    trees.length=0;
    assert.equal((await sync(javascript,{allowInitialize:false,verifiedHead:{branch:"trunk",sha:failure.commitSha}})).indexUpdated,true);
    assert.deepEqual(trees,["","Easy",folder]);
    const {entries}=await inspectReadmeIndex(contents.get(rootPath));
    assert.deepEqual(entries.map(({problemId,languages})=>[problemId,languages]),[[9,["JavaScript","Python"]],[10,["Python"]]]);
    assert.deepEqual(commits[2],[`${folder}/solution.js`,readmePath,metadataPath,rootPath]);
    blobs.length=0;
    assert.deepEqual(await sync(javascript,{allowInitialize:true}),{state:"unchanged"});
    assert.ok(!blobs.includes(rootPath));
    assert.equal(commits.length,3);
});

test("revalidates managed folders when a fresh branch head lacks a verification anchor",async(context)=>{
    const medium=await filesFor(fixture(10,"sample-ten","Medium"));
    const {contents}=mockRepository(context,{files:medium});
    const first=await sync(initial,{allowInitialize:true});
    assert.equal((await inspectReadmeIndex(contents.get(rootPath))).entries.length,2);
    globalThis.fetch.mock.restore();
    const afterExternalDeletion=Object.fromEntries([...contents].filter(([path])=>!path.startsWith("Medium/")));
    const fresh=mockRepository(context,{files:afterExternalDeletion});
    const result=await sync(afterFailure,{allowInitialize:false,verifiedHead:{branch:"trunk",sha:first.commitSha}});
    assert.equal(result.indexUpdated,true);
    assert.equal(result.indexVerified,true);
    assert.deepEqual((await inspectReadmeIndex(fresh.contents.get(rootPath))).entries.map(({problemId})=>problemId),[9]);
});

test("preserves a valid index when a rescan cannot verify an older indexed problem",async(context)=>{
    const medium=await filesFor(fixture(10,"sample-ten","Medium"));
    const {contents}=mockRepository(context,{files:medium});
    await sync(initial,{allowInitialize:true});
    globalThis.fetch.mock.restore();
    const edited=mockRepository(context,{files:{...Object.fromEntries(contents),"Medium/0010-sample-ten/solution.py":"Manual edit\n"}});
    const result=await sync(afterFailure,{allowInitialize:false});
    assert.equal(result.state,"synced");
    assert.equal(result.indexReady,true);
    assert.equal(result.indexVerified,undefined);
    assert.equal(typeof result.indexWarning,"string");
    assert.equal(edited.contents.get(rootPath),contents.get(rootPath));
    assert.deepEqual(edited.commits,[[readmePath,metadataPath]]);
});

for(const [name,files,readmeIndex] of [
    ["missing README without current approval",{}, {allowInitialize:false}],
    ["unmanaged README without current approval",{[rootPath]:"My README\n"},{allowInitialize:false}],
    ["malformed marker",{[rootPath]:"<!-- LEET2GIT:START -->\nMy content\n"},{allowInitialize:true}],
    ["alternate root README",{"README.rst":"My existing README\n"},{allowInitialize:true}],
    ["root README case variant",{"readme.md":"My existing README\n"},{allowInitialize:true}]
]){
    test(`preserves ${name} and still synchronizes the solution`,async(context)=>{
        const {contents,commits}=mockRepository(context,{files});
        const journal=[];
        const result=await sync(initial,readmeIndex,{recordReferenceUpdate:(update)=>journal.push(update)});
        assert.equal(result.state,"synced");
        assert.equal(typeof result.indexWarning,"string");
        assert.equal(result.indexUpdated,undefined);
        assert.equal(journal[0].indexWarning,result.indexWarning);
        assert.deepEqual(commits,[[solutionPath,readmePath,metadataPath]]);
        for(const [path,content] of Object.entries(files)){
            assert.equal(contents.get(path),content);
        }
        assert.equal(contents.get(rootPath),files[rootPath]);
    });
}

test("preserves an externally edited managed index even when initialization was approved",async(context)=>{
    const {contents}=mockRepository(context);
    await sync(initial,{allowInitialize:true});
    const updated=contents.get(rootPath).replace("Leet2Git problem index","My edited index");
    globalThis.fetch.mock.restore();
    const edited=mockRepository(context,{files:{...Object.fromEntries(contents),[rootPath]:updated}});
    const result=await sync(getSampleSubmission("javascript"),{allowInitialize:true});
    assert.equal(result.state,"synced");
    assert.equal(typeof result.indexWarning,"string");
    assert.equal(edited.contents.get(rootPath),updated);
    assert.deepEqual(edited.commits,[[`${folder}/solution.js`,readmePath,metadataPath]]);
});

test("skips index initialization on corrupt metadata in a different problem",async(context)=>{
    const {contents,commits}=mockRepository(context,{files:{"Hard/0010-sample-ten/.leet2git.json":"{broken json"}});
    const result=await sync(initial,{allowInitialize:true});
    assert.equal(result.state,"synced");
    assert.equal(typeof result.indexWarning,"string");
    assert.ok(!contents.has(rootPath));
    assert.deepEqual(commits,[[solutionPath,readmePath,metadataPath]]);
});

test("preserves rate-limit timing and stops before writes if an index read is rate limited",async(context)=>{
    const {routes}=mockRepository(context,{files:{[rootPath]:"My README\n"},readmeRateLimit:true});
    await assert.rejects(sync(initial,{allowInitialize:true}),{status:429,rateLimited:true,retryAfterMs:120000});
    assert.ok(routes.every((route)=>route.startsWith("GET ")));
});

test("retries solution and index publication against a branch with newer user notes",async(context)=>{
    const notes="\ufeff# Learning notes\r\n\r\n- Check the empty case.  \r\n";
    const {contents,commits,routes}=mockRepository(context,{files:{[notesPath]:"Older notes\n"},concurrentNotes:notes});
    await assert.rejects(sync(initial,{allowInitialize:true}),{code:"branchChanged"});
    assert.equal(commits.length,0);
    assert.ok(!contents.has(rootPath));
    assert.ok(!routes.some((route)=>route.startsWith("PATCH ")));
    assert.equal(contents.get(notesPath),notes);
    assert.equal((await sync(initial,{allowInitialize:true})).indexUpdated,true);
    assert.deepEqual(await sync(initial,{allowInitialize:true}),{state:"unchanged"});
    assert.deepEqual(commits,[[solutionPath,readmePath,metadataPath,rootPath]]);
    assert.equal(contents.get(notesPath),notes);
});

test("an ambiguous indexed commit is verified without repeating its write",async(context)=>{
    const {commits,routes}=mockRepository(context,{loseResponse:true});
    const journal=[];
    await assert.rejects(sync(initial,{allowInitialize:true},{recordReferenceUpdate:(update)=>journal.push(update)}),
        {code:"referenceUpdateUncertain",outcomeUnknown:true});
    assert.equal(journal[0].indexReady,true);
    assert.equal(journal[0].indexVerified,true);
    assert.equal(journal[0].indexUpdated,true);
    assert.equal((await verifyReferenceUpdate({accessToken,repository,pending:journal[0]})).state,"synced");
    assert.deepEqual(commits,[[solutionPath,readmePath,metadataPath,rootPath]]);
    assert.equal(routes.filter((route)=>route.startsWith("PATCH ")).length,1);
});
