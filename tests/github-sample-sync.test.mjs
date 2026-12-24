import assert from "node:assert/strict";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {sampleOptions} from "../dev/submission-samples.js";
import {observeLeetCodePage} from "../src/capture/observe-submissions.js";
import {readSubmissionPage} from "../src/capture/submission-page.js";
import {authBackendUrl} from "../src/github/oauth.js";
import {acceptedCode,submissionDetail,url as resultUrl} from "./fixtures/submission-detail.mjs";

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
const learningNotesKey=`githubLearningNotesEnabled:${user.id}:${repository.id}`;
const pendingKey=`githubSampleReferenceUpdate:${repository.id}`;
const queueKey="githubSyncQueue";
const restorationKey="githubSessionRestoration";
const alarmName="leet2git.syncQueue";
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

function selection({id,owner,name,default_branch:defaultBranch,private:isPrivate,visibility}){
    return {accountId:user.id,id,owner:owner.login,name,defaultBranch,visibility:visibility??(isPrivate?"private":"public")};
}

function syncMessage(repositoryId=repository.id,sampleKey="wrong-answer"){
    return {type:"github.syncSample",accountId:user.id,repositoryId,sampleKey};
}

function notesMessage(sampleKey="wrong-answer"){
    return {...syncMessage(repository.id,sampleKey),type:"github.openSampleNotes",defaultBranch:branch};
}

function learningNotesMessage(enabled,repositoryId=repository.id,accountId=user.id){
    return {type:"github.setLearningNotes",accountId,repositoryId,enabled};
}

function statisticsMessage(enabled,repositoryId=repository.id,accountId=user.id){
    return {type:enabled===undefined?"github.sampleStatistics":"github.setSampleStatistics",accountId,repositoryId,enabled};
}

function indexMessage(enabled,repositoryId=repository.id,accountId=user.id){
    return {type:"github.setReadmeIndex",accountId,repositoryId,enabled};
}

function retryMessage(id,repositoryId=repository.id,accountId=user.id){
    return {type:"github.retryQueue",id,accountId,repositoryId};
}

function pauseMessage(paused,repositoryId=repository.id,accountId=user.id){
    return {type:"github.setSyncPaused",accountId,repositoryId,paused};
}

function manualMessage(repositoryId=repository.id,accountId=user.id){
    return {type:"github.syncNow",accountId,repositoryId};
}

function selectMessage(repositoryId,accountId=user.id){
    return {type:"github.selectRepository",accountId,repositoryId};
}

function flushEvents(){
    return new Promise((resolve)=>setImmediate(resolve));
}

async function mockWorker(context){
    const clock={now:Date.parse("2026-01-01T12:00:00Z")};
    context.mock.method(Date,"now",()=>clock.now);
    const sessionData={githubSession:session()};
    const local={[selectionKey]:selection(repository)};
    const options={installType:"development"};
    const alarms=new Map();
    const events={};
    const notifications=[];
    const tabs=[];
    const windows=[];
    const documents=new Map();
    let captureOptions;
    function event(name){
        return {addListener:(callback)=>{events[name]=callback;}};
    }
    function storageArea(data){
        return {
            async setAccessLevel({accessLevel}){assert.equal(accessLevel,"TRUSTED_CONTEXTS");},
            async get(key){return {[key]:structuredClone(data[key])};},
            async set(items){
                if(data===local){
                    await options.beforeSet?.(items);
                }
                Object.assign(data,structuredClone(items));
            },
            async remove(keys){
                for(const key of [keys].flat()){
                    delete data[key];
                }
            }
        };
    }
    const extensionId="abcdefghijklmnopabcdefghijklmnop";
    const origin=`chrome-extension://${extensionId}`;
    const popupSender={id:extensionId,origin,url:`${origin}/src/popup/popup.html`,frameId:0};
    globalThis.chrome={
        storage:{session:storageArea(sessionData),local:storageArea(local)},
        management:{getSelf:async()=>options},
        tabs:{create:async({url})=>{tabs.push(url);},get:async(id)=>({id}),onUpdated:event("tabUpdated"),onRemoved:event("tabRemoved")},
        commands:{onCommand:event("command")},
        windows:{create:async({url})=>{windows.push(url);}},
        scripting:{async executeScript({target,func,args}){
            if(func===observeLeetCodePage){
                return [{result:true}];
            }
            if(func!==readSubmissionPage){
                return [];
            }
            if(args[3]?.install){
                return [{result:true,documentId:documents.get(target.tabId)??`document-${target.tabId}`}];
            }
            const location=new URL(args[0],resultUrl);
            const document=submissionDetail(captureOptions);
            return [{result:runInNewContext(`(${func})(...args)`,{args,location,document})}];
        }},
        alarms:{
            async create(name,{when,delayInMinutes}){
                alarms.set(name,{name,scheduledTime:when??clock.now+delayInMinutes*60000});
            },
            async get(name){return alarms.get(name);},
            async getAll(){return [...alarms.values()];},
            async clear(name){return alarms.delete(name);},
            onAlarm:event("alarm")
        },
        runtime:{
            id:extensionId,getURL:(path)=>`${origin}/${path}`,
            onMessage:event("message"),onStartup:event("startup"),onInstalled:event("installed"),
            sendMessage:async(message)=>{notifications.push(message);}
        }
    };
    context.after(async()=>{
        await flushEvents();
        delete globalThis.chrome;
    });
    async function restart(){
        await flushEvents();
        for(const name of Object.keys(events)){
            delete events[name];
        }
        await import(`../src/background/service-worker.js?sample-sync-test=${++workerNumber}`);
        await flushEvents();
    }
    await restart();
    function request(message,sender=popupSender){
        return new Promise((resolve)=>{
            if(!events.message(message,sender,resolve)){
                resolve(undefined);
            }
        });
    }
    async function fireAlarm(name=alarmName){
        const alarm=alarms.get(name);
        assert.ok(alarm,`No scheduled alarm named ${name}`);
        assert.equal(typeof events.alarm,"function");
        clock.now=Math.max(clock.now,alarm.scheduledTime);
        alarms.delete(name);
        await events.alarm(alarm);
    }
    async function capture(url=resultUrl,options={},id=42){
        captureOptions=options;
        await events.command("capture-submission",{id,url});
        const previewUrl=windows.at(-1);
        const key=new URL(previewUrl).hash.slice(1);
        return {preview:sessionData[key],message:{type:"github.confirmCaptureSync",key},sender:{...popupSender,url:previewUrl}};
    }
    return {request,restart,popupSender,options,sessionData,local,alarms,clock,fireAlarm,events,notifications,tabs,capture,documents,windows};
}

function mockGitHub(context,routes={},authorizationCalls){
    const calls=[];
    const unexpected=[];
    context.after(()=>assert.deepEqual(unexpected,[]));
    context.mock.method(globalThis,"fetch",async(request,options)=>{
        if(authorizationCalls && typeof request==="string"){
            const url=new URL(request);
            assert.equal(url.origin,authBackendUrl);
            assert.equal(options.method,"POST");
            authorizationCalls.push(url.pathname);
            if(url.pathname==="/github/start"){
                return Response.json({clientId:"test-client-id"});
            }
            assert.equal(url.pathname,"/github/exchange");
            return Response.json({accessToken:token,expiresAt:Date.now()+3600000});
        }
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

function mockSilentAuthorization(){
    const redirectUri=`https://${chrome.runtime.id}.chromiumapp.org/github`;
    chrome.identity={getRedirectURL:()=>redirectUri,async launchWebAuthFlow({url,interactive}){
        assert.equal(interactive,false);
        return `${redirectUri}?code=sample-restore-code&state=${new URL(url).searchParams.get("state")}`;
    }};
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

function advancingGitRoutes(){
    const routes={...authRoutes(),...gitRoutes()};
    const remote={head:oldCommit,tree:oldTree,posts:[],published:[]};
    const nextTrees=[newTree,"e".repeat(40),"2".repeat(40)];
    const nextCommits=[newCommit,"f".repeat(40),"3".repeat(40)];
    const groups=[];
    routes[getRef]=()=>ref(remote.head);
    routes[`GET ${repoPath}/branches/${branch}`]=()=>Response.json({name:branch,protected:false,commit:{sha:remote.head}});
    routes[postTree]=async(request)=>{
        const posted=await request.json();
        assert.equal(posted.base_tree,remote.tree);
        const step=remote.posts.length;
        const sha=nextTrees[step];
        const [difficulty]=posted.tree[0].path.split("/");
        assert.ok(!groups.some(({path})=>path===difficulty));
        groups.push({path:difficulty,mode:"040000",type:"tree",sha:String(step+1).padStart(40,"0")});
        const tree=[...groups];
        routes[`GET ${repoPath}/git/trees/${sha}`]=()=>Response.json({sha,truncated:false,tree});
        remote.posts.push(posted);
        return Response.json({sha},{status:201});
    };
    routes[postCommit]=async(request)=>{
        const step=remote.posts.length-1;
        const {tree,parents}=await request.json();
        assert.equal(tree,nextTrees[step]);
        assert.deepEqual(parents,[remote.head]);
        const sha=nextCommits[step];
        const commit={sha,tree:{sha:tree},parents:[{sha:remote.head}]};
        routes[`GET ${repoPath}/git/commits/${sha}`]=()=>Response.json(commit);
        return Response.json(commit,{status:201});
    };
    routes[patchRef]=async(request)=>{
        const step=remote.posts.length-1;
        const {sha,force}=await request.json();
        assert.equal(force,false);
        assert.equal(sha,nextCommits[step]);
        remote.head=sha;
        remote.tree=nextTrees[step];
        remote.published.push(sha);
        return ref(sha);
    };
    return {routes,remote};
}

function writeCalls(calls){
    return calls.filter((call)=>!call.startsWith("GET "));
}

function assertFailed(result,reason){
    assert.equal(result.status,"failed",result.message);
    assert.match(result.message,reason);
    assert.doesNotMatch(JSON.stringify(result),/ghu_|accessToken/);
}

function queuedEntries(local){
    return local[queueKey]?.entries??[];
}

async function waitFor(condition,message){
    const deadline=performance.now()+1000;
    while(performance.now()<deadline){
        const result=condition();
        if(result){
            return result;
        }
        await new Promise((resolve)=>setTimeout(resolve,1));
    }
    assert.fail(message);
}

test("selecting and allowing sync publishes the first verified capture without another login or confirmation",async(context)=>{
    const authorizationCalls=[];
    const calls=mockGitHub(context,{...authRoutes(),...gitRoutes()},authorizationCalls);
    const {request,capture,local,restart}=await mockWorker(context);
    delete local[selectionKey];
    const syncDestination=`${user.login}/${repository.name} (private)`;
    assert.equal((await request({...selectMessage(repository.id),syncDestination})).captureApproved,true);
    await restart();
    assert.equal((await request("github.repositories")).captureApproved,true);
    assert.equal((await capture()).preview.sync,undefined);
    await waitFor(()=>calls.includes(patchRef) && !queuedEntries(local).length,"The first capture should publish automatically.");
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    assert.deepEqual(authorizationCalls,[]);
});

test("refresh, missing repositories and stale choices never approve a saved destination",async(context)=>{
    const calls=mockGitHub(context,authRoutes());
    const {request,capture,local}=await mockWorker(context);
    const syncDestination=`${user.login}/${repository.name} (private)`;
    assert.equal((await request("github.refreshRepositories")).captureApproved,false);
    assert.equal((await request({...selectMessage(999),syncDestination})).captureApproved,false);
    for(const label of [syncDestination.replace("private","public"),syncDestination.replace(repository.name,"other")]){
        const result=await request({...selectMessage(repository.id),syncDestination:label});
        assert.match(result.message,/repository changed/i);
    }
    assert.equal((await capture()).preview.sync.destination.repository.id,repository.id);
    assert.deepEqual(queuedEntries(local),[]);
    assert.deepEqual(writeCalls(calls),[]);
});

test("approving an existing selection respects pause and leaves new visibility unapproved",async(context)=>{
    const routes=authRoutes();
    const calls=mockGitHub(context,routes);
    const {request,capture,local}=await mockWorker(context);
    await request(pauseMessage(true));
    const syncDestination=`${user.login}/${repository.name} (private)`;
    await request({...selectMessage(repository.id),syncDestination});
    assert.equal((await capture()).preview.sync,undefined);
    assert.equal(queuedEntries(local).length,1);
    routes[repositoriesPath]=()=>Response.json({repositories:[{...repository,private:false}]});
    assert.equal((await request("github.refreshRepositories")).captureApproved,false);
    const next=await capture(resultUrl.replace("123456","123457"),{},43);
    assert.equal(next.preview.sync.destination.repository.visibility,"public");
    assert.equal(queuedEntries(local).length,1);
    assert.deepEqual(writeCalls(calls),[]);
});

test("requires a current GitHub session before sample synchronization",async(context)=>{
    const routes={"GET /user":()=>new Response(token,{status:401})};
    const calls=mockGitHub(context,routes);
    const {request,sessionData,local}=await mockWorker(context);
    delete sessionData.githubSession;
    assertFailed(await request(syncMessage()),/connect|session/i);
    sessionData.githubSession=session(Date.now()-1000);
    assertFailed(await request(syncMessage()),/expired|invalid/i);
    assert.equal(sessionData.githubSession,undefined);
    assert.deepEqual(calls,[]);
    assert.deepEqual(queuedEntries(local),[]);
    sessionData.githubSession=session();
    assertFailed(await request(syncMessage()),/connect|session|authentication/i);
    assert.equal(sessionData.githubSession,undefined);
    assert.deepEqual(calls,["GET /user"]);
    assert.equal(queuedEntries(local)[0].state,"blocked");
    assert.equal(queuedEntries(local)[0].failure,"authentication");

    Object.assign(routes,authRoutes(),gitRoutes());
    sessionData.githubSession=session();
    assert.equal((await request("github.connect")).state,"connected");
    await waitFor(()=>queuedEntries(local).length===0,"Reconnecting did not resume the saved submission.");
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
});

test("rejects revoked repository access even with a cached eligible repository",async(context)=>{
    const routes=authRoutes();
    const calls=mockGitHub(context,routes);
    const {request,local,alarms}=await mockWorker(context);
    const listed=await request("github.repositories");
    assert.equal(listed.selected?.id,repository.id);
    assert.deepEqual(listed.sampleSyncOptions,sampleOptions);
    routes[repositoriesPath]=()=>Response.json({repositories:[otherRepository]});
    assertFailed(await request(syncMessage()),/write access|available|permission|repository access/i);
    assert.equal(calls.filter((call)=>call===repositoriesPath).length,2);
    assert.equal(calls.filter((call)=>call==="GET /user").length,2);
    assert.deepEqual(writeCalls(calls),[]);
    assert.equal(queuedEntries(local)[0].state,"blocked");
    assert.equal(queuedEntries(local)[0].failure,"repositoryAccess");
    assert.equal(alarms.has(alarmName),false);
});

test("rechecks the account and installation permission after warming the Git object cache",async(context)=>{
    const routes={...authRoutes(),...gitRoutes()};
    const calls=mockGitHub(context,routes);
    const {request,local}=await mockWorker(context);
    assert.equal((await request(syncMessage())).status,"synced");
    const before=calls.length;
    routes[installationsPath]=()=>Response.json({installations:[{...installation,permissions:{contents:"read"}}]});
    assertFailed(await request(syncMessage(repository.id,"runtime-error")),/repository access required/i);
    assert.deepEqual(calls.slice(before),["GET /user",installationsPath]);
    assert.equal(queuedEntries(local)[0]?.failure,"repositoryAccess");
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
});

test("reports rate limits and network failures without exposing request details",async(context)=>{
    const routes={"GET /user":()=>Response.json({message:token},{status:403,headers:{"Retry-After":"180"}})};
    const calls=mockGitHub(context,routes);
    const {request,local,alarms,clock,fireAlarm}=await mockWorker(context);
    const limited=await request(syncMessage());
    assert.equal(limited.status,"queued",limited.message);
    assert.match(limited.message,/rate limit/i);
    assert.equal(queuedEntries(local)[0].state,"retry");
    assert.equal(queuedEntries(local)[0].failure,"rateLimit");
    assert.equal(queuedEntries(local)[0].nextAt,clock.now+180000);
    assert.equal(alarms.get(alarmName)?.scheduledTime,clock.now+180000);
    routes["GET /user"]=()=>{throw new Error(token);};
    const disconnected=await request(syncMessage(repository.id,"runtime-error"));
    assert.equal(disconnected.status,"queued",disconnected.message);
    assert.equal(queuedEntries(local)[1].state,"queued");
    assert.deepEqual(calls,["GET /user"]);
    await fireAlarm();
    await waitFor(()=>queuedEntries(local)[0]?.failure==="network","The network retry did not persist its failure.");
    assert.equal(queuedEntries(local)[0].state,"retry");
    assert.equal(queuedEntries(local)[0].attempts,2);
    assert.equal(queuedEntries(local)[0].nextAt,clock.now+120000);
    await waitFor(()=>alarms.get(alarmName)?.scheduledTime===clock.now+60000,"The worker did not rearm for the later eligible entry.");
    const status=await request("github.queueStatus");
    assert.match(status.entries[0].message,/connection/i);
    assert.doesNotMatch(JSON.stringify([limited,disconnected,status,queuedEntries(local)]),/ghu_|accessToken/);
    assert.deepEqual(calls,["GET /user","GET /user"]);
});

test("recreates a lost retry alarm on reload and stops automatic retries at the attempt limit",async(context)=>{
    const calls=mockGitHub(context,{"GET /user":()=>{throw new Error("Offline.");}});
    const {request,local,restart,alarms,clock,fireAlarm,events}=await mockWorker(context);
    assert.equal(typeof events.startup,"function");
    assert.equal(typeof events.installed,"function");
    assert.equal((await request(syncMessage())).status,"queued");
    const [saved]=queuedEntries(local);
    assert.equal(saved.nextAt,clock.now+60000);
    alarms.clear();
    await restart();
    await waitFor(()=>alarms.get(alarmName)?.scheduledTime===saved.nextAt,"The restarted worker did not restore the retry alarm.");
    assert.deepEqual(calls,["GET /user"]);

    for(const [attempt,delay] of [[2,120000],[3,240000]]){
        await fireAlarm();
        await waitFor(()=>queuedEntries(local)[0]?.attempts===attempt &&
            alarms.get(alarmName)?.scheduledTime===clock.now+delay,"The next retry deadline was not scheduled.");
    }
    await fireAlarm();
    await waitFor(()=>queuedEntries(local)[0]?.state==="blocked" && !alarms.has(alarmName),"The retry limit did not stop the queue.");
    assert.equal(calls.length,4);
    assert.equal(queuedEntries(local)[0].id,saved.id);
    assert.equal(queuedEntries(local)[0].failure,"retryLimit");
    assert.equal(queuedEntries(local)[0].submission.code,saved.submission.code);
    assert.deepEqual(writeCalls(calls),[]);
});

test("retains a capped rate-limited entry for manual retry after the cooldown",async(context)=>{
    const routes={...authRoutes(),...gitRoutes(),"GET /user":()=>new Response(null,{status:429,headers:{"Retry-After":"180"}})};
    const calls=mockGitHub(context,routes);
    const {request,local,alarms,clock,fireAlarm}=await mockWorker(context);
    assert.equal((await request(syncMessage())).status,"queued");
    for(const [attempt,delay] of [[2,180000],[3,240000]]){
        await fireAlarm();
        await waitFor(()=>queuedEntries(local)[0]?.attempts===attempt &&
            alarms.get(alarmName)?.scheduledTime===clock.now+delay,"The rate-limit retry was not scheduled.");
    }
    await fireAlarm();
    await waitFor(()=>queuedEntries(local)[0]?.state==="blocked" && !alarms.has(alarmName),"The rate-limit cap did not stop automatic retries.");
    const [entry]=queuedEntries(local);
    assert.equal(entry.failure,"rateLimit");
    assert.equal((await request("github.queueStatus")).entries[0].canRetry,false);
    assertFailed(await request(retryMessage(entry.id)),/deadline/i);
    assert.deepEqual(calls,Array(4).fill("GET /user"));

    clock.now=entry.nextAt;
    assert.equal((await request("github.queueStatus")).entries[0].canRetry,true);
    routes["GET /user"]=()=>Response.json(user);
    assert.equal((await request(retryMessage(entry.id))).status,"synced");
    assert.deepEqual(queuedEntries(local),[]);
});

test("pause silences retry alarms while manual sync and resume honor the GitHub cooldown",async(context)=>{
    const {request,local,alarms,events,clock}=await mockWorker(context);
    const reset=clock.now+180000;
    const routes={...authRoutes(),...gitRoutes(),"GET /user":()=>Response.json({message:"Primary quota exhausted."},{
        status:403,headers:{"X-RateLimit-Remaining":"0","X-RateLimit-Reset":String(reset/1000)}
    })};
    const calls=mockGitHub(context,routes);
    assert.equal((await request(syncMessage())).status,"queued");
    const [saved]=queuedEntries(local);
    assert.equal(saved.failure,"rateLimit");
    assert.equal(saved.nextAt,reset);
    assert.equal(alarms.get(alarmName)?.scheduledTime,reset);

    assert.deepEqual(await request(pauseMessage(true)),{automaticPaused:true});
    await waitFor(()=>!alarms.has(alarmName),"Pausing did not clear the automatic retry alarm.");
    const waiting=await request(manualMessage());
    assert.equal(waiting.status,"queued",waiting.message);
    assert.equal(waiting.nextAt,reset);
    assertFailed(await request(retryMessage(saved.id)),/limit|deadline|wait/i);
    assert.deepEqual(queuedEntries(local),[saved]);
    assert.deepEqual(calls,["GET /user"]);

    assert.deepEqual(await request(pauseMessage(false)),{automaticPaused:false});
    await waitFor(()=>alarms.get(alarmName)?.scheduledTime===reset,"Resume did not restore the original retry deadline.");
    const pendingAlarm=alarms.get(alarmName);
    assert.deepEqual(calls,["GET /user"]);
    assert.deepEqual(await request(pauseMessage(true)),{automaticPaused:true});
    await waitFor(()=>!alarms.has(alarmName),"The retry alarm remained active after pausing again.");
    routes["GET /user"]=()=>Response.json(user);
    clock.now=reset;
    await events.alarm(pendingAlarm);
    await flushEvents();
    assert.deepEqual(calls,["GET /user"]);
    assert.deepEqual(queuedEntries(local),[saved]);

    assert.equal((await request(manualMessage())).status,"synced");
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    assert.deepEqual(queuedEntries(local),[]);
    assert.equal((await request("github.queueStatus")).automaticPaused,true);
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
    assert.deepEqual(queuedEntries(local),[]);
});

test("does not accept sample-sync requests from unauthorized extension senders",async(context)=>{
    const calls=mockGitHub(context);
    const {request,popupSender}=await mockWorker(context);
    for(const sender of [
        {...popupSender,id:"another-extension"},{...popupSender,origin:"https://example.com"},
        {...popupSender,url:`${popupSender.origin}/src/other.html`},{...popupSender,frameId:1}
    ]){
        assert.equal(await request(syncMessage(),sender),undefined);
        assert.equal(await request(notesMessage(),sender),undefined);
        assert.equal(await request(learningNotesMessage(true),sender),undefined);
        assert.equal(await request("github.queueStatus",sender),undefined);
        assert.equal(await request(retryMessage("123"),sender),undefined);
    }
    assert.equal(await request({...syncMessage(),repositoryId:"101"}),undefined);
    assert.deepEqual(calls,[]);
});

test("learning notes start disabled and keep the local preference across browser restarts",async(context)=>{
    const calls=mockGitHub(context,authRoutes());
    const {request,restart,local,sessionData,tabs}=await mockWorker(context);
    const defaults=await request("github.repositories");
    assert.equal(defaults.learningNotesEnabled,false);
    assert.deepEqual(defaults.sampleSyncOptions,sampleOptions);
    assert.equal(local[learningNotesKey],undefined);
    const before=calls.length;
    assertFailed(await request(notesMessage()),/enable learning notes/i);
    assert.deepEqual(await request(learningNotesMessage(true)),{learningNotesEnabled:true});
    assert.equal(calls.length,before);
    assert.equal(local[learningNotesKey],true);

    delete sessionData.githubSession;
    await restart();
    assert.equal((await request("github.repositories")).connection.state,"disconnected");
    sessionData.githubSession=session();
    assert.equal((await request("github.repositories")).learningNotesEnabled,true);
    assert.deepEqual(await request(learningNotesMessage(false)),{learningNotesEnabled:false});
    assert.equal(local[learningNotesKey],undefined);

    delete sessionData.githubSession;
    await restart();
    sessionData.githubSession=session();
    assert.equal((await request("github.repositories")).learningNotesEnabled,false);
    assertFailed(await request(notesMessage()),/enable learning notes/i);
    assert.deepEqual(tabs,[]);
    assert.ok(calls.every((call)=>!call.includes("/git/")));
    assert.deepEqual(writeCalls(calls),[]);
});

test("keeps the notes preference scoped to the active account and development repository",async(context)=>{
    const {request,restart,local,sessionData,options}=await mockWorker(context);
    const nextUser={id:88,login:"another-user"};
    const calls=mockGitHub(context,{...authRoutes(),"GET /user":()=>Response.json(nextUser)});
    assert.equal(await request(learningNotesMessage("true")),undefined);
    assert.match((await request(learningNotesMessage(true,repository.id,nextUser.id))).message,/GitHub connection/i);
    assert.match((await request(learningNotesMessage(true,otherRepository.id))).message,/development test repository/i);
    options.installType="normal";
    assert.match((await request(learningNotesMessage(true))).message,/unpacked/i);
    options.installType="development";
    assert.equal(local[learningNotesKey],undefined);
    assert.deepEqual(await request(learningNotesMessage(true)),{learningNotesEnabled:true});
    assert.deepEqual(calls,[]);

    sessionData.githubSession={...session(),user:nextUser};
    local[`githubRepository:${nextUser.id}`]={...selection(repository),accountId:nextUser.id};
    await restart();
    assert.equal((await request("github.repositories")).learningNotesEnabled,false);
    assert.match((await request(learningNotesMessage(false))).message,/GitHub connection/i);
    assert.equal(local[learningNotesKey],true);
    assert.equal((await request(selectMessage(otherRepository.id,nextUser.id))).learningNotesEnabled,undefined);
    assert.match((await request(learningNotesMessage(true,otherRepository.id,nextUser.id))).message,/development test repository/i);
    assert.deepEqual(writeCalls(calls),[]);
});

test("opens the GitHub editor for each selected problem with read-only requests",async(context)=>{
    const difficultyTree="e".repeat(40);
    const problemTree="f".repeat(40);
    const tree=(sha,...tree)=>Response.json({sha,truncated:false,tree});
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [getTree]:()=>tree(oldTree,{path:"Easy",type:"tree",mode:"040000",sha:difficultyTree}),
        [`GET ${repoPath}/git/trees/${difficultyTree}`]:()=>tree(difficultyTree,
            {path:"0009-palindrome-number",type:"tree",mode:"040000",sha:problemTree}),
        [`GET ${repoPath}/git/trees/${problemTree}`]:()=>tree(problemTree,{path:"NOTES.md",type:"blob",mode:"100644",sha:newTree})
    });
    const {request,local,tabs}=await mockWorker(context);
    const original=structuredClone(local);
    assert.deepEqual(await request(learningNotesMessage(true)),{learningNotesEnabled:true});
    assert.equal((await request({...notesMessage(),path:"../../README.md",url:"https://example.com"})).status,"opened");
    assert.equal((await request(notesMessage("javascript"))).status,"opened");
    assert.equal((await request(notesMessage("add-two-numbers"))).status,"opened");
    const base=`https://github.com/${user.login}/${repository.name}`;
    const edit=`${base}/edit/${branch}/Easy/0009-palindrome-number/NOTES.md`;
    const before=calls.length;
    assert.deepEqual(await request(learningNotesMessage(false)),{learningNotesEnabled:false});
    assertFailed(await request(notesMessage()),/enable learning notes/i);
    assert.equal(calls.length,before);
    assert.deepEqual(tabs,[edit,edit,`${base}/new/${branch}?filename=Medium%2F0002-add-two-numbers%2FNOTES.md`]);
    assert.deepEqual(writeCalls(calls),[]);
    assert.deepEqual(local,original);
});

test("notes require a current development account, repository, and default branch",async(context)=>{
    const {request,local,options,tabs}=await mockWorker(context);
    let remoteUser=user;
    let eligible=repository;
    const calls=mockGitHub(context,{
        ...authRoutes(),
        "GET /user":()=>Response.json(remoteUser),
        [repositoriesPath]:()=>Response.json({repositories:[eligible,otherRepository]}),
        [getRef]:()=>new Response(null,{status:404})
    });
    assertFailed(await request(notesMessage("../README.md")),/development sample/i);
    assertFailed(await request({...notesMessage(),accountId:999}),/GitHub connection/i);
    assertFailed(await request({...notesMessage(),defaultBranch:"stale"}),/refresh repositories/i);
    local[selectionKey]=selection(otherRepository);
    assertFailed(await request({...notesMessage(),repositoryId:otherRepository.id}),/development test repository/i);
    local[selectionKey]=selection(repository);
    options.installType="normal";
    assertFailed(await request(notesMessage()),/unpacked/i);
    options.installType="development";
    assert.deepEqual(calls,[]);

    assert.deepEqual(await request(learningNotesMessage(true)),{learningNotesEnabled:true});
    remoteUser={...user,id:999};
    assertFailed(await request(notesMessage()),/account changed/i);
    remoteUser=user;
    for(const changed of [{...repository,id:103},{...repository,default_branch:"stale"},{...repository,permissions:{push:false}}]){
        eligible=changed;
        assertFailed(await request(notesMessage()),/verify access/i);
    }
    assert.ok(calls.every((call)=>!call.includes("/git/")));
    eligible=repository;
    assertFailed(await request(notesMessage()),/could not open problem notes/i);
    assert.deepEqual(tabs,[]);
    assert.deepEqual(writeCalls(calls),[]);
});

test("checks the saved selection and session again before opening notes",async(context)=>{
    const {request,local,sessionData,tabs}=await mockWorker(context);
    let changeDestination=()=>{local[selectionKey]=selection(otherRepository);};
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [getTree]:()=>{
            changeDestination();
            return emptyTree();
        }
    });
    assert.deepEqual(await request(learningNotesMessage(true)),{learningNotesEnabled:true});
    assertFailed(await request(notesMessage()),/refresh repositories/i);
    local[selectionKey]=selection(repository);
    changeDestination=()=>{sessionData.githubSession={...session(),user:{...user,id:999}};};
    assertFailed(await request(notesMessage()),/account changed/i);
    assert.deepEqual(tabs,[]);
    assert.deepEqual(writeCalls(calls),[]);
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
    const {request,local,notifications}=await mockWorker(context);
    const routes={...authRoutes(),...gitRoutes()};
    let written;
    routes[postTree]=async(remoteRequest)=>{
        assert.equal(queuedEntries(local)[0].accountId,user.id);
        assert.equal(queuedEntries(local)[0].repository.id,repository.id);
        assert.equal(queuedEntries(local)[0].state,"processing");
        const status=await request("github.queueStatus");
        assert.equal(status.entries[0].state,"processing");
        assert.equal(status.lastResult,undefined);
        written=await remoteRequest.json();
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
    assert.deepEqual(queuedEntries(local),[]);
    assert.equal((await request("github.queueStatus")).lastResult?.commitSha,newCommit);
    assert.ok(notifications.includes("github.queueChanged"));
});

test("never contacts GitHub when the submission cannot be stored",async(context)=>{
    const calls=mockGitHub(context);
    const {request,local,options}=await mockWorker(context);
    options.beforeSet=(items)=>{
        if(Object.hasOwn(items,queueKey)){
            throw new Error(token);
        }
    };
    assertFailed(await request(syncMessage()),/save|storage|queue/i);
    assert.deepEqual(queuedEntries(local),[]);
    assert.deepEqual(calls,[]);
});

test("a successful silent authorization probe leaves pending submissions waiting for a connection",async(context)=>{
    const calls=[];
    const probeToken="ghu_probe_fixture";
    context.mock.method(globalThis,"fetch",async(request,options)=>{
        if(typeof request==="string"){
            calls.push(new URL(request).pathname);
            assert.equal(options.method,"POST");
            if(request.endsWith("/github/start")){
                return Response.json({clientId:"test-client-id"});
            }
            assert.ok(request.endsWith("/github/exchange"));
            return Response.json({accessToken:probeToken,expiresAt:Date.now()+3600000});
        }
        calls.push(new URL(request.url).pathname);
        assert.equal(request.url,"https://api.github.com/user");
        assert.equal(request.headers.get("Authorization"),`Bearer ${probeToken}`);
        return Response.json(user);
    });
    const {request,restart,local,sessionData}=await mockWorker(context);
    const redirectUri=`https://${chrome.runtime.id}.chromiumapp.org/github`;
    chrome.identity={getRedirectURL:()=>redirectUri,async launchWebAuthFlow({url,interactive}){
        assert.equal(interactive,false);
        return `${redirectUri}?code=sample-probe-code&state=${new URL(url).searchParams.get("state")}`;
    }};
    assert.equal((await request(pauseMessage(true))).automaticPaused,true);
    assert.equal((await request(syncMessage())).status,"queued");
    assert.deepEqual(await request("github.disconnect"),{state:"disconnected"});
    delete local[`githubAutomaticSyncPaused:${user.id}:${repository.id}`];
    await restart();
    const before=structuredClone(queuedEntries(local));
    const result=await request({type:"github.testSilentAuthorization",expectedAccountId:user.id});
    assert.equal(result.state,"authorized");
    assert.equal(sessionData.githubSession,undefined);
    assert.equal((await request("github.queueStatus")).waitingCount,1);
    assert.deepEqual(queuedEntries(local),before);
    assert.deepEqual(calls,["/github/start","/github/exchange","/user"]);
});

test("restoration preserves queue isolation, synchronization pause, retry timing, and uncertain update state",async(context)=>{
    const authorizationCalls=[];
    const otherUser={id:88,login:"another-user"};
    let githubUser=otherUser;
    const calls=mockGitHub(context,{...authRoutes(),"GET /user":()=>Response.json(githubUser)},authorizationCalls);
    const {request,restart,local,sessionData,alarms,clock}=await mockWorker(context);
    mockSilentAuthorization();
    assert.deepEqual(await request(pauseMessage(true)),{automaticPaused:true});
    assert.equal((await request(syncMessage())).status,"queued");
    assert.equal((await request(syncMessage(repository.id,"add-two-numbers"))).status,"queued");
    const [blocked,rateLimited]=queuedEntries(local);
    Object.assign(blocked,{state:"blocked",failure:"authentication",attempts:2});
    const deadline=clock.now+60000;
    Object.assign(rateLimited,{state:"retry",failure:"rateLimit",attempts:1,nextAt:deadline});
    const otherEntry={...blocked,id:crypto.randomUUID(),accountId:otherUser.id};
    queuedEntries(local).push(otherEntry);
    const journal={accountId:user.id,queueId:blocked.id,branch,previousSha:oldCommit,commitSha:newCommit};
    local[pendingKey]=journal;
    local[restorationKey]={accountId:user.id,enabled:true};
    local[`githubRepository:${otherUser.id}`]={...selection(otherRepository),accountId:otherUser.id};
    const before=structuredClone(local);
    delete sessionData.githubSession;
    await restart();
    assert.deepEqual(authorizationCalls,[]);
    assert.equal((await request("github.status")).message,"GitHub account mismatch. Please verify your account and try again.");
    assert.equal((await request("github.queueStatus")).waitingCount,3);
    assert.deepEqual(local,before);
    assert.deepEqual(calls,["GET /user"]);

    //clear the browser-session marker while retaining the profile's durable state
    delete sessionData.githubSessionRestorationAttempt;
    await restart();
    githubUser=user;
    assert.deepEqual(await request("github.status"),{state:"connected",username:user.login,restorationEnabled:true});
    await waitFor(()=>queuedEntries(local)[0]?.state==="queued","Restoration did not release the original authentication block.");
    const status=await request("github.queueStatus");
    assert.equal(status.automaticPaused,true);
    assert.equal(status.waitingCount,1);
    assert.deepEqual(queuedEntries(local).slice(1),before[queueKey].entries.slice(1));
    assert.deepEqual(local[pendingKey],journal);
    const {accountId,...selected}=selection(repository);
    const listed=await request("github.repositories");
    assert.equal(listed.accountId,accountId);
    assert.deepEqual(listed.selected,{...selected,visibility:"private"});
    assert.deepEqual(writeCalls(calls),[]);
    assert.equal(alarms.has(alarmName),false);

    assert.deepEqual(await request(pauseMessage(false)),{automaticPaused:false});
    await waitFor(()=>alarms.get(alarmName)?.scheduledTime===deadline,"Resume did not honor the saved GitHub cooldown.");
    assert.deepEqual(local[pendingKey],journal);
    assert.deepEqual(writeCalls(calls),[]);
    assert.deepEqual(await request("github.disconnect"),{state:"disconnected"});
    assert.equal(local[restorationKey],undefined);
    assert.equal(queuedEntries(local).length,3);
    assert.deepEqual(local[pendingKey],journal);
    assert.deepEqual(authorizationCalls,["/github/start","/github/exchange","/github/start","/github/exchange"]);
});

test("stages observed sample metadata independently of GitHub and synchronization queue failures",async(context)=>{
    const calls=mockGitHub(context,{...authRoutes(),[getRef]:()=>new Response(null,{status:409})});
    const {request,restart,local,options,popupSender}=await mockWorker(context);
    assert.equal((await request("github.repositories")).statisticsEnabled,false);
    const before=calls.length;
    assert.equal(await request(statisticsMessage(true),{...popupSender,frameId:1}),undefined);
    assert.match((await request(statisticsMessage(true,repository.id,99))).message,/connect GitHub/i);
    assert.match((await request(statisticsMessage(true,otherRepository.id))).message,/test repository/i);
    assert.deepEqual(await request(statisticsMessage(true)),{statisticsEnabled:true});
    assert.equal(calls.length,before);

    assertFailed(await request(syncMessage()),/initial commit/i);
    assert.equal(local.statisticsPending.observations.length,1);
    assert.equal(local.statisticsPending.observations[0].submission.submissionId,"sample-palindrome-01");
    assert.ok(!Object.hasOwn(local.statisticsPending.observations[0].submission,"code"));
    //the Node worker has no IndexedDB, so observations remain staged through restarts and retries
    await restart();
    const [entry]=queuedEntries(local);
    await request(retryMessage(entry.id));
    assert.equal(local.statisticsPending.observations.length,1);
    const onlineCalls=calls.length;
    const view=await request(statisticsMessage());
    assert.equal(view.collecting,true);
    assert.equal(view.waiting,1);
    assert.match(view.message,/unavailable/i);
    assert.equal(calls.length,onlineCalls);

    options.beforeSet=(items)=>{
        if(Object.hasOwn(items,queueKey)){
            throw new Error("Simulated full queue storage.");
        }
    };
    assertFailed(await request(syncMessage(repository.id,"runtime-error")),/save the synchronization queue/i);
    assert.equal(local.statisticsPending.observations.length,2);
    assert.equal(calls.length,onlineCalls);
    assert.deepEqual(await request(statisticsMessage(false)),{statisticsEnabled:false});
    assertFailed(await request(syncMessage(repository.id,"accepted")),/save the synchronization queue/i);
    assert.equal(local.statisticsPending.observations.length,2);
    assert.equal(calls.length,onlineCalls);
});

test("a slow or failed statistics save allows synchronization to publish",async(context)=>{
    const calls=mockGitHub(context,{...authRoutes(),...gitRoutes()});
    const {request,options,local}=await mockWorker(context);
    assert.deepEqual(await request(statisticsMessage(true)),{statisticsEnabled:true});
    const release=Promise.withResolvers();
    options.beforeSet=async(items)=>{
        if(Object.hasOwn(items,"statisticsPending")){
            await release.promise;
            throw new Error(token);
        }
    };
    const synchronization=request(syncMessage());
    try{
        await waitFor(()=>calls.includes(patchRef),"GitHub should publish while statistics storage is pending");
    }finally{
        release.resolve();
    }
    const result=await synchronization;
    assert.equal(result.status,"synced");
    assert.match(result.statisticsWarning,/could not save this observation/i);
    assert.doesNotMatch(result.statisticsWarning,/ghu_|accessToken/);
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    assert.equal(local.statisticsPending,undefined);
    assert.deepEqual(queuedEntries(local),[]);
});

test("confirms a real destination once, then uses the persistent queue and real statistics",async(context)=>{
    const otherPath=`/repos/${user.login}/${otherRepository.name}`;
    const routes={...authRoutes(),...Object.fromEntries(Object.entries(gitRoutes())
        .map(([path,route])=>[path.replace(repoPath,otherPath),route])),[`GET ${otherPath}`]:()=>Response.json(otherRepository)};
    const calls=mockGitHub(context,routes);
    const {request,capture,local,options,restart,fireAlarm,alarms}=await mockWorker(context);
    options.installType="normal";
    await request(selectMessage(otherRepository.id));
    const scope={accountId:user.id,repositoryId:otherRepository.id};
    const stats={type:"github.submissionStatistics",...scope};
    assert.equal((await request(stats)).collecting,false);
    assert.deepEqual(await request({...stats,type:"github.setSubmissionStatistics",enabled:true}),{statisticsEnabled:true});
    await request(pauseMessage(true,otherRepository.id));
    const before=calls.length;
    const first=await capture(resultUrl,{timeText:"2026-12-17 16:42",dateTime:"2026-12-17T16:42:15+03:00"});
    assert.equal(first.preview.sync.destination.repository.name,otherRepository.name);
    assert.deepEqual(first.preview.sync.source.submissionIds,["123456"]);
    assert.equal((await request(stats)).waiting,1);
    assert.deepEqual(queuedEntries(local),[]);
    assert.equal(calls.length,before);
    assert.equal(await request(first.message),undefined);
    assert.equal(await request(first.message,{...first.sender,frameId:1}),undefined);
    await request(selectMessage(repository.id));
    assertFailed(await request(first.message,first.sender),/destination changed/i);
    assert.deepEqual(queuedEntries(local),[]);
    await request(selectMessage(otherRepository.id));
    assert.equal((await request(first.message,first.sender)).status,"queued");
    const [entry]=queuedEntries(local);
    assert.equal(entry.submission.isSample,false);
    assert.equal(entry.submission.submittedAt,"2026-12-17T13:42:15.000Z");
    assert.equal(entry.submission.code,acceptedCode);
    assert.deepEqual(writeCalls(calls),[]);

    routes["GET /user"]=()=>{throw new Error("Offline.");};
    assert.equal((await request(manualMessage(otherRepository.id))).status,"queued");
    assert.equal(queuedEntries(local)[0].state,"retry");
    assert.equal(alarms.has(alarmName),false);
    routes["GET /user"]=authRoutes()["GET /user"];
    await restart();
    assert.equal((await request("github.queueStatus")).automaticPaused,true);
    await request(pauseMessage(false,otherRepository.id));
    await waitFor(()=>alarms.has(alarmName),"Resume did not restore the real submission retry.");
    await fireAlarm();
    await waitFor(()=>!queuedEntries(local).length,"The verified submission was not synchronized.");
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef].map((path)=>path.replace(repoPath,otherPath)));

    await request(pauseMessage(true,otherRepository.id));
    await capture("https://leetcode.com/problems/two-sum/description/",{hiddenResult:true});
    assert.deepEqual(queuedEntries(local),[]);
    const secondUrl=resultUrl.replace("123456","123457");
    const timeText="Dec 18, 2026 14:43";
    const second=await capture(secondUrl,{timeText});
    assert.equal(second.preview.sync,undefined);
    assert.match(second.preview.syncMessage,/queued for .*Ordinary-Repository/);
    assert.equal(second.preview.submission.submittedAt,timeText);
    assert.equal(second.preview.submission.timeZoneInferred,true);
    await capture(secondUrl,{timeText});
    assert.deepEqual(queuedEntries(local).map(({submission})=>submission.submissionId),["123457"]);
    assert.equal(queuedEntries(local)[0].submission.submittedAt,new Date("2026-12-18T14:43:00").toISOString());
    assert.equal((await request(stats)).waiting,2);
    options.installType="development";
    await request(selectMessage(repository.id));
    assert.equal((await request(statisticsMessage())).collecting,false);
    assert.equal((await request(statisticsMessage())).waiting,0);
    assert.deepEqual(local.statisticsPending.observations.map(({scope})=>scope),["42/submission","42/submission"]);
});

test("requires fresh, unambiguous capture data before admitting a staged result",async(context)=>{
    const calls=mockGitHub(context);
    const {request,capture,local,sessionData}=await mockWorker(context);
    const descriptionUrl="https://leetcode.com/problems/two-sum/description/";
    for(const options of [{timeText:"2026-02-30 13:42 UTC"},{timeText:"2026-12-17 24:01Z"},{dateTime:"2026-12-17T13:43:00Z"},
        {extraTime:"2026-12-17 14:42 UTC"},{extraTitle:"2. Another Problem"},{folded:true}]){
        const {preview}=await capture(resultUrl,options);
        assert.equal(preview.sync,undefined);
    }
    const timeText="Dec 18, 2026 14:43";
    const staged=await capture(resultUrl.replace("123456","123458"),{hiddenDescription:true,timeText},43);
    assert.equal(staged.preview.sync,undefined);
    assert.match(staged.preview.message,/Open Description/);
    const [legacy]=sessionData.captureLeetCodeSessions[43].problems["two-sum"].snapshots;
    delete legacy.timestamp;
    delete legacy.timeZoneInferred;
    const ready=await capture(descriptionUrl,{hiddenResult:true},43);
    assert.deepEqual(ready.preview.sync.source.submissionIds,["123458"]);
    assert.equal(ready.preview.submission.submittedAt,timeText);
    assert.equal(ready.preview.submission.timeZoneInferred,true);
    assert.equal(ready.preview.submission.timestamp,new Date("2026-12-18T14:43:00").toISOString());
    const conflict=await capture(resultUrl.replace("123456","123458"),{sourceCode:"Conflicting code"},43);
    assert.match(conflict.preview.message,/different result data/);
    assertFailed(await request(ready.message,ready.sender),/captured results changed/i);
    assert.deepEqual(queuedEntries(local),[]);
    assert.equal(local.statisticsPending,undefined);
    assert.deepEqual(calls,[]);
});

function liveSession({events,request,sessionData,popupSender}){
    const description="https://leetcode.com/problems/two-sum/description/";
    const origin="https://leetcode.com";
    const toggle=(id,url=description)=>events.command("capture-submission",{id,url});
    const saved=(id)=>sessionData.captureLeetCodeSessions?.[id];
    const send=(id,url,options,{action="observe",documentId=saved(id)?.activity?.documentId,frameId=0,
        sessionId=saved(id)?.activity?.id}={})=>{
        const location=new URL(url);
        const args=[location.pathname,"two-sum",undefined,{observe:true}];
        const readout=runInNewContext(`(${readSubmissionPage})(...args)`,{document:submissionDetail(options),location,args});
        return request({type:"capture.liveSession",action,sessionId,readout},
            {id:popupSender.id,origin,url,frameId,documentId,tab:{id},documentLifecycle:"active"});
    };
    const setting=(enabled)=>request({type:"capture.setSessionsEnabled",enabled});
    return {description,toggle,saved,send,setting};
}

test("an approved popup selection queues the first session result without opening a review",async(context)=>{
    const authorizationCalls=[];
    mockGitHub(context,authRoutes(),authorizationCalls);
    const worker=await mockWorker(context);
    const {request,local,windows}=worker;
    const {description,toggle,send,setting}=liveSession(worker);
    await request({...selectMessage(repository.id),syncDestination:`${user.login}/${repository.name} (private)`});
    await request(pauseMessage(true));
    await setting(true);
    await toggle(42);
    await send(42,description,{hiddenResult:true});
    const result=await send(42,description,{panelId:"123456",hiddenDescription:true});
    assert.equal(result.badge.count,1);
    assert.ok(!result.badge.review);
    assert.equal(queuedEntries(local).length,1);
    assert.deepEqual(windows,[]);
    assert.deepEqual(authorizationCalls,[]);
});

test("opt-in sessions share the verification and confirmation flow across views and reloads",async(context)=>{
    const calls=mockGitHub(context);
    const {request,local,sessionData,windows,events,popupSender,documents,restart}=await mockWorker(context);
    const {description,toggle,saved,send,setting}=liveSession({events,request,sessionData,popupSender});
    assert.deepEqual(await request("capture.sessionsEnabled"),{enabled:false});
    assert.equal(await send(42,description,{}),undefined);
    assert.deepEqual(await setting(true),{enabled:true});
    await request(pauseMessage(true));
    await request({type:"github.setSubmissionStatistics",accountId:user.id,repositoryId:repository.id,enabled:true});
    await toggle(42);
    await toggle(43);
    const sessionId=saved(42).activity.id;
    assert.notEqual(sessionId,saved(43).activity.id);
    const empty=await send(42,description,{hiddenResult:true});
    assert.equal(empty.badge.active,true);
    assert.equal(empty.badge.count,0);
    assert.equal(await send(42,description,{},{frameId:1}),undefined);
    const accepted={panelId:"123456",hiddenDescription:true};
    const first=await send(42,description,accepted);
    assert.equal(first.badge.count,1);
    assert.equal(first.badge.review,true);
    assert.equal(saved(43).problems["two-sum"],undefined);
    assert.deepEqual(windows,[]);
    assert.deepEqual(queuedEntries(local),[]);
    assert.equal(local.statisticsPending.observations.length,1);

    await send(42,description,accepted,{action:"details"});
    const previewUrl=windows.at(-1);
    const key=new URL(previewUrl).hash.slice(1);
    assert.equal(sessionData[key].sync.destination.repository.name,repository.name);
    assert.equal((await request({type:"github.confirmCaptureSync",key},{...popupSender,url:previewUrl})).status,"queued");
    assert.equal(saved(42).problems["two-sum"].syncById["123456"].queued,true);
    assert.equal(saved(42).problems["two-sum"].snapshots.length,1);
    await restart();
    documents.set(42,"reloaded-document");
    events.tabUpdated(42,{status:"complete"},{id:42,url:description});
    await waitFor(()=>saved(42).activity.documentId==="reloaded-document","The session did not reattach after reload.");
    assert.equal(saved(42).activity.id,sessionId);
    assert.deepEqual(await send(42,description,accepted,{documentId:"document-42"}),{active:false});
    assert.equal((await send(42,description,accepted)).badge.count,1);
    const failed={panelId:"123457",hiddenDescription:true,status:"Wrong Answer",languageLabel:"Python3"};
    assert.equal((await send(42,description,failed)).badge.count,2);
    assert.deepEqual(queuedEntries(local).map(({submission})=>[submission.submissionId,submission.status]),
        [["123456","Accepted"],["123457","Wrong Answer"]]);
    assert.equal(local.statisticsPending.observations.length,2);
    assert.equal(windows.length,1);

    await toggle(42);
    assert.equal(saved(42).activity,undefined);
    assert.deepEqual(await send(42,description,failed,{sessionId,documentId:"reloaded-document"}),{active:false});
    assert.ok(saved(43).activity);
    events.tabUpdated(43,{url:"https://leetcode.com/problems/sqrtx/"},{id:43});
    await waitFor(()=>!saved(43)?.activity,"Changing the problem did not stop its session.");
    await toggle(43);
    events.tabRemoved(43);
    await waitFor(()=>!saved(43),"Closing the tab did not clear its session.");
    await toggle(44);
    assert.deepEqual(await setting(false),{enabled:false});
    assert.equal(saved(44),undefined);
    assert.deepEqual(calls,[]);
});

test("restarting on Description keeps history out of another approved repository",async(context)=>{
    const calls=mockGitHub(context,authRoutes());
    const worker=await mockWorker(context);
    const {request,capture,local,restart}=worker;
    const {description,toggle,send,setting}=liveSession(worker);
    await request(pauseMessage(true));
    const first=await capture();
    assert.equal((await request(first.message,first.sender)).status,"queued");
    await request(selectMessage(otherRepository.id));
    await request(pauseMessage(true,otherRepository.id));
    const other=await capture(resultUrl.replace("123456","123457"),{},43);
    assert.equal((await request(other.message,other.sender)).status,"queued");
    const original=structuredClone(queuedEntries(local));
    await request(selectMessage(repository.id));
    await setting(true);
    await toggle(42);
    await toggle(42);
    await request(selectMessage(otherRepository.id));
    await restart();
    await toggle(42);
    const history=await send(42,description,{hiddenResult:true});
    assert.equal(history.badge.count,1);
    assert.equal(history.badge.review,false);
    await send(42,description,{panelId:"123456"},{action:"details"});
    assert.deepEqual(queuedEntries(local),original);
    await send(42,description,{panelId:"123458"});
    assert.deepEqual(queuedEntries(local).map(({repository,submission})=>[repository.id,submission.submissionId]),
        [[101,"123456"],[102,"123457"],[102,"123458"]]);
    await setting(false);
    assert.equal((await capture()).preview.count,2);
    assert.equal((await capture(resultUrl,{},44)).preview.sync,undefined);
    assert.equal(queuedEntries(local).length,3);
    worker.events.tabRemoved(42);
    worker.events.tabRemoved(44);
    await waitFor(()=>!worker.sessionData.captureLeetCodeSessions[42] && !worker.sessionData.captureLeetCodeSessions[44],
        "The original capture tabs did not close.");
    assert.match((await capture(resultUrl,{},45)).preview.syncMessage,/already queued/i);
    assert.deepEqual(queuedEntries(local).slice(0,2),original);
    assert.equal(queuedEntries(local).length,3);
    assert.deepEqual(writeCalls(calls),[]);
});

test("pending results keep their first destination through missing details, restarts and confirmation",async(context)=>{
    mockGitHub(context,authRoutes());
    const worker=await mockWorker(context);
    const {request,local,sessionData,windows,popupSender,capture,restart}=worker;
    const {description,toggle,send,setting}=liveSession(worker);
    await request(pauseMessage(true));
    await setting(true);
    await toggle(42);
    const staged=await send(42,description,{panelId:"123456",hiddenDescription:true});
    assert.equal(staged.badge.pendingDetails,true);
    await toggle(42);
    await request(selectMessage(otherRepository.id));
    await request(pauseMessage(true,otherRepository.id));
    await toggle(42);
    const completed=await send(42,description,{hiddenResult:true});
    assert.equal(completed.badge.pendingDetails,false);
    assert.equal(completed.badge.review,false);
    await send(42,description,{panelId:"123457"},{action:"details"});
    const url=windows.at(-1);
    const key=new URL(url).hash.slice(1);
    assert.deepEqual(sessionData[key].sync.source.submissionIds,["123457"]);
    await request(selectMessage(repository.id));
    assertFailed(await request({type:"github.confirmCaptureSync",key},{...popupSender,url}),/destination changed/i);
    assert.deepEqual(queuedEntries(local),[]);
    await setting(false);
    await restart();
    const ready=await capture(description,{hiddenResult:true});
    assert.deepEqual(ready.preview.sync.source.submissionIds,["123456"]);
    assert.equal((await request(ready.message,ready.sender)).status,"queued");
    await request(selectMessage(otherRepository.id));
    const pending=await capture(description,{hiddenResult:true});
    assert.deepEqual(pending.preview.sync.source.submissionIds,["123457"]);
    assert.equal((await request(pending.message,pending.sender)).status,"queued");
    assert.deepEqual(queuedEntries(local).map(({repository,submission})=>[repository.id,submission.submissionId]),
        [[101,"123456"],[102,"123457"]]);
});

test("another account with the same approved repository cannot inherit captures or statistics",async(context)=>{
    mockGitHub(context);
    const {request,local,sessionData,capture}=await mockWorker(context);
    await request(pauseMessage(true));
    local["statisticsEnabled:42/submission"]=true;
    const first=await capture();
    const nextUser={id:99,login:"another-user"};
    sessionData.githubSession={...session(),user:nextUser};
    local["githubRepository:99"]={...selection(repository),accountId:99};
    local["githubCaptureSyncApproval:99:101"]={accountId:99,repository:selection(repository)};
    local["githubAutomaticSyncPaused:99:101"]=true;
    local["statisticsEnabled:99/submission"]=true;
    assertFailed(await request(first.message,first.sender),/destination changed/i);
    assert.equal((await capture()).preview.sync,undefined);
    assert.deepEqual(queuedEntries(local),[]);
    await capture(resultUrl.replace("123456","123457"));
    sessionData.githubSession=session();
    assert.equal((await request(first.message,first.sender)).status,"queued");
    assert.deepEqual(queuedEntries(local).map(({accountId,submission})=>[accountId,submission.submissionId]),
        [[99,"123457"],[42,"123456"]]);
    assert.deepEqual(local.statisticsPending.observations.map(({scope,submission})=>[scope,submission.submissionId]),
        [["42/submission","123456"],["99/submission","123457"]]);
});

test("local history without an original destination stays local after approval",async(context)=>{
    mockGitHub(context);
    const {capture,local,request,sessionData}=await mockWorker(context);
    await request(pauseMessage(true));
    delete sessionData.githubSession;
    await capture();
    sessionData.githubSession=session();
    delete local[selectionKey];
    local["statisticsEnabled:42/submission"]=true;
    await capture(resultUrl.replace("123456","123457"));
    assert.equal(local.statisticsPending.observations[0].submission.submissionId,"123457");
    local[selectionKey]=selection(repository);
    const legacy=await capture(resultUrl.replace("123456","123458"));
    delete sessionData.captureLeetCodeSessions[42].problems["two-sum"].syncById["123458"];
    assertFailed(await request(legacy.message,legacy.sender),/captured results changed/i);
    const fresh=await capture(resultUrl.replace("123456","123459"));
    assert.equal((await request(fresh.message,fresh.sender)).status,"queued");
    const history=await capture("https://leetcode.com/problems/two-sum/description/",{hiddenResult:true});
    assert.equal(history.preview.count,4);
    assert.equal(history.preview.sync,undefined);
    await capture();
    assert.deepEqual(queuedEntries(local).map(({submission})=>submission.submissionId),["123459"]);
});

test("rechecks the destination after approval and before saving an automatic batch",async(context)=>{
    mockGitHub(context);
    const {request,local,sessionData,capture,options}=await mockWorker(context);
    await request(pauseMessage(true));
    const first=await capture();
    options.beforeSet=(items)=>{
        if(items["githubCaptureSyncApproval:42:101"]){
            local[selectionKey]=selection(otherRepository);
        }
    };
    assertFailed(await request(first.message,first.sender),/destination changed/i);
    assert.deepEqual(queuedEntries(local),[]);
    local[selectionKey]=selection(repository);
    const get=chrome.storage.local.get;
    chrome.storage.local.get=async(key)=>{
        const value=await get(key);
        if(key==="githubCaptureSyncApproval:42:101"){
            sessionData.githubSession={...session(),user:{id:99,login:"another-user"}};
        }
        return value;
    };
    assert.match((await capture()).preview.syncMessage,/destination changed/i);
    assert.deepEqual(queuedEntries(local),[]);
    sessionData.githubSession=session();
    chrome.storage.local.get=get;
    await capture();
    assert.equal(queuedEntries(local).length,1);
});

test("can enqueue a different sample during synchronization and processes both in FIFO order",async(context)=>{
    const started=Promise.withResolvers();
    const resume=Promise.withResolvers();
    const finalCommit="f".repeat(40);
    const {routes,remote}=advancingGitRoutes();
    routes[getTree]=async()=>{
        started.resolve();
        await resume.promise;
        return emptyTree();
    };
    const calls=mockGitHub(context,routes);
    const {request,local}=await mockWorker(context);
    const first=request(syncMessage());
    await Promise.race([started.promise,first.then((result)=>assert.fail(result.message))]);
    try{
        const second=await request(syncMessage(repository.id,"add-two-numbers"));
        assert.equal(second.status,"queued",second.message);
        assert.deepEqual(queuedEntries(local).map(({submission,state})=>[submission.problemId,state]),[[9,"processing"],[2,"queued"]]);
        assert.deepEqual(writeCalls(calls),[]);
        resume.resolve();
        assert.equal((await first).status,"synced");
        await waitFor(()=>queuedEntries(local).length===0,"The queued second sample was not processed.");
        assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef,postTree,postCommit,patchRef]);
        assert.deepEqual(remote.posts.map(({base_tree:base,tree})=>[base,tree[0].path.split("/").slice(0,2).join("/")]),[
            [oldTree,"Easy/0009-palindrome-number"],[newTree,"Medium/0002-add-two-numbers"]
        ]);
        assert.equal(remote.head,finalCommit);
    }finally{
        resume.resolve();
    }
});

test("restores an interrupted queue after reload and waits for authentication and original selection",async(context)=>{
    const routes={...authRoutes(),...gitRoutes(),"GET /user":()=>{throw new Error("Offline.");}};
    const calls=mockGitHub(context,routes);
    const {request,local,sessionData,restart,clock}=await mockWorker(context);
    assert.equal((await request(syncMessage())).status,"queued");
    const [entry]=queuedEntries(local);
    local[queueKey].entries=[{...entry,state:"processing"}];
    delete local[queueKey].entries[0].nextAt;
    delete local[queueKey].entries[0].failure;
    const nextUser={id:88,login:"different-user"};
    sessionData.githubSession={...session(),user:nextUser};
    local[`githubRepository:${nextUser.id}`]={...selection(repository),accountId:nextUser.id};
    routes["GET /user"]=()=>Response.json(nextUser);
    const before=calls.length;
    await restart();
    const otherAccountStatus=await request("github.queueStatus");
    assert.equal(otherAccountStatus.entries.length,0);
    assert.equal(otherAccountStatus.waitingCount,1);
    assert.equal(queuedEntries(local)[0].accountId,user.id);
    assert.equal((await request(retryMessage(entry.id,repository.id,nextUser.id))).status,"failed");

    delete sessionData.githubSession;
    await restart();
    const disconnected=await request("github.queueStatus");
    assert.equal(disconnected.entries.length,0);
    assert.match(disconnected.waitingMessage,/authentication/i);
    assert.equal(queuedEntries(local)[0].id,entry.id);
    assert.equal(calls.length,before);

    sessionData.githubSession=session();
    local[selectionKey]=selection(otherRepository);
    routes["GET /user"]=()=>Response.json(user);
    await restart();
    const otherRepositoryStatus=await request("github.queueStatus");
    assert.equal(otherRepositoryStatus.entries.length,0);
    assert.equal(queuedEntries(local)[0].repository.id,repository.id);
    assert.deepEqual(writeCalls(calls),[]);

    clock.now+=360000;
    const restored=await request({type:"github.selectRepository",accountId:user.id,repositoryId:repository.id});
    assert.equal(restored.selected?.id,repository.id);
    await waitFor(()=>queuedEntries(local).length===0,"The original selection did not resume the stored submission.");
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
});

test("keeps an offline submission queued for its original repository when another is selected before the deadline",async(context)=>{
    let online=true;
    const routes=Object.fromEntries(Object.entries({...authRoutes(),...gitRoutes()}).map(([path,respond])=>[path,(remoteRequest)=>{
        if(!online){
            throw new Error("Offline.");
        }
        return respond(remoteRequest);
    }]));
    const calls=mockGitHub(context,routes);
    const {request,local,clock,alarms,events}=await mockWorker(context);
    const select=(repositoryId)=>request({type:"github.selectRepository",accountId:user.id,repositoryId});
    assert.equal((await select(repository.id)).selected?.id,repository.id);

    online=false;
    assert.equal((await request(syncMessage())).status,"queued");
    const [entry]=queuedEntries(local);
    assert.equal(entry.state,"retry");
    assert.deepEqual(entry.repository,{id:repository.id,owner:repository.owner.login,name:repository.name,visibility:"private"});
    const retryAlarm=alarms.get(alarmName);
    assert.equal(retryAlarm?.scheduledTime,entry.nextAt);

    clock.now+=1000;
    assert.equal((await select(otherRepository.id)).selected?.id,otherRepository.id);
    assert.ok(clock.now<entry.nextAt);
    online=true;
    clock.now=entry.nextAt;
    //a stale alarm may already be on its way when the selection changes
    await events.alarm(retryAlarm);
    await flushEvents();
    const status=await request("github.queueStatus");
    assert.equal(status.repositoryId,otherRepository.id);
    assert.deepEqual(status.entries,[]);
    assert.equal(status.waitingCount,1);
    assert.deepEqual(queuedEntries(local),[entry]);
    assert.deepEqual(writeCalls(calls),[]);

    assert.equal((await select(repository.id)).selected?.id,repository.id);
    await waitFor(()=>queuedEntries(local).length===0 && !local[pendingKey],"The original repository did not finish the saved submission.");
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    assert.equal((await request("github.queueStatus")).lastResult?.commitSha,newCommit);
});

test("defaults to automatic sync and preserves pause settings across repository and account changes",async(context)=>{
    const routes=authRoutes();
    const calls=mockGitHub(context,routes);
    const {request,restart,popupSender,local,sessionData}=await mockWorker(context);
    const initial=await request("github.queueStatus");
    assert.equal(initial.automaticPaused,false);
    assert.equal(initial.canControl,true);
    assert.equal(initial.running,false);
    assert.equal(await request(pauseMessage("true")),undefined);
    assert.equal(await request(pauseMessage(true),{...popupSender,frameId:1}),undefined);
    assert.equal(await request(manualMessage(),{...popupSender,origin:"https://example.com"}),undefined);
    assertFailed(await request(manualMessage(repository.id,88)),/account|select|repository/i);

    assert.deepEqual(await request(pauseMessage(true)),{automaticPaused:true});
    await restart();
    assert.equal((await request("github.queueStatus")).automaticPaused,true);
    assert.equal((await request(selectMessage(otherRepository.id))).selected?.id,otherRepository.id);
    const other=await request("github.queueStatus");
    assert.equal(other.automaticPaused,false);
    assert.equal(other.canControl,true);
    assert.match((await request(pauseMessage(false))).message,/account|select|repository/i);
    assert.deepEqual(await request(pauseMessage(true,otherRepository.id)),{automaticPaused:true});
    assert.equal((await request(manualMessage(otherRepository.id))).status,"unchanged");

    const nextUser={id:88,login:"another-user"};
    sessionData.githubSession={...session(),user:nextUser};
    local[`githubRepository:${nextUser.id}`]={...selection(repository),accountId:nextUser.id};
    routes["GET /user"]=()=>Response.json(nextUser);
    await restart();
    assert.equal((await request("github.queueStatus")).automaticPaused,false);
    assert.deepEqual(await request(pauseMessage(true,repository.id,nextUser.id)),{automaticPaused:true});
    sessionData.githubSession=session();
    routes["GET /user"]=()=>Response.json(user);
    await restart();
    assert.equal((await request(selectMessage(repository.id))).selected?.id,repository.id);
    assert.equal((await request("github.queueStatus")).automaticPaused,true);
    assert.deepEqual(await request(pauseMessage(false)),{automaticPaused:false});
    await request(selectMessage(otherRepository.id));
    assert.equal((await request("github.queueStatus")).automaticPaused,true);
    sessionData.githubSession={...session(),user:nextUser};
    routes["GET /user"]=()=>Response.json(nextUser);
    await restart();
    assert.equal((await request("github.queueStatus")).automaticPaused,true);
    assert.deepEqual(writeCalls(calls),[]);
});

test("lets an active reference update finish after pause and resumes the next submission on request",async(context)=>{
    const reachedPatch=Promise.withResolvers();
    const continuePatch=Promise.withResolvers();
    const {routes,remote}=advancingGitRoutes();
    const patch=routes[patchRef];
    routes[patchRef]=async(request)=>{
        reachedPatch.resolve();
        await continuePatch.promise;
        return patch(request);
    };
    const calls=mockGitHub(context,routes);
    const {request,local,alarms}=await mockWorker(context);
    const first=request(syncMessage());
    await Promise.race([reachedPatch.promise,first.then((result)=>assert.fail(result.message))]);
    try{
        assert.equal((await request(syncMessage(repository.id,"add-two-numbers"))).status,"queued");
        let pause;
        void request(pauseMessage(true)).then((result)=>{pause=result;});
        await waitFor(()=>pause,"Pausing waited for the active GitHub reference update.");
        assert.deepEqual(pause,{automaticPaused:true});
        const status=await request("github.queueStatus");
        assert.equal(status.running,true);
        assert.deepEqual(status.entries.map(({state})=>state),["processing","queued"]);
        assert.deepEqual(remote.published,[]);
        continuePatch.resolve();
        assert.equal((await first).status,"synced");
        assert.deepEqual(remote.published,[newCommit]);
        assert.deepEqual(queuedEntries(local).map(({submission,state})=>[submission.problemId,state]),[[2,"queued"]]);
        assert.equal(alarms.has(alarmName),false);

        assert.deepEqual(await request(pauseMessage(false)),{automaticPaused:false});
        await waitFor(()=>queuedEntries(local).length===0 && !local[pendingKey],"Resume did not finish the pending submission.");
        assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef,postTree,postCommit,patchRef]);
    }finally{
        continuePatch.resolve();
    }
});

test("recovers a paused queue and manually syncs only its original eligible FIFO snapshot",async(context)=>{
    const {routes,remote}=advancingGitRoutes();
    const started=Promise.withResolvers();
    const finish=Promise.withResolvers();
    routes[getTree]=async()=>{
        started.resolve();
        await finish.promise;
        return emptyTree();
    };
    const calls=mockGitHub(context,routes);
    const {request,restart,local,sessionData,alarms}=await mockWorker(context);
    assert.deepEqual(await request(pauseMessage(true)),{automaticPaused:true});
    assert.equal((await request(syncMessage())).status,"queued");
    assert.equal((await request(syncMessage(repository.id,"add-two-numbers"))).status,"queued");
    assert.equal((await request(syncMessage())).status,"queued");
    const saved=structuredClone(queuedEntries(local));
    assert.deepEqual(saved.map(({submission,state})=>[submission.problemId,state]),[[9,"queued"],[2,"queued"]]);
    assert.deepEqual(calls,[]);
    assert.equal(alarms.has(alarmName),false);

    delete sessionData.githubSession;
    await restart();
    assert.equal((await request("github.queueStatus")).canControl,false);
    assertFailed(await request(manualMessage()),/account|connect|select/i);
    assert.deepEqual(queuedEntries(local),saved);
    const otherUser={id:88,login:"another-user"};
    sessionData.githubSession={...session(),user:otherUser};
    local[`githubRepository:${otherUser.id}`]={...selection(repository),accountId:otherUser.id};
    assert.equal((await request(manualMessage(repository.id,otherUser.id))).status,"unchanged");
    assert.deepEqual(queuedEntries(local),saved);
    assert.deepEqual(calls,[]);
    sessionData.githubSession=session();
    assert.equal((await request("github.connect")).state,"connected");
    assert.equal((await request("github.queueStatus")).automaticPaused,true);
    assert.deepEqual(writeCalls(calls),[]);

    const synchronization=request(manualMessage());
    await Promise.race([started.promise,synchronization.then((result)=>assert.fail(result.message))]);
    try{
        const repeated=await Promise.all([request(manualMessage()),request(manualMessage())]);
        for(const result of repeated){
            assert.equal(result.status,"queued",result.message);
            assert.match(result.message,/already|progress|running/i);
        }
        assert.equal((await request(syncMessage(repository.id,"regular-expression-matching"))).status,"queued");
        assert.deepEqual(queuedEntries(local).map(({submission,state})=>[submission.problemId,state]),[[9,"processing"],[2,"queued"],[10,"queued"]]);
        finish.resolve();
        assert.equal((await synchronization).status,"synced");
        assert.deepEqual(queuedEntries(local).map(({submission,state})=>[submission.problemId,state]),[[10,"queued"]]);
        assert.equal((await request("github.queueStatus")).automaticPaused,true);
        assert.deepEqual(remote.posts.map(({tree})=>tree[0].path.split("/")[0]),["Easy","Medium"]);
        assert.deepEqual(remote.published,[newCommit,"f".repeat(40)]);

        assert.equal((await request(manualMessage())).status,"synced");
        assert.deepEqual(queuedEntries(local),[]);
        assert.equal((await request("github.queueStatus")).automaticPaused,true);
        const before=calls.length;
        const empty=await request(manualMessage());
        assert.equal(empty.status,"unchanged",empty.message);
        assert.match(empty.message,/no eligible|nothing/i);
        assert.equal(calls.length,before);
        assert.equal(remote.published.length,3);
    }finally{
        finish.resolve();
    }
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

test("deduplicates a concurrent sample sync and completes against the original selection before changing it",async(context)=>{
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
        const duplicate=await request(syncMessage());
        assert.equal(duplicate.status,"queued",duplicate.message);
        assert.equal(queuedEntries(local).length,1);
        const changing=request({type:"github.selectRepository",accountId:user.id,repositoryId:otherRepository.id});
        assert.equal(local[selectionKey].id,repository.id);
        resume.resolve();
        const result=await first;
        assert.equal(result.status,"synced",result.message);
        assert.equal(result.commitSha,newCommit);
        assert.equal(calls.indexOf(patchRef)+1,12);
        assert.equal(calls.filter((call)=>call===`GET ${repoPath}`).length,2);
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
    assert.equal(queuedEntries(local)[0].state,"blocked");
});

test("stops remaining writes if the authenticated account changes after writing the tree",async(context)=>{
    const {request,sessionData,local}=await mockWorker(context);
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [postTree]:()=>{
            sessionData.githubSession={...session(),user:{id:88,login:"different-user"}};
            return Response.json({sha:newTree},{status:201});
        }
    });
    assertFailed(await request(syncMessage()),/account|session|authentication/i);
    assert.deepEqual(writeCalls(calls),[postTree]);
    assert.equal(sessionData.githubSession.user.id,88);
    assert.equal(queuedEntries(local)[0].accountId,user.id);
    assert.equal(queuedEntries(local)[0].state,"blocked");
});

test("leaves the submission queued when credentials expire before the next GitHub write",async(context)=>{
    const {request,sessionData,local,clock,alarms}=await mockWorker(context);
    const expiresAt=sessionData.githubSession.expiresAt;
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [postTree]:()=>{
            clock.now=expiresAt;
            return Response.json({sha:newTree},{status:201});
        }
    });
    assertFailed(await request(syncMessage()),/waiting for GitHub authentication/i);
    assert.deepEqual(writeCalls(calls),[postTree]);
    assert.equal(sessionData.githubSession,undefined);
    assert.match((await request("github.status")).message,/expired/i);
    assert.equal(queuedEntries(local).length,1);
    assert.equal(queuedEntries(local)[0].accountId,user.id);
    assert.equal(queuedEntries(local)[0].state,"blocked");
    assert.equal(queuedEntries(local)[0].failure,"authentication");
    assert.equal(local[pendingKey],undefined);
    assert.equal(alarms.has(alarmName),false);
});

test("keeps a protected branch rejection for a deliberate retry and clears its pending update",async(context)=>{
    const routes={
        ...authRoutes(),...gitRoutes(),
        [patchRef]:()=>Response.json({message:`GH013 Repository rule violations found. ${token}`},{status:422})
    };
    const calls=mockGitHub(context,routes);
    const {request,local,alarms}=await mockWorker(context);
    assertFailed(await request(syncMessage()),/protected|protects/i);
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    assert.equal(local[pendingKey],undefined);
    assert.equal(queuedEntries(local)[0].state,"blocked");
    assert.equal(queuedEntries(local)[0].failure,"branchProtected");
    assert.equal(alarms.has(alarmName),false);

    const status=await request("github.queueStatus");
    const [blocked]=status.entries;
    assert.equal(blocked.id,queuedEntries(local)[0].id);
    assert.equal(blocked.canRetry,true);
    assert.match(blocked.message,/protect/i);
    assert.doesNotMatch(JSON.stringify(status),/ghu_|accessToken|submissionId|"code"/);
    const count=calls.length;
    await request(retryMessage(blocked.id,repository.id,88));
    assert.equal(calls.length,count);
    assert.deepEqual(await request(pauseMessage(true)),{automaticPaused:true});
    routes[patchRef]=()=>ref(newCommit);
    assert.equal((await request(retryMessage(blocked.id))).status,"synced");
    assert.deepEqual(queuedEntries(local),[]);
    assert.equal((await request("github.queueStatus")).automaticPaused,true);
});

test("manually verifies an uncertain indexed commit while paused without repeating its writes",async(context)=>{
    const {request,local,clock,restart,alarms}=await mockWorker(context);
    let published=false;
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [getRef]:()=>ref(published?newCommit:oldCommit),
        [patchRef]:()=>{
            published=true;
            throw new Error("Response lost after the branch was updated.");
        }
    });
    assert.deepEqual(await request(pauseMessage(true)),{automaticPaused:true});
    assert.deepEqual(await request(indexMessage(true)),{readmeIndexEnabled:true});
    const approval=local[indexKey].approvalId;
    assert.equal((await request(syncMessage())).status,"queued");
    assert.equal((await request(manualMessage())).status,"uncertain");
    const [saved]=queuedEntries(local);
    assert.equal(saved.state,"uncertain");
    assert.equal(local[pendingKey].queueId,saved.id);
    assert.deepEqual(local[pendingKey].indexState,{accountId:user.id,approvalId:approval,verified:true});
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    assert.equal(alarms.has(alarmName),false);

    const before=calls.length;
    assert.equal((await request(manualMessage())).status,"unchanged");
    assert.equal(calls.length,before);
    clock.now=saved.nextAt;
    await restart();
    assert.equal((await request("github.queueStatus")).automaticPaused,true);
    assert.equal(calls.length,before);
    assert.deepEqual(queuedEntries(local),[saved]);

    const verified=await request(manualMessage());
    assert.equal(verified.status,"synced",verified.message);
    assert.deepEqual(queuedEntries(local),[]);
    assert.equal(local[pendingKey],undefined);
    assert.ok(calls.slice(before).includes(getRef));
    assert.deepEqual(writeCalls(calls.slice(before)),[]);
    assert.deepEqual(local[indexKey],{enabled:true,verifiedHead:{branch,sha:newCommit}});
    const status=await request("github.queueStatus");
    assert.equal(status.automaticPaused,true);
    assert.equal(status.lastResult?.verifiedPrevious,true);
    assert.equal(status.lastResult?.commitSha,newCommit);
});

test("keeps the verification deadline when an uncertain update reaches the retry cap",async(context)=>{
    let published=false;
    let available=false;
    const temporary=()=>new Response(null,{status:503,headers:{"Retry-After":"600"}});
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [getRef]:()=>published && !available?temporary():ref(published?newCommit:oldCommit),
        [patchRef]:()=>{
            published=true;
            return temporary();
        }
    });
    const {request,local,clock,alarms}=await mockWorker(context);
    await request(pauseMessage(true));
    assert.equal((await request(syncMessage())).status,"queued");
    for(const attempt of [1,2,3,4]){
        const result=await request(manualMessage());
        assert.equal(result.status,"uncertain",result.message);
        const [entry]=queuedEntries(local);
        assert.equal(entry.attempts,attempt);
        assert.equal(entry.nextAt,clock.now+600000);
        if(attempt<4){
            clock.now=entry.nextAt;
        }
    }
    const [blocked]=queuedEntries(local);
    assert.equal(blocked.state,"blocked");
    assert.equal(local[pendingKey].queueId,blocked.id);
    assert.equal(alarms.has(alarmName),false);
    const before=calls.length;
    assertFailed(await request(retryMessage(blocked.id)),/deadline|wait/i);
    assert.equal((await request(manualMessage())).status,"unchanged");
    assert.equal((await request("github.queueStatus")).entries[0].canRetry,false);
    assert.equal(calls.length,before);
    assert.deepEqual(queuedEntries(local),[blocked]);

    clock.now=blocked.nextAt;
    available=true;
    assert.equal((await request("github.queueStatus")).entries[0].canRetry,true);
    assert.equal((await request(retryMessage(blocked.id))).status,"synced");
    assert.deepEqual(calls.slice(before),["GET /user",installationsPath,repositoriesPath,getRef]);
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    assert.deepEqual(queuedEntries(local),[]);
    assert.equal(local[pendingKey],undefined);
    assert.equal((await request("github.queueStatus")).automaticPaused,true);
});

test("verifies a lost reference-update response after a worker restart without repeating writes",async(context)=>{
    const {request,restart,local,alarms,clock,fireAlarm}=await mockWorker(context);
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
    const [entry]=queuedEntries(local);
    assert.equal(entry.state,"uncertain");
    const journal={branch,previousSha:oldCommit,commitSha:newCommit,queueId:entry.id,accountId:user.id};
    assert.deepEqual(local[pendingKey],journal);
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);

    const recoveryIndex=calls.length;
    assert.ok(entry.nextAt>clock.now);
    clock.now=entry.nextAt;
    await restart();
    await waitFor(()=>calls.slice(recoveryIndex).includes(getRef),"The restarted worker did not verify the pending reference.");
    await waitFor(()=>queuedEntries(local)[0]?.state==="uncertain" && queuedEntries(local)[0]?.attempts===2 &&
        alarms.get(alarmName)?.scheduledTime===queuedEntries(local)[0]?.nextAt,"Unsuccessful verification did not retain the uncertain outcome.");
    assert.deepEqual(local[pendingKey],journal);
    verificationUnavailable=false;
    await fireAlarm();
    await waitFor(()=>queuedEntries(local).length===0 && !local[pendingKey],"A confirmed outcome was not removed from the queue.");
    assert.deepEqual(writeCalls(calls.slice(recoveryIndex)),[]);
    assert.equal(calls.slice(recoveryIndex).filter((call)=>call===getRef).length,2);
});

test("preserves a publication marker through authentication failure and verifies it after silent restoration",async(context)=>{
    const {request,local,sessionData,alarms,fireAlarm,restart}=await mockWorker(context);
    mockSilentAuthorization();
    const authorizationCalls=[];
    let published=false;
    let authorized=true;
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [getRef]:()=>authorized?ref(published?newCommit:oldCommit):new Response(null,{status:401}),
        [patchRef]:()=>{
            published=true;
            throw new Error("Response lost after GitHub updated the branch.");
        }
    },authorizationCalls);
    assert.equal((await request(syncMessage())).status,"uncertain");
    const marker=structuredClone(local[pendingKey]);
    assert.equal(marker.commitSha,newCommit);
    assert.equal(marker.queueId,queuedEntries(local)[0].id);
    authorized=false;
    const firstVerification=calls.length;
    await fireAlarm();
    await waitFor(()=>!alarms.has(alarmName) && queuedEntries(local)[0]?.failure==="authentication",
        "The queue did not stop after GitHub rejected the token.");
    assert.equal(sessionData.githubSession,undefined);
    assert.equal(queuedEntries(local)[0].id,marker.queueId);
    assert.deepEqual(local[pendingKey],marker);
    assert.equal(calls.slice(firstVerification).filter((call)=>call===getRef).length,1);
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);

    authorized=true;
    local[restorationKey]={accountId:user.id,enabled:true};
    await restart();
    assert.deepEqual(authorizationCalls,[]);
    const reconnection=calls.length;
    assert.equal((await request("github.status")).state,"connected");
    await waitFor(()=>!queuedEntries(local).length && !local[pendingKey],"The confirmed publication was not recovered.");
    assert.deepEqual(authorizationCalls,["/github/start","/github/exchange"]);
    assert.ok(calls.slice(reconnection).includes(repositoriesPath));
    assert.equal(calls.slice(reconnection).filter((call)=>call===getRef).length,1);
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
});

test("verifies a pre-queue publication marker without consuming the newly queued submission",async(context)=>{
    const calls=mockGitHub(context,{...authRoutes(),...gitRoutes()});
    const {request,local}=await mockWorker(context);
    local[pendingKey]={branch,previousSha:"e".repeat(40),commitSha:oldCommit};
    const result=await request(syncMessage());
    assert.equal(result.status,"synced",result.message);
    assert.equal(result.commitSha,newCommit);
    assert.equal(result.verifiedPrevious,undefined);
    assert.equal(calls.filter((call)=>call===getRef).length,2);
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    assert.deepEqual(queuedEntries(local),[]);
    assert.equal(local[pendingKey],undefined);
});

test("schedules a separate eligible retry after verifying a lost update did not publish the commit",async(context)=>{
    const {request,local,restart,alarms,clock,fireAlarm}=await mockWorker(context);
    const routes={...authRoutes(),...gitRoutes(),[patchRef]:()=>{
        throw new Error("Connection lost before the branch was updated.");
    }};
    const calls=mockGitHub(context,routes);
    assert.equal((await request(syncMessage())).status,"uncertain");
    assert.ok(local[pendingKey]);

    const recoveryIndex=calls.length;
    clock.now=queuedEntries(local)[0].nextAt;
    await restart();
    await waitFor(()=>queuedEntries(local)[0]?.state==="retry" &&
        alarms.get(alarmName)?.scheduledTime===queuedEntries(local)[0]?.nextAt,"Verification did not schedule a separate retry.");
    assert.deepEqual(calls.slice(recoveryIndex),["GET /user",installationsPath,repositoriesPath,getRef]);
    assert.equal(local[pendingKey],undefined);
    const [scheduled]=queuedEntries(local);
    assert.ok(scheduled.nextAt>clock.now);
    const afterVerify=calls.length;
    await request(retryMessage(scheduled.id));
    assert.equal(calls.length,afterVerify);
    assert.equal(queuedEntries(local)[0].nextAt,scheduled.nextAt);

    routes[patchRef]=()=>ref(newCommit);
    await fireAlarm();
    await waitFor(()=>queuedEntries(local).length===0,"The retry did not finish.");
    assert.equal(writeCalls(calls.slice(afterVerify)).filter((call)=>call===patchRef).length,1);
});

test("verifies an ambiguous indexed commit after restart without reusing or losing approval",async(context)=>{
    const {request,local,restart,clock}=await mockWorker(context);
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
    const recoveryIndex=calls.length;
    clock.now=queuedEntries(local)[0].nextAt;
    await restart();
    await waitFor(()=>queuedEntries(local).length===0 && !local[pendingKey],"Indexed recovery did not finish.");
    assert.ok(calls.slice(recoveryIndex).includes(getRef));
    assert.deepEqual(writeCalls(calls.slice(recoveryIndex)),[]);
    assert.deepEqual(local[indexKey],{enabled:true,verifiedHead:{branch,sha:newCommit}});
    assert.equal(local[pendingKey],undefined);
});

test("verifies publication after local completion fails and does not create a duplicate commit",async(context)=>{
    const {request,local,restart,options,clock}=await mockWorker(context);
    let head=oldCommit;
    const calls=mockGitHub(context,{
        ...authRoutes(),...gitRoutes(),
        [getRef]:()=>ref(head),
        [patchRef]:()=>{
            head=newCommit;
            return ref(head);
        }
    });
    options.beforeSet=(items)=>{
        if(Object.hasOwn(items,queueKey) && items[queueKey].entries.length===0){
            throw new Error(token);
        }
    };
    const result=await request(syncMessage());
    assert.doesNotMatch(JSON.stringify(result),/ghu_|accessToken/);
    assert.equal(head,newCommit);
    assert.equal(queuedEntries(local).length,1);
    assert.equal(local[pendingKey].queueId,queuedEntries(local)[0].id);
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);

    options.beforeSet=undefined;
    const recoveryIndex=calls.length;
    clock.now=queuedEntries(local)[0].nextAt;
    await restart();
    await waitFor(()=>queuedEntries(local).length===0 && !local[pendingKey],"The worker did not complete the confirmed local publication.");
    assert.ok(calls.slice(recoveryIndex).includes(getRef));
    assert.deepEqual(writeCalls(calls.slice(recoveryIndex)),[]);
});

test("starting a live capture can silently restore the opted-in account before the first result",async(context)=>{
    const worker=await mockWorker(context);
    const {local,sessionData,request}=worker;
    const {description,toggle,setting,send,saved}=liveSession(worker);
    mockSilentAuthorization();
    const auth=[];
    mockGitHub(context,authRoutes(),auth);
    await request(pauseMessage(true));
    local[restorationKey]={accountId:user.id,enabled:true};
    delete sessionData.githubSession;
    await setting(true);
    await toggle(42);
    const response=await send(42,description,{panelId:"123456"});
    assert.equal(response.badge.review,true);
    assert.equal(saved(42).problems["two-sum"].syncById["123456"].repository.id,repository.id);
    await toggle(42);
    assert.deepEqual(auth,["/github/start","/github/exchange"]);
    assert.deepEqual(queuedEntries(local),[]);
});

test("a disconnected capture without opt-in stays local and never starts OAuth",async(context)=>{
    const worker=await mockWorker(context);
    const {description,toggle,setting,send}=liveSession(worker);
    const auth=[];
    mockGitHub(context,authRoutes(),auth);
    delete worker.sessionData.githubSession;
    await setting(true);
    await toggle(42);
    const response=await send(42,description,{panelId:"123456"});
    assert.equal(response.badge.count,1);
    assert.match(response.badge.note,/Connect GitHub/);
    assert.deepEqual(auth,[]);
    assert.deepEqual(queuedEntries(worker.local),[]);
});

test("failed restoration keeps captures local and does not retry on later results",async(context)=>{
    const worker=await mockWorker(context);
    const {description,toggle,setting,send}=liveSession(worker);
    const auth=[];
    mockSilentAuthorization();
    mockGitHub(context,{"GET /user":()=>Response.json({id:99,login:"other"})},auth);
    worker.local[restorationKey]={accountId:user.id,enabled:true};
    delete worker.sessionData.githubSession;
    await setting(true);
    await toggle(42);
    const ready=await send(42,description,{hiddenResult:true});
    assert.match(ready.badge.note,/Local capture/);
    await send(42,description,{panelId:"123456"});
    await toggle(42);
    await toggle(42);
    const next=await send(42,description,{panelId:"123457"});
    assert.equal(next.badge.count,2);
    assert.equal(worker.sessionData.githubSession,undefined);
    assert.deepEqual(auth,["/github/start","/github/exchange"]);
    assert.deepEqual(queuedEntries(worker.local),[]);
});

test("manual capture can restore the opted-in GitHub account after extension reload",async(context)=>{
    const worker=await mockWorker(context);
    const auth=[];
    mockSilentAuthorization();
    mockGitHub(context,authRoutes(),auth);
    worker.local[restorationKey]={accountId:user.id,enabled:true};
    delete worker.sessionData.githubSession;
    const {preview}=await worker.capture();
    assert.equal(preview.sync.destination.accountId,user.id);
    assert.deepEqual(auth,["/github/start","/github/exchange"]);
    assert.deepEqual(queuedEntries(worker.local),[]);
});

test("a private capture stays queued after publication until this exact upload is approved",async(context)=>{
    const routes={...authRoutes(),...gitRoutes()};
    const calls=mockGitHub(context,routes);
    const {request,capture,local,restart}=await mockWorker(context);
    await request(pauseMessage(true));
    const first=await capture();
    assert.equal(first.preview.sync.destination.repository.visibility,"private");
    assert.equal((await request(first.message,first.sender)).status,"queued");
    const [saved]=queuedEntries(local);
    assert.equal(saved.repository.visibility,"private");
    const published={...repository,private:false,visibility:"public"};
    routes[repositoriesPath]=()=>Response.json({repositories:[published]});
    routes[`GET ${repoPath}`]=()=>Response.json(published);
    await request(manualMessage());
    assert.equal(queuedEntries(local)[0].failure,"visibilityChanged");
    assert.deepEqual(writeCalls(calls),[]);
    await restart();
    await request("github.refreshRepositories");
    const {entries:[review]}=await request("github.queueStatus");
    assert.equal(review.review,`${user.login}/${repository.name} (public)`);
    assert.equal(review.canRetry,true);
    assertFailed(await request(retryMessage(saved.id)),/review/i);
    assertFailed(await request({...retryMessage(saved.id),review:review.review.replace("public","private")}),/review/i);
    await request(manualMessage());
    assert.deepEqual(writeCalls(calls),[]);
    const next=await capture(resultUrl.replace("123456","123457"));
    assert.equal(next.preview.sync.destination.repository.visibility,"public");
    assert.equal(queuedEntries(local).length,1);
    const result=await request({...retryMessage(saved.id),review:review.review});
    assert.equal(result.status,"synced",result.message);
    assert.deepEqual(writeCalls(calls),[postTree,postCommit,patchRef]);
    assert.deepEqual(queuedEntries(local),[]);
    assert.equal(local["githubCaptureSyncApproval:42:101"].repository.visibility,"private");
});

test("stale previews and a refreshed internal selection never authorize another audience",async(context)=>{
    const routes=authRoutes();
    const calls=mockGitHub(context,routes);
    const {request,capture,local}=await mockWorker(context);
    await request(pauseMessage(true));
    const first=await capture();
    routes[repositoriesPath]=()=>Response.json({repositories:[{...repository,visibility:"internal"}]});
    await request("github.refreshRepositories");
    assertFailed(await request(first.message,first.sender),/destination changed/i);
    assert.deepEqual(queuedEntries(local),[]);
    const next=await capture();
    assert.equal(next.preview.sync.destination.repository.visibility,"internal");
    assert.equal((await request(next.message,next.sender)).status,"queued");
    assert.equal(queuedEntries(local)[0].repository.visibility,"internal");
    assert.deepEqual(writeCalls(calls),[]);
});

test("legacy approvals and pending uploads without visibility require a fresh decision",async(context)=>{
    const routes={...authRoutes(),...gitRoutes()};
    const calls=mockGitHub(context,routes);
    const {request,capture,local}=await mockWorker(context);
    await request(pauseMessage(true));
    const first=await capture();
    await request(first.message,first.sender);
    delete local["githubCaptureSyncApproval:42:101"].repository.visibility;
    delete queuedEntries(local)[0].repository.visibility;
    const fresh=await capture(resultUrl.replace("123456","123457"));
    assert.equal(fresh.preview.sync.destination.repository.visibility,"private");
    await request(manualMessage());
    assert.equal(queuedEntries(local)[0].failure,"visibilityChanged");
    assert.equal(queuedEntries(local)[0].submission.code,acceptedCode);
    assert.deepEqual(writeCalls(calls),[]);
});

for(const phase of ["before upload","before publication"]){
    test(`blocks visibility drift ${phase} even if the installation listing is stale`,async(context)=>{
        const routes={...authRoutes(),...gitRoutes()};
        let checks=0;
        routes[`GET ${repoPath}`]=()=>Response.json(phase==="before publication" && checks++===0?
            repository:{...repository,private:false,visibility:"public"});
        const calls=mockGitHub(context,routes);
        const {request,capture,local}=await mockWorker(context);
        await request(pauseMessage(true));
        const first=await capture();
        await request(first.message,first.sender);
        await request(manualMessage());
        assert.equal(queuedEntries(local)[0].failure,"visibilityChanged");
        assert.equal(local[pendingKey],undefined);
        assert.deepEqual(writeCalls(calls),phase==="before upload"?[]:[postTree,postCommit]);
    });
}

test("the service worker ignores completed readouts on community solution pages",async context=>{
    const calls=mockGitHub(context);
    const worker=await mockWorker(context);
    const {toggle,setting,send,saved}=liveSession(worker);
    await setting(true);
    await toggle(42);
    for(const view of ["solutions/123456/","discuss/123456/","editorial/","solutions/submissions/123456/"]){
        const result=await send(42,"https://leetcode.com/problems/two-sum/"+view,{panelId:"123456"});
        assert.deepEqual(result,{active:true});
    }
    assert.equal(saved(42).problems["two-sum"],undefined);
    assert.deepEqual(queuedEntries(worker.local),[]);
    assert.deepEqual(calls,[]);
});

test("an unknown or inconsistent visibility never uploads code",async context=>{
    const routes={...authRoutes(),...gitRoutes()};
    const calls=mockGitHub(context,routes);
    const {request,capture,local}=await mockWorker(context);
    await request(pauseMessage(true));
    const first=await capture();
    await request(first.message,first.sender);
    routes[`GET ${repoPath}`]=()=>Response.json({...repository,private:undefined});
    await request(manualMessage());
    assert.equal(queuedEntries(local)[0].failure,"visibilityChanged");
    const {entries:[entry]}=await request("github.queueStatus");
    routes[`GET ${repoPath}`]=()=>Response.json({...repository,visibility:"public",private:true});
    await request({...retryMessage(entry.id),review:entry.review});
    assert.equal(queuedEntries(local)[0].failure,"visibilityChanged");
    assert.deepEqual(writeCalls(calls),[]);
});

test("manual and live ownership failures cannot enter local history, statistics or an approved queue",async context=>{
    mockGitHub(context);
    const worker=await mockWorker(context);
    const {local,sessionData,request,capture}=worker;
    const {description,toggle,send,setting,saved}=liveSession(worker);
    await request(pauseMessage(true));
    local["statisticsEnabled:42/submission"]=true;
    local["githubCaptureSyncApproval:42:101"]={accountId:42,repository:selection(repository)};
    const other={authors:["different_user"],sourceCode:"unrelated private solution"};
    const {preview}=await capture(resultUrl,other);
    assert.equal(preview.diagnostics.ownership,"Mismatch");
    assert.equal(preview.submission,undefined);
    assert.equal(preview.sync,undefined);
    await setting(true);
    await toggle(42);
    for(const options of [other,{accounts:[]},{authors:[]}]){
        const result=await send(42,description,{panelId:"123456",...options},{action:"details"});
        assert.equal(result.recorded,false);
        assert.equal(result.badge.review,false);
        assert.ok(result.badge.attention);
    }
    await send(42,description,{hiddenResult:true});
    assert.equal(saved(42).problems["two-sum"].snapshots.length,0);
    assert.equal(local.statisticsPending?.observations?.length??0,0);
    assert.deepEqual(queuedEntries(local),[]);
    assert.doesNotMatch(JSON.stringify([sessionData,local]),/test_viewer|different_user|unrelated private solution/);
});

test("only the original account can complete its pending result after switching views",async context=>{
    mockGitHub(context);
    const worker=await mockWorker(context);
    const {local,sessionData,request}=worker;
    const {description,toggle,send,setting}=liveSession(worker);
    await request(pauseMessage(true));
    local["statisticsEnabled:42/submission"]=true;
    local["githubCaptureSyncApproval:42:101"]={accountId:42,repository:selection(repository)};
    await setting(true);
    await toggle(42);
    const pending=await send(42,description,{panelId:"123456",hiddenDescription:true});
    assert.equal(pending.badge.pendingDetails,true);
    for(const options of [{accounts:[],hiddenResult:true},{accounts:["another_account"],hiddenResult:true},
        {accounts:["another_account"],authors:["another_account"],panelId:"123457"}]){
        const blocked=await send(42,description,options,{action:"details"});
        assert.equal(blocked.recorded,false);
        assert.ok(blocked.badge.attention);
        assert.deepEqual(blocked.badge.attempts,[]);
        assert.equal(local.statisticsPending?.observations?.length??0,0);
        assert.deepEqual(queuedEntries(local),[]);
    }
    await send(42,description,{hiddenResult:true});
    assert.deepEqual(queuedEntries(local).map(entry=>entry.submission.submissionId),["123456"]);
    assert.equal(local.statisticsPending.observations.length,1);
    assert.doesNotMatch(JSON.stringify([sessionData,local]),/test_viewer|another_account/);
});

test("a preview cannot release a legacy capture missing the owner check",async context=>{
    mockGitHub(context);
    const {capture,request,sessionData,local}=await mockWorker(context);
    await request(pauseMessage(true));
    const review=await capture();
    delete sessionData.captureLeetCodeSessions[42].problems["two-sum"].owner;
    assertFailed(await request(review.message,review.sender),/captured results changed/i);
    const {preview}=await capture("https://leetcode.com/problems/two-sum/description/",{hiddenResult:true});
    assert.match(preview.message,/predate ownership/);
    assert.equal(preview.sync,undefined);
    assert.deepEqual(queuedEntries(local),[]);
});

test("an open confirmation cannot queue code after the visible LeetCode account changes",async context=>{
    mockGitHub(context);
    const {capture,request,local}=await mockWorker(context);
    await request(pauseMessage(true));
    const first=await capture();
    await capture(resultUrl,{accounts:["other_account"],authors:["other_account"]});
    assertFailed(await request(first.message,first.sender),/captured results changed/i);
    assert.deepEqual(queuedEntries(local),[]);
});

test("a direct toolbar profile allows one paused capture after expanding the code and adding Description",async context=>{
    const calls=mockGitHub(context);
    const {capture,local,request}=await mockWorker(context);
    await request(pauseMessage(true));
    local["statisticsEnabled:42/submission"]=true;
    local["githubCaptureSyncApproval:42:101"]={accountId:42,repository:selection(repository)};
    const accounts=[{kind:"toolbar",name:"test_viewer"}];
    const detail={accounts,hiddenDescription:true};
    const folded=await capture(resultUrl,{...detail,folded:true});
    assert.equal(folded.preview.diagnostics.ownership,"Matched");
    assert.match(folded.preview.diagnostics.code,/folded/);
    assert.equal(folded.preview.count,0);
    const pending=await capture(resultUrl,detail);
    assert.equal(pending.preview.count,1);
    assert.deepEqual(queuedEntries(local),[]);
    await capture("https://leetcode.com/problems/two-sum/description/",{accounts,hiddenResult:true});
    await capture(resultUrl,detail);
    assert.deepEqual(queuedEntries(local).map(entry=>entry.submission.code),[acceptedCode]);
    assert.equal(local.statisticsPending.observations.length,1);
    assert.deepEqual(writeCalls(calls),[]);
});

test("only the matching User Menu account can complete a paused capture on Description",async context=>{
    const calls=mockGitHub(context);
    const {capture,local,request,sessionData}=await mockWorker(context);
    await request(pauseMessage(true));
    local["statisticsEnabled:42/submission"]=true;
    local["githubCaptureSyncApproval:42:101"]={accountId:42,repository:selection(repository)};
    const userMenus=[{profiles:["test_viewer"]}];
    const pending=await capture(resultUrl,{userMenus,hiddenDescription:true});
    assert.equal(pending.preview.count,1);
    const description="https://leetcode.com/problems/two-sum/description/";
    await capture(description,{userMenus:[{profiles:["other_user"]}],hiddenResult:true});
    assert.deepEqual(queuedEntries(local),[]);
    await capture(description,{userMenus,hiddenResult:true});
    await capture(resultUrl,{userMenus,hiddenDescription:true});
    assert.deepEqual(queuedEntries(local).map(entry=>entry.submission.code),[acceptedCode]);
    assert.equal(local.statisticsPending.observations.length,1);
    assert.doesNotMatch(JSON.stringify([sessionData,local]),/test_viewer|other_user/);
    assert.deepEqual(writeCalls(calls),[]);
});
