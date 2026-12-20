import assert from "node:assert/strict";
import {test} from "node:test";
import {listWritableRepositories} from "../src/github/repositories.js";

const token="ghu_fixture_token";
const installation={id:1,permissions:{contents:"write"},suspended_at:null};
const publicRepository={
    id:101,owner:{login:"example"},name:"alpha",default_branch:"main",private:false,
    archived:false,disabled:false,permissions:{push:true},description:"unused metadata"
};
const privateRepository={...publicRepository,id:102,name:"beta",default_branch:"development",private:true};
const publicMetadata={id:101,owner:"example",name:"alpha",defaultBranch:"main",visibility:"public"};
const privateMetadata={id:102,owner:"example",name:"beta",defaultBranch:"development",visibility:"private"};
const user={id:42,login:"test-user"};
const createdRepository={...privateRepository,id:103,owner:user,name:"Leet2Git",default_branch:"main",visibility:"private"};
const createdMetadata={id:103,owner:"test-user",name:"Leet2Git",defaultBranch:"main",visibility:"private"};

function mockGitHub(context,routes){
    return context.mock.method(globalThis,"fetch",async(request)=>{
        const url=new URL(request.url);
        assert.equal(url.origin,"https://api.github.com");
        assert.equal(request.headers.get("Authorization"),`Bearer ${token}`);
        assert.equal(request.cache,"no-store");
        const path=url.pathname+url.search;
        const reply=routes[request.method==="GET"?path:`${request.method} ${path}`];
        assert.ok(reply,`Unexpected ${request.method} request to ${path}`);
        return reply();
    });
}

function installations(...items){
    return Response.json({installations:items});
}

function repositories(...items){
    return Response.json({repositories:items});
}

test("lists public and private repositories from paginated installations and deduplicates by ID",async(context)=>{
    const fetchMock=mockGitHub(context,{
        "/user/installations?per_page=100":()=>Response.json({installations:[installation]},{headers:{
            Link:'<https://api.github.com/user/installations?per_page=100&page=2>; rel="next", <https://api.github.com/user/installations?per_page=100&page=2>; rel="last"'
        }}),
        "/user/installations?per_page=100&page=2":()=>installations(installation,{...installation,id:2}),
        "/user/installations/1/repositories?per_page=100":()=>Response.json({repositories:[privateRepository]},{headers:{
            Link:'<?per_page=100&page=2>; rel="next"'
        }}),
        "/user/installations/1/repositories?per_page=100&page=2":()=>repositories(privateRepository,publicRepository),
        "/user/installations/2/repositories?per_page=100":()=>repositories(publicRepository)
    });
    assert.deepEqual(await listWritableRepositories(token),[publicMetadata,privateMetadata]);
    assert.equal(fetchMock.mock.callCount(),5);
    assert.ok(fetchMock.mock.calls.every(({arguments:[request]})=>request.redirect==="error"));
});

test("requires installation Contents write access and user push permission",async(context)=>{
    const fetchMock=mockGitHub(context,{
        "/user/installations?per_page=100":()=>installations(
            installation,
            {...installation,id:2,permissions:{contents:"read"}},
            {...installation,id:3,suspended_at:"2026-01-01T00:00:00Z"},
            {...installation,id:4,permissions:{metadata:"read"}}
        ),
        "/user/installations/1/repositories?per_page=100":()=>repositories(
            publicRepository,
            {...publicRepository,id:103,permissions:{push:false,pull:true}},
            {...publicRepository,id:104,permissions:undefined},
            {...publicRepository,id:105,archived:true},
            {...publicRepository,id:106,disabled:true}
        )
    });
    assert.deepEqual(await listWritableRepositories(token),[publicMetadata]);
    assert.equal(fetchMock.mock.callCount(),2);
});

test("returns an empty list for an account without repositories in its installations",async(context)=>{
    mockGitHub(context,{
        "/user/installations?per_page=100":()=>installations(installation),
        "/user/installations/1/repositories?per_page=100":()=>repositories()
    });
    assert.deepEqual(await listWritableRepositories(token),[]);
});

test("discards an installation's partial results if access disappears during pagination",async(context)=>{
    mockGitHub(context,{
        "/user/installations?per_page=100":()=>installations(installation,{...installation,id:2}),
        "/user/installations/1/repositories?per_page=100":()=>Response.json({repositories:[publicRepository]},{headers:{
            Link:'<?per_page=100&page=2>; rel="next"'
        }}),
        "/user/installations/1/repositories?per_page=100&page=2":()=>new Response(null,{status:404}),
        "/user/installations/2/repositories?per_page=100":()=>repositories(privateRepository)
    });
    assert.deepEqual(await listWritableRepositories(token),[privateMetadata]);
});

test("rejects foreign, unrelated, and repeated pagination links",async(context)=>{
    let next;
    const fetchMock=mockGitHub(context,{
        "/user/installations?per_page=100":()=>Response.json({installations:[]},{headers:{Link:`<${next}>; rel="next"`}})
    });
    for(const url of ["https://example.com/user/installations?page=2","https://api.github.com/user?page=2"]){
        next=url;
        await assert.rejects(listWritableRepositories(token),/invalid pagination link/);
    }
    next="https://api.github.com/user/installations?per_page=100";
    await assert.rejects(listWritableRepositories(token),/repeated pagination link/);
    assert.equal(fetchMock.mock.callCount(),3);
});

test("surfaces HTTP errors and network failures without returning a partial repository list",async(context)=>{
    let status=403;
    mockGitHub(context,{
        "/user/installations?per_page=100":()=>installations(installation),
        "/user/installations/1/repositories?per_page=100":()=>{
            if(!status){
                throw new Error("raw network detail");
            }
            return new Response(null,{status});
        }
    });
    await assert.rejects(listWritableRepositories(token),{status:403});
    status=0;
    await assert.rejects(listWritableRepositories(token),{message:"Network error while contacting the GitHub API."});
});

let workerNumber=0;

async function mockWorker(context,{session={accessToken:token,expiresAt:Date.now()+3600000,user},local={}}={}){
    const sessionData={githubSession:session};
    const localAccess=[];
    function storageArea(data,access=[]){
        return {
            async setAccessLevel({accessLevel}){access.push(accessLevel);},
            async get(key){return {[key]:data[key]};},
            async set(items){Object.assign(data,items);},
            async remove(keys){
                for(const key of [keys].flat()){
                    delete data[key];
                }
            }
        };
    }
    const extensionId="abcdefghijklmnopabcdefghijklmnop";
    const origin=`chrome-extension://${extensionId}`;
    const popupSender={id:extensionId,origin,url:`${origin}/src/popup/popup.html`};
    let listener;
    globalThis.chrome={
        storage:{session:storageArea(sessionData),local:storageArea(local,localAccess)},
        runtime:{
            id:extensionId,getURL:(path)=>`${origin}/${path}`,
            onMessage:{addListener:(callback)=>{listener=callback;}},sendMessage:async()=>{}
        }
    };
    context.after(()=>delete globalThis.chrome);
    await import(`../src/background/service-worker.js?repository-test=${++workerNumber}`);

    function request(message,sender=popupSender){
        return new Promise((resolve)=>{
            if(!listener(message,sender,resolve)){
                resolve(undefined);
            }
        });
    }
    return {request,sessionData,local,localAccess,popupSender};
}

function selection(repositoryId,accountId=user.id){
    return {type:"github.selectRepository",repositoryId,accountId};
}

function creation(name=createdRepository.name,visibility="private",accountId=user.id){
    return {type:"github.createRepository",name,visibility,accountId};
}

test("selects and changes a repository locally using verified API metadata",async(context)=>{
    const fetchMock=mockGitHub(context,{
        "/user":()=>Response.json(user),
        "/user/installations?per_page=100":()=>installations(installation),
        "/user/installations/1/repositories?per_page=100":()=>repositories(publicRepository,privateRepository)
    });
    const {request,local,localAccess}=await mockWorker(context);
    const available=await request("github.repositories");
    assert.equal(available.accountId,user.id);
    assert.deepEqual(available.repositories,[publicMetadata,privateMetadata]);
    assert.equal(available.selected,undefined);
    const selected=await request({...selection(publicRepository.id),owner:"untrusted",defaultBranch:"untrusted"});
    assert.deepEqual(selected.selected,publicMetadata);
    assert.deepEqual((await request(selection(privateRepository.id))).selected,privateMetadata);
    assert.deepEqual(local,{"githubRepository:42":{accountId:42,id:102,owner:"example",name:"beta",defaultBranch:"development",visibility:"private"}});
    assert.deepEqual(localAccess,["TRUSTED_CONTEXTS"]);
    assert.equal(fetchMock.mock.callCount(),3);
    assert.doesNotMatch(JSON.stringify(selected),/ghu_|accessToken|permissions/);
});

test("isolates saved selections by account and rejects a delayed selection from another account",async(context)=>{
    const otherUser={id:7,login:"other-user"};
    let activeUser=user;
    mockGitHub(context,{
        "/user":()=>Response.json(activeUser),
        "/user/installations?per_page=100":()=>installations(installation),
        "/user/installations/1/repositories?per_page=100":()=>repositories(publicRepository,privateRepository)
    });
    const {request,sessionData,local}=await mockWorker(context);
    const firstSession=sessionData.githubSession;
    await request(selection(publicRepository.id));
    await request("github.disconnect");

    activeUser=otherUser;
    sessionData.githubSession={...firstSession,user:otherUser};
    assert.equal((await request("github.repositories")).selected,undefined);
    assert.match((await request(selection(publicRepository.id))).message,/account changed/);
    assert.equal(local["githubRepository:7"],undefined);
    await request(selection(privateRepository.id,otherUser.id));
    assert.equal(local["githubRepository:7"].id,privateRepository.id);
    await request("github.disconnect");

    activeUser=user;
    sessionData.githubSession=firstSession;
    assert.deepEqual((await request("github.repositories")).selected,publicMetadata);
});

test("shares concurrent list requests and fetches again on an explicit refresh",async(context)=>{
    const started=Promise.withResolvers();
    const reply=Promise.withResolvers();
    let installationRequests=0;
    const fetchMock=mockGitHub(context,{
        "/user":()=>Response.json(user),
        "/user/installations?per_page=100":()=>{
            if(++installationRequests===1){
                started.resolve();
                return reply.promise;
            }
            return installations(installation);
        },
        "/user/installations/1/repositories?per_page=100":()=>repositories(publicRepository)
    });
    const {request}=await mockWorker(context);
    const first=request("github.repositories");
    await started.promise;
    const second=request("github.repositories");
    const third=request("github.refreshRepositories");
    reply.resolve(installations(installation));
    const results=await Promise.all([first,second,third]);
    assert.deepEqual(results.map(({repositories})=>repositories),[[publicMetadata],[publicMetadata],[publicMetadata]]);
    assert.equal(fetchMock.mock.callCount(),3);
    await request("github.repositories");
    assert.equal(fetchMock.mock.callCount(),3);
    await request("github.refreshRepositories");
    assert.equal(fetchMock.mock.callCount(),5);
});

test("refresh makes a revoked selection unavailable and rejects selecting it again",async(context)=>{
    let available=true;
    mockGitHub(context,{
        "/user":()=>Response.json(user),
        "/user/installations?per_page=100":()=>installations(installation),
        "/user/installations/1/repositories?per_page=100":()=>available?repositories(publicRepository):repositories()
    });
    const {request,local}=await mockWorker(context);
    await request(selection(publicRepository.id));
    available=false;
    const refreshed=await request("github.refreshRepositories");
    assert.deepEqual(refreshed.repositories,[]);
    assert.equal(refreshed.selected,undefined);
    assert.equal(refreshed.selectionUnavailable,true);
    assert.match((await request(selection(publicRepository.id))).message,/no longer available/);
    assert.equal(local["githubRepository:42"].id,publicRepository.id);
});

test("rejects expired or malformed sessions without calling GitHub",async(context)=>{
    const fetchMock=mockGitHub(context,{});
    const {request,sessionData}=await mockWorker(context,{session:{accessToken:token,expiresAt:0,user}});
    assert.match((await request("github.repositories")).connection.message,/expired/);
    assert.equal(sessionData.githubSession,undefined);
    sessionData.githubSession={accessToken:"invalid",expiresAt:Date.now()+3600000,user};
    assert.match((await request("github.refreshRepositories")).connection.message,/invalid/);
    assert.equal(sessionData.githubSession,undefined);
    assert.equal(fetchMock.mock.callCount(),0);
});

test("clears authentication when the repository endpoints report HTTP 401",async(context)=>{
    mockGitHub(context,{
        "/user":()=>Response.json(user),
        "/user/installations?per_page=100":()=>installations(installation),
        "/user/installations/1/repositories?per_page=100":()=>new Response(null,{status:401})
    });
    const {request,sessionData}=await mockWorker(context);
    assert.match((await request("github.repositories")).connection.message,/session is no longer valid/);
    assert.equal(sessionData.githubSession,undefined);
});

test("blocks repository actions from unauthorized senders and validates selection IDs",async(context)=>{
    const fetchMock=mockGitHub(context,{});
    const {request,popupSender,local,localAccess}=await mockWorker(context);
    await new Promise((resolve)=>setImmediate(resolve));
    const startupAccess=localAccess.length;
    assert.equal(await request("github.repositories",{...popupSender,url:"https://example.com"}),undefined);
    assert.equal(await request("github.refreshRepositories",{...popupSender,frameId:2}),undefined);
    assert.equal(await request(selection(publicRepository.id),{...popupSender,id:"another-extension"}),undefined);
    assert.equal(await request(selection("101")),undefined);
    assert.equal(await request(selection(101,0)),undefined);
    assert.deepEqual(local,{});
    assert.deepEqual(localAccess.slice(startupAccess),[]);
    assert.equal(fetchMock.mock.callCount(),0);
});

test("refreshes cached access after creation and selects verified repository metadata",async(context)=>{
    const started=Promise.withResolvers();
    const reply=Promise.withResolvers();
    let listingRequests=0;
    const fetchMock=mockGitHub(context,{
        "/user":()=>Response.json(user),
        "/user/installations?per_page=100":()=>installations(installation),
        "/user/installations/1/repositories?per_page=100":()=>{
            if(++listingRequests===1){
                return repositories(publicRepository);
            }
            started.resolve();
            return reply.promise;
        },
        "POST /user/repos":()=>Response.json(createdRepository,{status:201})
    });
    const {request,local}=await mockWorker(context);
    await request(selection(publicRepository.id));
    const pending=request({...creation(),syncDestination:"test-user/Leet2Git (private)"});
    await started.promise;
    assert.equal(local["githubRepository:42"].id,publicRepository.id);
    reply.resolve(repositories(publicRepository,{...createdRepository,default_branch:"verified-branch"}));
    const result=await pending;
    assert.equal(result.accountId,user.id);
    assert.deepEqual(result.created,createdMetadata);
    assert.deepEqual(result.selected,{...createdMetadata,defaultBranch:"verified-branch"});
    assert.equal(result.captureApproved,true);
    assert.deepEqual(local["githubRepository:42"],{
        accountId:user.id,id:createdRepository.id,owner:user.login,name:createdRepository.name,defaultBranch:"verified-branch",visibility:"private"
    });
    assert.deepEqual((await request("github.repositories")).selected,result.selected);
    assert.equal(listingRequests,2);
    assert.equal(fetchMock.mock.calls.filter(({arguments:[request]})=>request.method==="POST").length,1);
    assert.doesNotMatch(JSON.stringify(result),/ghu_|accessToken|permissions/);
});

test("reports creation separately when the new repository is not writable and preserves selection",async(context)=>{
    let writable=false;
    let creationRequests=0;
    mockGitHub(context,{
        "/user":()=>Response.json(user),
        "/user/installations?per_page=100":()=>installations(installation),
        "/user/installations/1/repositories?per_page=100":()=>repositories(
            publicRepository,{...createdRepository,permissions:{push:writable}}
        ),
        "POST /user/repos":()=>{
            creationRequests++;
            return Response.json(createdRepository,{status:201});
        }
    });
    const {request,local}=await mockWorker(context);
    await request(selection(publicRepository.id));
    const result=await request(creation());
    assert.deepEqual(result.created,createdMetadata);
    assert.match(result.message,/refresh|access/i);
    assert.deepEqual(result.repositories,[publicMetadata]);
    assert.deepEqual(result.selected,publicMetadata);
    assert.equal(local["githubRepository:42"].id,publicRepository.id);
    writable=true;
    assert.deepEqual((await request("github.refreshRepositories")).repositories,[publicMetadata,createdMetadata]);
    assert.equal(creationRequests,1);
});

test("blocks concurrent creation requests while another repository operation is active",async(context)=>{
    const started=Promise.withResolvers();
    const reply=Promise.withResolvers();
    let creationRequests=0;
    let listingRequests=0;
    mockGitHub(context,{
        "/user":()=>Response.json(user),
        "/user/installations?per_page=100":()=>{
            if(++listingRequests===1){
                started.resolve();
                return reply.promise;
            }
            return installations(installation);
        },
        "/user/installations/1/repositories?per_page=100":()=>repositories(createdRepository),
        "POST /user/repos":()=>{
            creationRequests++;
            return Response.json(createdRepository,{status:201});
        }
    });
    const {request}=await mockWorker(context);
    const listing=request("github.repositories");
    await started.promise;
    const first=request(creation());
    const duplicate=request(creation());
    const another=request(creation("another-repository"));
    reply.resolve(installations(installation));
    const [,result,duplicateResult,anotherResult]=await Promise.all([listing,first,duplicate,another]);
    assert.deepEqual(result.selected,createdMetadata);
    assert.match(duplicateResult.message,/already in progress/i);
    assert.match(anotherResult.message,/already in progress/i);
    assert.equal(creationRequests,1);
});

test("offers refresh after an ambiguous creation failure without repeating the POST",async(context)=>{
    let creationRequests=0;
    mockGitHub(context,{
        "/user":()=>Response.json(user),
        "/user/installations?per_page=100":()=>installations(installation),
        "/user/installations/1/repositories?per_page=100":()=>creationRequests?
            repositories(publicRepository,createdRepository):repositories(publicRepository),
        "POST /user/repos":()=>{
            creationRequests++;
            throw new Error("raw network detail");
        }
    });
    const {request,local}=await mockWorker(context);
    await request(selection(publicRepository.id));
    const result=await request(creation());
    assert.equal(result.refreshRequired,true);
    assert.match(result.message,/may already exist/i);
    assert.match(result.message,/refresh/i);
    assert.doesNotMatch(result.message,/raw network detail/);
    assert.equal(creationRequests,1);
    assert.deepEqual((await request("github.refreshRepositories")).selected,publicMetadata);
    assert.equal(creationRequests,1);
    assert.equal(local["githubRepository:42"].id,publicRepository.id);
});

test("reports successful creation when GitHub fails to refresh repository access",async(context)=>{
    let created=false;
    mockGitHub(context,{
        "/user":()=>Response.json(user),
        "/user/installations?per_page=100":()=>created?new Response(null,{status:503}):installations(installation),
        "/user/installations/1/repositories?per_page=100":()=>repositories(publicRepository),
        "POST /user/repos":()=>{
            created=true;
            return Response.json(createdRepository,{status:201});
        }
    });
    const {request,local}=await mockWorker(context);
    await request(selection(publicRepository.id));
    const result=await request(creation());
    assert.deepEqual(result.created,createdMetadata);
    assert.match(result.message,/refresh|access/i);
    assert.notEqual(result.selected?.id,createdRepository.id);
    assert.equal(local["githubRepository:42"].id,publicRepository.id);
});

test("keeps account-specific selections when the account changes during creation",async(context)=>{
    const started=Promise.withResolvers();
    const reply=Promise.withResolvers();
    const otherUser={id:7,login:"other-user"};
    const otherSelection={accountId:7,id:102,owner:"example",name:"beta",defaultBranch:"development"};
    let creationRequests=0;
    let listingRequests=0;
    mockGitHub(context,{
        "/user":()=>Response.json(user),
        "/user/installations?per_page=100":()=>installations(installation),
        "/user/installations/1/repositories?per_page=100":()=>{
            if(++listingRequests===1){
                return repositories(publicRepository,privateRepository);
            }
            started.resolve();
            return reply.promise;
        },
        "POST /user/repos":()=>{
            creationRequests++;
            return Response.json(createdRepository,{status:201});
        }
    });
    const {request,sessionData,local}=await mockWorker(context,{local:{"githubRepository:7":otherSelection}});
    await request(selection(publicRepository.id));
    const pending=request(creation());
    await started.promise;
    sessionData.githubSession={...sessionData.githubSession,accessToken:"ghu_other_token",user:otherUser};
    reply.resolve(repositories(publicRepository,privateRepository,createdRepository));
    const result=await pending;
    assert.deepEqual(result.created,createdMetadata);
    assert.match(result.message,/account changed/i);
    assert.equal(result.repositories,undefined);
    assert.equal(result.selected,undefined);
    assert.equal(local["githubRepository:42"].id,publicRepository.id);
    assert.deepEqual(local["githubRepository:7"],otherSelection);
    assert.match((await request(creation())).message,/account changed/i);
    assert.equal(creationRequests,1);
});

test("stops before posting if the account changes during verification",async(context)=>{
    const started=Promise.withResolvers();
    const reply=Promise.withResolvers();
    const fetchMock=mockGitHub(context,{
        "/user":()=>{
            started.resolve();
            return reply.promise;
        }
    });
    const {request,sessionData,local}=await mockWorker(context);
    const pending=request(creation());
    await started.promise;
    const otherSession={...sessionData.githubSession,accessToken:"ghu_other_token",user:{id:7,login:"other-user"}};
    sessionData.githubSession=otherSession;
    reply.resolve(Response.json(user));
    assert.match((await pending).connection.message,/account changed/i);
    assert.deepEqual(sessionData.githubSession,otherSession);
    assert.deepEqual(local,{});
    assert.equal(fetchMock.mock.callCount(),1);
});

test("treats a creation response owned by another account as uncertain",async(context)=>{
    const fetchMock=mockGitHub(context,{
        "/user":()=>Response.json(user),
        "POST /user/repos":()=>Response.json({...createdRepository,owner:{id:7,login:"other-user"}},{status:201})
    });
    const {request,local}=await mockWorker(context);
    const result=await request(creation());
    assert.equal(result.refreshRequired,true);
    assert.equal(result.created,undefined);
    assert.equal(result.selected,undefined);
    assert.deepEqual(local,{});
    assert.equal(fetchMock.mock.callCount(),2);
});

test("requires authentication before allowing repository creation",async(context)=>{
    const fetchMock=mockGitHub(context,{});
    const {request,sessionData}=await mockWorker(context,{session:{accessToken:token,expiresAt:0,user}});
    assert.match((await request(creation())).connection.message,/expired/i);
    assert.equal(sessionData.githubSession,undefined);
    assert.ok(["error","disconnected"].includes((await request(creation())).connection.state));
    assert.equal(fetchMock.mock.callCount(),0);
});

test("reports missing creation permission and clears a token rejected by the creation endpoint",async(context)=>{
    let status=403;
    mockGitHub(context,{
        "/user":()=>Response.json(user),
        "POST /user/repos":()=>new Response(null,{status})
    });
    const {request,sessionData,local}=await mockWorker(context);
    assert.match((await request(creation())).message,/permission/i);
    assert.equal(sessionData.githubSession.user.id,user.id);
    status=401;
    assert.match((await request(creation())).connection.message,/session.*valid/i);
    assert.equal(sessionData.githubSession,undefined);
    assert.deepEqual(local,{});
});

test("blocks unauthorized creation messages and rejects invalid creation arguments",async(context)=>{
    const fetchMock=mockGitHub(context,{});
    const {request,popupSender,local}=await mockWorker(context);
    assert.equal(await request(creation(),{...popupSender,url:"https://example.com"}),undefined);
    assert.equal(await request(creation(),{...popupSender,frameId:2}),undefined);
    assert.equal(await request(creation(),{...popupSender,id:"another-extension"}),undefined);
    assert.equal(await request("github.createRepository"),undefined);
    assert.equal(await request(creation("valid-name","private",0)),undefined);
    assert.match((await request(creation("bad/name"))).message,/name/i);
    assert.match((await request(creation("valid-name","internal"))).message,/visibility/i);
    assert.deepEqual(local,{});
    assert.equal(fetchMock.mock.callCount(),0);
});
