import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {test} from "node:test";
import {sampleSubmission} from "../dev/sample-submission.js";
import {generateSubmissionFiles} from "../src/github/submission-files.js";
import {synchronizeSubmission,verifyReferenceUpdate} from "../src/github/synchronization.js";

const accessToken="ghu_test-token";
const branch="release/stable";
const repository={id:42,owner:"test-user",name:"test-repo",defaultBranch:branch};
const repositoryPath="/repos/test-user/test-repo";
const readRef=`GET /git/ref/heads/${branch}`;
const writeRef=`PATCH /git/refs/heads/${branch}`;
const readBranch="GET /branches/release%2Fstable";
const readRepository="GET ";
const input={accessToken,repository,submission:sampleSubmission};
const [previousSha,baseTreeSha,treeSha,commitSha,otherSha,difficultySha,problemSha]=
    ["1","2","3","4","5","6","7"].map((digit)=>digit.repeat(40));
const pending={branch,previousSha,commitSha};
const commitUrl=`https://github.com/test-user/test-repo/commit/${commitSha}`;
const synced={state:"synced",commitSha,commitUrl};
const treeRead=`GET /git/trees/${baseTreeSha}`;
const difficultyRead=`GET /git/trees/${difficultySha}`;
const problemRead=`GET /git/trees/${problemSha}`;

function reference(sha){
    return {ref:`refs/heads/${branch}`,object:{type:"commit",sha}};
}

function tree(sha,...entries){
    return {sha,truncated:false,tree:entries};
}

function directory(path,sha){
    return {path,sha,mode:"040000",type:"tree"};
}

function blob(path,sha=otherSha,mode="100644"){
    return {path,sha,mode,type:"blob"};
}

function blobId(content,algorithm="sha1"){
    return createHash(algorithm).update(`blob ${Buffer.byteLength(content)}\0`).update(content).digest("hex");
}

function snapshot(...entries){
    return {
        [treeRead]:tree(baseTreeSha,directory("Easy",difficultySha)),
        [difficultyRead]:tree(difficultySha,directory("0001-two-sum",problemSha)),
        [problemRead]:tree(problemSha,...entries)
    };
}

function branchDetails(sha=previousSha,isProtected=false){
    return {name:branch,protected:isProtected,commit:{sha}};
}

function mockGitHub(context,overrides={}){
    const routes={
        [readRef]:reference(previousSha),
        [`GET /git/commits/${previousSha}`]:{sha:previousSha,tree:{sha:baseTreeSha}},
        [treeRead]:tree(baseTreeSha,blob("README.md"),directory("Learning Notes",otherSha)),
        "POST /git/trees":{sha:treeSha},
        "POST /git/commits":{sha:commitSha,tree:{sha:treeSha},parents:[{sha:previousSha}],html_url:"https://example.com/untrusted"},
        [readRepository]:{id:repository.id,default_branch:branch},
        [readBranch]:branchDetails(),
        [writeRef]:reference(commitSha),
        ...overrides
    };
    const requests=[];
    context.mock.method(globalThis,"fetch",async(request)=>{
        const url=new URL(request.url);
        assert.equal(url.origin,"https://api.github.com");
        assert.ok(url.pathname===repositoryPath || url.pathname.startsWith(`${repositoryPath}/`));
        const route=`${request.method} ${url.pathname.slice(repositoryPath.length)}${url.search}`;
        const body=request.body?await request.json():undefined;
        requests.push({route,body});
        const reply=routes[route];
        if(typeof reply==="function"){
            return reply(request);
        }
        if(reply instanceof Response){
            return reply;
        }
        assert.ok(reply,`Unexpected request ${route}`);
        return Response.json(reply,{status:request.method==="POST"?201:200});
    });
    return requests;
}

test("creates one commit for both files from the verified default branch and preserves the base tree",async(context)=>{
    const requests=mockGitHub(context);
    const checkpoints=[];
    const result=await synchronizeSubmission({...input,commitMessage:"Add sample solution",beforeWrite:()=>{
        checkpoints.push(requests.at(-1).route);
    },recordReferenceUpdate:(candidate)=>{
        assert.deepEqual(candidate,pending);
        checkpoints.push("journal saved");
    }});

    assert.deepEqual(result,synced);
    assert.deepEqual(checkpoints,[treeRead,"POST /git/trees","journal saved",readBranch]);
    assert.deepEqual(requests,[
        {route:readRef,body:undefined},
        {route:`GET /git/commits/${previousSha}`,body:undefined},
        {route:treeRead,body:undefined},
        {route:"POST /git/trees",body:{base_tree:baseTreeSha,tree:generateSubmissionFiles(sampleSubmission).map((file)=>
            ({...file,mode:"100644",type:"blob"}))}},
        {route:"POST /git/commits",body:{message:"Add sample solution",tree:treeSha,parents:[previousSha]}},
        {route:readRepository,body:undefined},
        {route:readBranch,body:undefined},
        {route:writeRef,body:{sha:commitSha,force:false}}
    ]);
});

test("checks only the target directories and leaves existing learning notes alone",async(context)=>{
    const requests=mockGitHub(context,snapshot(blob("learning-notes.md"),directory("drafts",otherSha)));
    assert.deepEqual(await synchronizeSubmission(input),synced);
    assert.deepEqual(requests.map(({route})=>route),[
        readRef,`GET /git/commits/${previousSha}`,treeRead,difficultyRead,problemRead,
        "POST /git/trees","POST /git/commits",readRepository,readBranch,writeRef
    ]);
    assert.equal(requests[5].body.base_tree,baseTreeSha);
    assert.deepEqual(requests[5].body.tree.map(({path})=>path),["Easy/0001-two-sum/solution.py","Easy/0001-two-sum/README.md"]);
});

for(const algorithm of ["sha1","sha256"]){
    test(`leaves an identical pair of UTF-8 ${algorithm} blobs unchanged`,async(context)=>{
        const submission={...sampleSubmission,code:`# café 🍵\n${sampleSubmission.code}`};
        const existing=generateSubmissionFiles(submission).map(({path,content})=>blob(path.split("/").at(-1),blobId(content,algorithm)));
        const size=algorithm==="sha1"?40:64;
        const [head,root,difficulty,problem]=["1","2","6","7"].map((digit)=>digit.repeat(size));
        const requests=mockGitHub(context,{
            [readRef]:reference(head),
            [`GET /git/commits/${head}`]:{sha:head,tree:{sha:root}},
            [`GET /git/trees/${root}`]:tree(root,directory("Easy",difficulty)),
            [`GET /git/trees/${difficulty}`]:tree(difficulty,directory("0001-two-sum",problem)),
            [`GET /git/trees/${problem}`]:tree(problem,...existing)
        });

        assert.deepEqual(await synchronizeSubmission({...input,submission}),{state:"unchanged"});
        assert.equal(requests.length,5);
        assert.ok(requests.every(({route})=>route.startsWith("GET ")));
    });
}

const [solution,readme]=generateSubmissionFiles(sampleSubmission);
const existingSolution=blob("solution.py",blobId(solution.content));
const existingReadme=blob("README.md",blobId(readme.content));
const conflicts=[
    ["a partial file set",snapshot(existingSolution)],
    ["a user-created README",snapshot(existingSolution,blob("README.md"))],
    ["an existing different solution",snapshot(blob("solution.py"),existingReadme)],
    ["a symlink",snapshot(blob("solution.py",existingSolution.sha,"120000"),existingReadme)],
    ["a directory at a file path",snapshot(existingSolution,directory("README.md",problemSha))],
    ["a directory with a case collision",{[treeRead]:tree(baseTreeSha,directory("easy",difficultySha))}],
    ["a file with a path collision",snapshot(blob("solution.py."),existingReadme)],
    ["a file blocking the parent directory",{[treeRead]:tree(baseTreeSha,blob("Easy"))}],
    ["a submodule blocking the parent directory",{
        [treeRead]:tree(baseTreeSha,directory("Easy",difficultySha)),
        [difficultyRead]:tree(difficultySha,{path:"0001-two-sum",sha:problemSha,mode:"160000",type:"commit"})
    }]
];

for(const [name,overrides] of conflicts){
    test(`rejects ${name} before writing`,async(context)=>{
        const requests=mockGitHub(context,overrides);
        await assert.rejects(synchronizeSubmission(input),{code:"fileConflict"});
        assert.ok(requests.every(({route})=>route.startsWith("GET ")));
    });
}

test("fails safely when GitHub truncates the relevant snapshot",async(context)=>{
    const requests=mockGitHub(context,{[treeRead]:{...tree(baseTreeSha),truncated:true}});
    await assert.rejects(synchronizeSubmission(input),{code:"incompleteTree"});
    assert.equal(requests.length,3);
});

test("reports an initial commit is required for an empty repository",async(context)=>{
    const requests=mockGitHub(context,{[readRef]:Response.json({message:"Git Repository is empty."},{status:409})});
    await assert.rejects(synchronizeSubmission(input),{code:"initialCommitRequired"});
    assert.equal(requests.length,1);
});

test("rejects unsupported object ID formats before writing",async(context)=>{
    const requests=mockGitHub(context,{[readRef]:reference("b".repeat(56))});
    await assert.rejects(synchronizeSubmission(input),{code:"unsupportedObjectId"});
    assert.equal(requests.length,1);
});

test("allows the caller to block writes after the account or repository changes",async(context)=>{
    const requests=mockGitHub(context);
    let checks=0;
    await assert.rejects(synchronizeSubmission({...input,beforeWrite:()=>{
        if(++checks===2){
            throw new Error("Destination changed.");
        }
    }}),/Destination changed/);
    assert.deepEqual(requests.map(({route})=>route),[readRef,`GET /git/commits/${previousSha}`,treeRead,"POST /git/trees"]);
});

for(const [name,response,code] of [
    ["the branch moves",branchDetails(otherSha),"branchChanged"],
    ["the branch is protected",branchDetails(previousSha,true),"branchProtected"],
    ["GitHub omits branch protection status",{name:branch,commit:{sha:previousSha}},"invalidResponse"]
]){
    test(`skips the reference update when ${name}`,async(context)=>{
        const requests=mockGitHub(context,{[readBranch]:response});
        await assert.rejects(synchronizeSubmission(input),{code});
        assert.equal(requests.at(-1).route,readBranch);
    });
}

for(const [name,response,code] of [
    ["GitHub switches the default branch",{id:repository.id,default_branch:"main"},"branchChanged"],
    ["the repository name points to a different repository",{id:999,default_branch:branch},"repositoryChanged"]
]){
    test(`leaves the branch untouched when ${name}`,async(context)=>{
        const requests=mockGitHub(context,{[readRepository]:response});
        await assert.rejects(synchronizeSubmission(input),(error)=>error.code===code && !error.outcomeUnknown);
        assert.equal(requests.at(-1).route,readRepository);
    });
}

for(const [name,status,message,code] of [
    ["the branch advances during the reference update",409,"Update is not a fast forward","branchChanged"],
    ["GitHub rejects a non-fast-forward update",422,"Update is not a fast forward","branchChanged"],
    ["a repository rule rejects the update",422,"GH013: Repository rule violations found.","branchProtected"]
]){
    test(`stops without retrying when ${name}`,async(context)=>{
        const requests=mockGitHub(context,{[writeRef]:Response.json({message},{status})});
        await assert.rejects(synchronizeSubmission(input),(error)=>error.code===code && !error.outcomeUnknown);
        assert.deepEqual(requests.filter(({route})=>route===writeRef),[{route:writeRef,body:{sha:commitSha,force:false}}]);
    });
}

test("preserves definitive authorization and rate-limit errors with no additional requests",async(context)=>{
    for(const status of [401,403,404,429]){
        const headers=status===429?{"Retry-After":"60"}:undefined;
        const requests=mockGitHub(context,{[readRef]:Response.json({message:"ghu_test-token"},{status,headers})});
        await assert.rejects(synchronizeSubmission(input),(error)=>{
            assert.equal(error.status,status);
            assert.equal(error.rateLimited,status===429?true:undefined);
            assert.doesNotMatch(error.message,/ghu_test-token/);
            return true;
        });
        assert.equal(requests.length,1);
        globalThis.fetch.mock.restore();
    }
});

test("does not repeat a tree write whose network response is lost",async(context)=>{
    const requests=mockGitHub(context,{"POST /git/trees":()=>{
        throw new Error("Connection reset.");
    }});
    await assert.rejects(synchronizeSubmission(input),/Network error/);
    assert.equal(requests.at(-1).route,"POST /git/trees");
    assert.equal(requests.length,4);
});

for(const [name,response] of [
    ["network failure",()=>{throw new Error("Connection reset.");}],
    ["gateway timeout",()=>new Response(null,{status:504})],
    ["malformed success response",()=>new Response("invalid JSON",{status:200})],
    ["unexpected response SHA",()=>Response.json(reference(otherSha))]
]){
    test(`reports an uncertain reference update after ${name} without retrying`,async(context)=>{
        const requests=mockGitHub(context,{[writeRef]:response});
        const journal=[];
        await assert.rejects(synchronizeSubmission({...input,recordReferenceUpdate:(candidate)=>journal.push(candidate)}),
            {code:"referenceUpdateUncertain",outcomeUnknown:true});
        assert.deepEqual(journal,[pending]);
        assert.equal(requests.length,8);
        assert.equal(requests.at(-1).route,writeRef);
    });
}

test("verifies an uncertain update by reading the original branch even if the default changed",async(context)=>{
    const requests=mockGitHub(context,{[readRef]:reference(commitSha)});
    assert.deepEqual(await verifyReferenceUpdate({accessToken,repository:{...repository,defaultBranch:"main"},pending}),synced);
    assert.deepEqual(requests,[{route:readRef,body:undefined}]);
});

test("verifies an uncertain update when the original branch is still at its previous tip",async(context)=>{
    const requests=mockGitHub(context);
    assert.deepEqual(await verifyReferenceUpdate({accessToken,repository,pending}),{state:"notApplied"});
    assert.deepEqual(requests,[{route:readRef,body:undefined}]);
});

for(const status of ["ahead","diverged"]){
    test(`checks ancestry to verify an uncertain update on an advanced branch (${status})`,async(context)=>{
        const comparison=`GET /compare/${commitSha}...${otherSha}?per_page=1`;
        const requests=mockGitHub(context,{
            [readRef]:reference(otherSha),
            [comparison]:{base_commit:{sha:commitSha},merge_base_commit:{sha:status==="ahead"?commitSha:previousSha},status}
        });
        assert.deepEqual(await verifyReferenceUpdate({accessToken,repository,pending}),status==="ahead"?synced:{state:"notApplied"});
        assert.deepEqual(requests.map(({route})=>route),[readRef,comparison]);
    });
}

test("leaves an uncertain update unresolved when the original branch is unavailable",async(context)=>{
    const requests=mockGitHub(context,{[readRef]:new Response(null,{status:404})});
    await assert.rejects(verifyReferenceUpdate({accessToken,repository,pending}),{status:404});
    assert.deepEqual(requests,[{route:readRef,body:undefined}]);
});
