import assert from "node:assert/strict";
import {test} from "node:test";
import {sampleOptions} from "../dev/submission-samples.js";

const token="ghu_sync_fixture";
const user={id:42,login:"Arif-kemal"};
const branch="development";
const repository={
    id:101,owner:user,name:"Leet2Git-Creation-Test",default_branch:branch,private:true,
    archived:false,disabled:false,permissions:{push:true}
};
const otherRepository={...repository,id:102,name:"Ordinary-Repository"};
const installation={id:77,permissions:{contents:"write"},suspended_at:null};
const selectionKey=`githubRepository:${user.id}`;
const indexKey=`githubReadmeIndex:${user.id}:${repository.id}`;
const pendingKey=`githubSampleReferenceUpdate:${repository.id}`;
const installationsPath="GET /user/installations?per_page=100";
const repositoriesPath=`GET /user/installations/${installation.id}/repositories?per_page=100`;
const repoPath=`/repos/${user.login}/${repository.name}`;
const getRef=`GET ${repoPath}/git/ref/heads/${branch}`;
const patchRef=`PATCH ${repoPath}/git/refs/heads/${branch}`;
const oldCommit="a".repeat(40);
const oldTree="b".repeat(40);
const newTree="c".repeat(40);
const newCommit="d".repeat(40);
const getTree=`GET ${repoPath}/git/trees/${oldTree}`;
const postTree=`POST ${repoPath}/git/trees`;
const postCommit=`POST ${repoPath}/git/commits`;
let workerNumber=0;

function session(expiresAt=Date.now()+3600000){
    return {accessToken:token,expiresAt,user};
}

function selection({id,owner,name,default_branch:defaultBranch}){
    return {accountId:user.id,id,owner:owner.login,name,defaultBranch};
}

function syncMessage(repositoryId=repository.id,sampleKey="wrong-answer"){
    return {type:"github.syncSample",accountId:user.id,repositoryId,sampleKey};
}

function indexMessage(enabled,repositoryId=repository.id,accountId=user.id){
    return {type:"github.setReadmeIndex",accountId,repositoryId,enabled};
}

async function mockWorker(context){
    const sessionData={githubSession:session()};
    const local={[selectionKey]:selection(repository)};
    const options={installType:"development"};
    function storageArea(data){
        return {
            async setAccessLevel({accessLevel}){assert.equal(accessLevel,"TRUSTED_CONTEXTS");},
            async get(key){return {[key]:data[key]};},
            async set(items){Object.assign(data,items);},
            async remove(key){delete data[key];}
        };
    }
    const extensionId="abcdefghijklmnopabcdefghijklmnop";
    const origin=`chrome-extension://${extensionId}`;
    const popupSender={id:extensionId,origin,url:`${origin}/src/popup/popup.html`,frameId:0};
    let listener;
    globalThis.chrome={
        storage:{session:storageArea(sessionData),local:storageArea(local)},
        management:{getSelf:async()=>options},
        runtime:{
            id:extensionId,getURL:(path)=>`${origin}/${path}`,
            onMessage:{addListener:(callback)=>{listener=callback;}},sendMessage:async()=>{}
        }
    };
    context.after(()=>delete globalThis.chrome);
    async function restart(){
        await import(`../src/background/service-worker.js?sample-sync-test=${++workerNumber}`);
    }
    await restart();
    function request(message,sender=popupSender){
        return new Promise((resolve)=>{
            if(!listener(message,sender,resolve)){
                resolve(undefined);
            }
        });
    }
    return {request,restart,popupSender,options,sessionData,local};
}

function mockGitHub(context,routes={}){
    const calls=[];
    const unexpected=[];
    context.after(()=>assert.deepEqual(unexpected,[]));
    context.mock.method(globalThis,"fetch",async(request)=>{
        const url=new URL(request.url);
        const key=`${request.method} ${url.pathname}${url.search}`;
        calls.push(key);
        const route=routes[key];
        if(!route || url.origin!=="https://api.github.com" || request.headers.get("Authorization")!==`Bearer ${token}` ||
            request.cache!=="no-store"){
            unexpected.push(key);
            return new Response(null,{status:418});
        }
        return route(request);
    });
    return calls;
}

function ref(sha){
    return Response.json({ref:`refs/heads/${branch}`,object:{type:"commit",sha}});
}

function emptyTree(){
    return Response.json({sha:oldTree,truncated:false,tree:[]});
}

function authRoutes(){
    return {
        "GET /user":()=>Response.json(user),
        [installationsPath]:()=>Response.json({installations:[installation]}),
        [repositoriesPath]:()=>Response.json({repositories:[repository,otherRepository]})
    };
}

function gitRoutes(){
    return {
        [getRef]:()=>ref(oldCommit),
        [`GET ${repoPath}/git/commits/${oldCommit}`]:()=>Response.json({sha:oldCommit,tree:{sha:oldTree}}),
        [getTree]:emptyTree,
        [postTree]:()=>Response.json({sha:newTree},{status:201}),
        [postCommit]:()=>Response.json({sha:newCommit,tree:{sha:newTree},parents:[{sha:oldCommit}]},{status:201}),
        [`GET ${repoPath}`]:()=>Response.json(repository),
        [`GET ${repoPath}/branches/${branch}`]:()=>Response.json({name:branch,protected:false,commit:{sha:oldCommit}}),
        [patchRef]:()=>ref(newCommit)
    };
}

function writeCalls(calls){
    return calls.filter((call)=>!call.startsWith("GET "));
}

function assertFailed(result,reason){
    assert.equal(result.status,"failed",result.message);
    assert.match(result.message,reason);
    assert.doesNotMatch(JSON.stringify(result),/ghu_|accessToken/);
}

test("requires a current GitHub session before sample synchronization",async(context)=>{
    const calls=mockGitHub(context,{"GET /user":()=>new Response(token,{status:401})});
    const {request,sessionData}=await mockWorker(context);
    delete sessionData.githubSession;
    assertFailed(await request(syncMessage()),/connect|session/i);
    sessionData.githubSession=session(Date.now()-1000);
    assertFailed(await request(syncMessage()),/expired|invalid/i);
    assert.equal(sessionData.githubSession,undefined);
    assert.deepEqual(calls,[]);
    sessionData.githubSession=session();
    assertFailed(await request(syncMessage()),/connect|session/i);
    assert.equal(sessionData.githubSession,undefined);
    assert.deepEqual(calls,["GET /user"]);
});

test("rejects revoked repository access even with a cached eligible repository",async(context)=>{
    const routes=authRoutes();
    const calls=mockGitHub(context,routes);
    const {request}=await mockWorker(context);
    const listed=await request("github.repositories");
    assert.equal(listed.selected?.id,repository.id);
    assert.deepEqual(listed.sampleSyncOptions,sampleOptions);
    routes[repositoriesPath]=()=>Response.json({repositories:[otherRepository]});
    assertFailed(await request(syncMessage()),/write access|available|permission/i);
    assert.equal(calls.filter((call)=>call===repositoriesPath).length,2);
    assert.equal(calls.filter((call)=>call==="GET /user").length,2);
    assert.deepEqual(writeCalls(calls),[]);
});

test("reports rate limits and network failures without exposing request details",async(context)=>{
    const routes={"GET /user":()=>Response.json({message:token},{status:403,headers:{"Retry-After":"60"}})};
    const calls=mockGitHub(context,routes);
    const {request}=await mockWorker(context);
    assertFailed(await request(syncMessage()),/rate limit/i);
    routes["GET /user"]=()=>{throw new Error(token);};
    assertFailed(await request(syncMessage()),/connection|network/i);
    assert.deepEqual(calls,["GET /user","GET /user"]);
});

test("checks the selected repository and disables sample synchronization for ordinary repositories and packed builds",async(context)=>{
    const calls=mockGitHub(context,authRoutes());
    const {request,restart,local,options}=await mockWorker(context);
    delete local[selectionKey];
    assertFailed(await request(syncMessage()),/select|destination|repository/i);
    local[selectionKey]=selection(otherRepository);
    assertFailed(await request(syncMessage(otherRepository.id)),/Arif-kemal\/Leet2Git-Creation-Test/i);
    assert.equal((await request("github.repositories")).sampleSyncOptions,undefined);
    local[selectionKey]=selection(repository);
    options.installType="normal";
    await restart();
    assertFailed(await request(syncMessage()),/development|available|unpacked/i);
    assert.equal((await request("github.repositories")).sampleSyncOptions,undefined);
    assert.deepEqual(writeCalls(calls),[]);
    assert.ok(!calls.some((call)=>call.includes("/git/")));
});

test("does not accept sample-sync requests from unauthorized extension senders",async(context)=>{
    const calls=mockGitHub(context);
    const {request,popupSender}=await mockWorker(context);
    for(const sender of [
        {...popupSender,id:"another-extension"},{...popupSender,origin:"https://example.com"},
        {...popupSender,url:`${popupSender.origin}/src/other.html`},{...popupSender,frameId:1}
    ]){
        assert.equal(await request(syncMessage(),sender),undefined);
    }
    assert.equal(await request({...syncMessage(),repositoryId:"101"}),undefined);
    assert.deepEqual(calls,[]);
});

test("stores README approval only for the verified popup selection and scopes it by repository",async(context)=>{
    const calls=mockGitHub(context,authRoutes());
    const {request,local,popupSender}=await mockWorker(context);
    assert.equal((await request("github.repositories")).readmeIndexEnabled,false);
    const before=calls.length;
    assert.equal(await request(indexMessage(true),{...popupSender,frameId:1}),undefined);
    assert.equal(await request(indexMessage("true")),undefined);
    assert.match((await request(indexMessage(true,otherRepository.id))).message,/selected repository/i);
    assert.equal(local[indexKey],undefined);
    assert.deepEqual(await request(indexMessage(true)),{readmeIndexEnabled:true});
    assert.equal(calls.length,before);
    assert.ok(local[indexKey].approvalId);
    const select=(repositoryId)=>request({type:"github.selectRepository",accountId:user.id,repositoryId});
    assert.equal((await select(otherRepository.id)).readmeIndexEnabled,false);
    assert.deepEqual(await request(indexMessage(true,otherRepository.id)),{readmeIndexEnabled:true});
    assert.equal((await select(repository.id)).readmeIndexEnabled,true);
    assert.deepEqual(await request(indexMessage(false)),{readmeIndexEnabled:false});
    assert.equal(local[indexKey],undefined);
    assert.equal((await select(otherRepository.id)).readmeIndexEnabled,true);
    assert.deepEqual(writeCalls(calls),[]);
});

test("isolates README approval between authenticated accounts on the same repository",async(context)=>{
    const routes=authRoutes();
    const calls=mockGitHub(context,routes);
    const {request,local,restart,sessionData}=await mockWorker(context);
    assert.match((await request(indexMessage(true,repository.id,88))).message,/GitHub connection/i);
    assert.deepEqual(await request(indexMessage(true)),{readmeIndexEnabled:true});
    const originalApproval=local[indexKey];
    const nextUser={id:88,login:"another-user"};
    sessionData.githubSession={...session(),user:nextUser};
    local[`githubRepository:${nextUser.id}`]={...selection(repository),accountId:nextUser.id};
    routes["GET /user"]=()=>Response.json(nextUser);
    await restart();
    assert.equal((await request("github.repositories")).readmeIndexEnabled,false);
    assert.match((await request(indexMessage(false))).message,/GitHub connection/i);
    assert.deepEqual(await request(indexMessage(true,repository.id,nextUser.id)),{readmeIndexEnabled:true});
    assert.notEqual(local[`githubReadmeIndex:${nextUser.id}:${repository.id}`].approvalId,originalApproval.approvalId);
    assert.deepEqual(local[indexKey],originalApproval);
    assert.deepEqual(writeCalls(calls),[]);
});

test("uses only the selected development fixture and targets the new problem directory",async(context)=>{
    const {request}=await mockWorker(context);
    const routes={...authRoutes(),...gitRoutes()};
    let written;
    routes[postTree]=async(request)=>{
        written=await request.json();
        return Response.json({sha:newTree},{status:201});
    };
    const calls=mockGitHub(context,routes);
    assertFailed(await request(syncMessage(repository.id,"unknown")),/available development sample/i);
    assert.deepEqual(calls,[]);

    const listed=await request("github.repositories");
    const option=listed.sampleSyncOptions.find(({key})=>key==="javascript");
    assert.deepEqual(Object.keys(option).sort(),["key","label"]);
    assert.match(option.label,/JavaScript.*Accepted/);
    const result=await request({...syncMessage(repository.id,option.key),submission:{code:"Untrusted input"}});
    assert.equal(result.status,"synced",result.message);
    const prefix="Easy/0009-palindrome-number/";
    assert.deepEqual(written.tree.map(({path})=>path).sort(),[".leet2git.json","README.md","solution.js"].map((file)=>prefix+file));
    assert.match(written.tree.find(({path})=>path.endsWith("solution.js")).content,/function isPalindrome/);
    assert.equal(written.base_tree,oldTree);
});

test("publishes the explicit README opt-in with the submission and consumes that approval",async(context)=>{
    const {request,local}=await mockWorker(context);
    const trees=[];
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [postTree]:async(request)=>{
            trees.push(await request.json());
            return Response.json({sha:newTree},{status:201});
        }
    });
    assert.deepEqual(await request(indexMessage(true)),{readmeIndexEnabled:true});
    assert.deepEqual(calls,[]);
    const initial=await request(syncMessage());
    assert.equal(initial.status,"synced",initial.message);
    assert.equal(initial.indexUpdated,true);
    const readme=trees[0].tree.find(({path})=>path==="README.md");
    assert.ok(readme);
    assert.match(readme.content,/<!-- LEET2GIT:START -->/);
    assert.equal(trees[0].tree.length,4);
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    const verifiedHead={branch,sha:newCommit};
    assert.deepEqual(local[indexKey],{enabled:true,verifiedHead});

    //a remote README deletion does not reuse the old approval
    const later=await request(syncMessage(repository.id,"runtime-error"));
    assert.equal(later.status,"synced",later.message);
    assert.match(later.indexWarning,/README|index/i);
    assert.ok(!trees[1].tree.some(({path})=>path==="README.md"));
    assert.deepEqual(local[indexKey],{enabled:true,verifiedHead});
});

test("rejects a concurrent sample sync and completes against the original selection before changing it",async(context)=>{
    const started=Promise.withResolvers();
    const resume=Promise.withResolvers();
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [getTree]:async()=>{
            started.resolve();
            await resume.promise;
            return emptyTree();
        }
    });
    const {request,local}=await mockWorker(context);
    const first=request(syncMessage());
    await Promise.race([started.promise,first.then((result)=>assert.fail(result.message))]);
    try{
        assertFailed(await request(syncMessage()),/in progress|already|synchronizing/i);
        const changing=request({type:"github.selectRepository",accountId:user.id,repositoryId:otherRepository.id});
        assert.equal(local[selectionKey].id,repository.id);
        resume.resolve();
        const result=await first;
        assert.equal(result.status,"synced",result.message);
        assert.equal(result.commitSha,newCommit);
        assert.equal(calls.indexOf(patchRef)+1,11);
        assert.equal((await changing).selected?.id,otherRepository.id);
        assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    }finally{
        resume.resolve();
    }
});

test("stops before writing if the saved selection changes during snapshot inspection",async(context)=>{
    const {request,local}=await mockWorker(context);
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [getTree]:()=>{
            local[selectionKey]=selection(otherRepository);
            return emptyTree();
        }
    });
    assertFailed(await request(syncMessage()),/select|destination|repository/i);
    assert.deepEqual(writeCalls(calls),[]);
});

test("stops remaining writes if the authenticated account changes after writing the tree",async(context)=>{
    const {request,sessionData}=await mockWorker(context);
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [postTree]:()=>{
            sessionData.githubSession={...session(),user:{id:88,login:"different-user"}};
            return Response.json({sha:newTree},{status:201});
        }
    });
    assertFailed(await request(syncMessage()),/account|session/i);
    assert.deepEqual(writeCalls(calls),[postTree]);
    assert.equal(sessionData.githubSession.user.id,88);
});

test("reports a protected branch rejection and clears the pending update",async(context)=>{
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [patchRef]:()=>Response.json({message:`GH013 Repository rule violations found. ${token}`},{status:422})
    });
    const {request,local}=await mockWorker(context);
    assertFailed(await request(syncMessage()),/protected|protects/i);
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    assert.equal(local[pendingKey],undefined);
});

test("verifies a lost reference-update response after a worker restart without repeating writes",async(context)=>{
    const {request,restart,local}=await mockWorker(context);
    let published=false;
    let verificationUnavailable=true;
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [getRef]:()=>published && verificationUnavailable?new Response(null,{status:502}):ref(published?newCommit:oldCommit),
        [patchRef]:()=>{
            published=true;
            throw new Error("Response lost after GitHub updated the branch.");
        }
    });
    const uncertain=await request(syncMessage());
    assert.equal(uncertain.status,"uncertain",uncertain.message);
    assert.match(uncertain.message,/verify|confirm|check/i);
    assert.deepEqual(local[pendingKey],{branch,previousSha:oldCommit,commitSha:newCommit});
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);

    await restart();
    const recoveryIndex=calls.length;
    const deferred=await request(syncMessage());
    assert.equal(deferred.status,"uncertain",deferred.message);
    assert.deepEqual(local[pendingKey],{branch,previousSha:oldCommit,commitSha:newCommit});
    verificationUnavailable=false;
    const recovered=await request(syncMessage(repository.id,"runtime-error"));
    assert.equal(recovered.status,"synced",recovered.message);
    assert.equal(recovered.commitSha,newCommit);
    assert.equal(recovered.verifiedPrevious,true);
    assert.ok(calls.slice(recoveryIndex).includes(getRef));
    assert.deepEqual(writeCalls(calls.slice(recoveryIndex)),[]);
    assert.equal(local[pendingKey],undefined);
});

test("requires a separate click to retry after verifying a lost update did not publish the commit",async(context)=>{
    const {request,local}=await mockWorker(context);
    const routes={...authRoutes(),...gitRoutes(),[patchRef]:()=>{
        throw new Error("Connection lost before the branch was updated.");
    }};
    const calls=mockGitHub(context,routes);
    assert.equal((await request(syncMessage())).status,"uncertain");
    assert.ok(local[pendingKey]);

    const recoveryIndex=calls.length;
    assertFailed(await request(syncMessage()),/previous commit is absent/i);
    assert.deepEqual(calls.slice(recoveryIndex),["GET /user",installationsPath,repositoriesPath,getRef]);
    assert.equal(local[pendingKey],undefined);

    routes[patchRef]=()=>ref(newCommit);
    const result=await request(syncMessage());
    assert.equal(result.status,"synced",result.message);
    assert.equal(result.commitSha,newCommit);
});

test("verifies an ambiguous indexed commit after restart without reusing or losing approval",async(context)=>{
    const {request,local,restart}=await mockWorker(context);
    let published=false;
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [getRef]:()=>ref(published?newCommit:oldCommit),
        [patchRef]:()=>{
            published=true;
            throw new Error("Response lost after the branch was updated.");
        }
    });
    await request(indexMessage(true));
    const id=local[indexKey].approvalId;
    assert.equal((await request(syncMessage())).status,"uncertain");
    assert.equal(local[indexKey].approvalId,id);
    assert.deepEqual(local[pendingKey].indexState,{accountId:user.id,approvalId:id,verified:true});
    assert.equal(local[pendingKey].indexUpdated,true);
    await restart();
    const recoveryIndex=calls.length;
    const recovered=await request(syncMessage(repository.id,"runtime-error"));
    assert.equal(recovered.status,"synced",recovered.message);
    assert.equal(recovered.verifiedPrevious,true);
    assert.equal(recovered.indexUpdated,true);
    assert.deepEqual(writeCalls(calls.slice(recoveryIndex)),[]);
    assert.deepEqual(local[indexKey],{enabled:true,verifiedHead:{branch,sha:newCommit}});
    assert.equal(local[pendingKey],undefined);
});
