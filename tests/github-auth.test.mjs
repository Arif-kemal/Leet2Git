import assert from "node:assert/strict";
import {test} from "node:test";
import {authorizeGitHub,readAuthorizationCode} from "../src/github/auth.js";
import {authBackendUrl,createPkceChallenge,isOAuthValue} from "../src/github/oauth.js";

const extensionId="abcdefghijklmnopabcdefghijklmnop";
const extensionOrigin=`chrome-extension://${extensionId}`;
const redirectUri=`https://${extensionId}.chromiumapp.org/github`;
const state="s".repeat(43);
const code="test-authorization-code";
const accessToken="ghu_mock_access";
const user={id:42,login:"test-user"};

function approvedCallback({url,interactive},expectedInteractive=true){
    const authorizationUrl=new URL(url);
    assert.equal(interactive,expectedInteractive);
    assert.equal(authorizationUrl.origin+authorizationUrl.pathname,"https://github.com/login/oauth/authorize");
    assert.equal(authorizationUrl.searchParams.get("client_id"),"test-client-id");
    assert.equal(authorizationUrl.searchParams.get("code_challenge_method"),"S256");
    assert.equal(authorizationUrl.searchParams.get("scope"),"offline_access");
    assert.equal(authorizationUrl.searchParams.get("redirect_uri"),redirectUri);
    assert.deepEqual([...authorizationUrl.searchParams.keys()].sort(),
        ["client_id","code_challenge","code_challenge_method","redirect_uri","scope","state"]);
    return `${redirectUri}?code=${code}&state=${authorizationUrl.searchParams.get("state")}`;
}

function mockChrome(context,launchWebAuthFlow=approvedCallback){
    const chrome={identity:{
        getRedirectURL(path){
            assert.equal(path,"github");
            return redirectUri;
        },
        launchWebAuthFlow
    }};
    globalThis.chrome=chrome;
    context.after(()=>delete globalThis.chrome);
    return chrome;
}

function mockAuthFetch(context,{exchange,userReply}={}){
    return context.mock.method(globalThis,"fetch",async(request,options)=>{
        if(request===`${authBackendUrl}/github/start`){
            assert.equal(options.method,"POST");
            return Response.json({clientId:"test-client-id"});
        }
        if(request===`${authBackendUrl}/github/exchange`){
            assert.equal(options.method,"POST");
            if(exchange){
                return exchange();
            }
            return Response.json({accessToken,expiresAt:Date.now()+3600000,ignored:"unused-token-field"});
        }
        assert.equal(request.url,"https://api.github.com/user");
        assert.equal(request.method,"GET");
        assert.equal(request.cache,"no-store");
        assert.equal(request.headers.get("Authorization"),`Bearer ${accessToken}`);
        return userReply?userReply():Response.json({...user,email:"ignored@example.com"});
    });
}

test("matches the RFC 7636 SHA-256 PKCE example",async()=>{
    const verifier="dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    assert.equal(await createPkceChallenge(verifier),"E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("accepts one authorization code from the exact callback with matching state",()=>{
    const attempt={redirectUri,state,expiresAt:Infinity};
    assert.equal(readAuthorizationCode(`${redirectUri}?code=${code}&state=${state}`,attempt),code);
});

test("rejects missing, mismatched, and duplicate callback state",()=>{
    const attempt={redirectUri,state,expiresAt:Infinity};
    for(const query of [`code=${code}`,`state=mismatch&code=${code}`,`state=${state}&state=${state}&code=${code}`]){
        assert.throws(()=>readAuthorizationCode(`${redirectUri}?${query}`,attempt),/could not be verified/);
    }
});

test("rejects a different callback origin or path and a callback fragment",()=>{
    const attempt={redirectUri,state,expiresAt:Infinity};
    const query=`?state=${state}&code=${code}`;
    for(const callback of [`https://example.com/github${query}`,`${redirectUri}/extra${query}`,`${redirectUri}${query}#fragment`]){
        assert.throws(()=>readAuthorizationCode(callback,attempt),/unexpected redirect/);
    }
});

test("rejects empty, malformed, and duplicate authorization codes",()=>{
    const attempt={redirectUri,state,expiresAt:Infinity};
    for(const query of ["code=","code=bad%0Acode",`code=${code}&code=${code}`]){
        assert.throws(()=>readAuthorizationCode(`${redirectUri}?state=${state}&${query}`,attempt),/invalid authorization code/);
    }
});

test("rejects a callback after the authorization attempt has expired",()=>{
    const attempt={redirectUri,state,expiresAt:0};
    assert.throws(()=>readAuthorizationCode(`${redirectUri}?state=${state}&code=${code}`,attempt),/sign-in expired/);
});

test("handles denied and unsuccessful GitHub callbacks without exposing error details",()=>{
    const attempt={redirectUri,state,expiresAt:Infinity};
    assert.throws(()=>readAuthorizationCode(`${redirectUri}?state=${state}&error=access_denied`,attempt),/canceled/);
    assert.throws(()=>readAuthorizationCode(`${redirectUri}?state=${state}&error=server_error&error_description=raw-detail`,attempt),{
        message:"GitHub declined sign-in. Try connecting again."
    });
});

test("handles a canceled Chrome authorization window without exchanging a code",async(context)=>{
    mockChrome(context,()=>Promise.reject(new Error("raw-browser-error")));
    const fetchMock=mockAuthFetch(context);
    await assert.rejects(authorizeGitHub(),{message:/canceled or interrupted/});
    assert.equal(fetchMock.mock.callCount(),1);
});

test("reports a token exchange failure with a safe recovery message",async(context)=>{
    mockChrome(context);
    const fetchMock=mockAuthFetch(context,{exchange:()=>new Response("untrusted-detail",{status:422})});
    await assert.rejects(authorizeGitHub(),{message:"GitHub rejected the authorization code. Try connecting again."});
    assert.equal(fetchMock.mock.callCount(),2);
});

test("rejects an expired access token before requesting the authenticated user",async(context)=>{
    mockChrome(context);
    const fetchMock=mockAuthFetch(context,{exchange:()=>Response.json({accessToken,expiresAt:0})});
    await assert.rejects(authorizeGitHub(),{message:/valid expiring token/});
    assert.equal(fetchMock.mock.callCount(),2);
});

test("reports an access token rejected by the authenticated user endpoint",async(context)=>{
    mockChrome(context);
    const fetchMock=mockAuthFetch(context,{userReply:()=>new Response(null,{status:401})});
    await assert.rejects(authorizeGitHub(),{message:/GitHub rejected the access token/});
    assert.equal(fetchMock.mock.callCount(),3);
});

test("rejects a malformed authenticated user response",async(context)=>{
    mockChrome(context);
    mockAuthFetch(context,{userReply:()=>Response.json({login:"",id:"42"})});
    await assert.rejects(authorizeGitHub(),{message:/account could not be verified/});
});

let workerNumber=0;

async function mockWorker(chrome,sessions,installType){
    let listener;
    const accessLevels=[];
    const notifications=[];
    if(installType){
        chrome.management={getSelf:async()=>({installType})};
    }
    chrome.storage={session:{
        async setAccessLevel({accessLevel}){accessLevels.push(accessLevel);},
        async get(key){return {[key]:sessions[key]};},
        async set(items){Object.assign(sessions,items);},
        async remove(key){delete sessions[key];}
    }};
    chrome.runtime={
        id:extensionId,
        getURL:(path)=>`${extensionOrigin}/${path}`,
        onMessage:{addListener:(callback)=>{listener=callback;}},
        sendMessage:async(message)=>{notifications.push(message);}
    };
    await import(`../src/background/service-worker.js?test=${++workerNumber}`);
    const popupSender={id:extensionId,url:chrome.runtime.getURL("src/popup/popup.html"),origin:extensionOrigin};
    function request(action,sender=popupSender){
        return new Promise((resolve)=>{
            if(!listener(action,sender,resolve)){
                resolve(undefined);
            }
        });
    }
    return {request,popupSender,accessLevels,notifications};
}

function silentProbe(expectedAccountId=user.id){
    return {type:"github.testSilentAuthorization",expectedAccountId};
}

test("shares one authorization across popup requests and exposes only the verified username",async(context)=>{
    const launch=Promise.withResolvers();
    const callback=Promise.withResolvers();
    const chrome=mockChrome(context,(options)=>{
        launch.resolve(options);
        return callback.promise;
    });
    const fetchMock=mockAuthFetch(context);
    const sessions={};
    const {request,accessLevels}=await mockWorker(chrome,sessions);
    const first=request("github.connect");
    const options=await launch.promise;
    const second=request("github.connect");
    assert.deepEqual(await request("github.status"),{state:"connecting"});
    callback.resolve(approvedCallback(options));
    const publicStatus={state:"connected",username:user.login};
    assert.deepEqual(await first,publicStatus);
    assert.deepEqual(await second,publicStatus);
    assert.deepEqual(await request("github.status"),publicStatus);
    assert.deepEqual(accessLevels,["TRUSTED_CONTEXTS"]);
    assert.deepEqual(sessions.githubSession,{accessToken,expiresAt:sessions.githubSession.expiresAt,user});
    assert.equal(fetchMock.mock.callCount(),3);

    const started=JSON.parse(fetchMock.mock.calls[0].arguments[1].body);
    const exchanged=JSON.parse(fetchMock.mock.calls[1].arguments[1].body);
    assert.ok(isOAuthValue(started.state));
    assert.ok(isOAuthValue(exchanged.codeVerifier));
    assert.equal(new URL(options.url).searchParams.get("code_challenge"),started.codeChallenge);
    assert.equal(await createPkceChallenge(exchanged.codeVerifier),started.codeChallenge);
    assert.deepEqual(exchanged,{redirectUri,state:started.state,code,codeVerifier:exchanged.codeVerifier});
});

test("blocks commands from content scripts, other extensions, and unknown actions",async(context)=>{
    const chrome=mockChrome(context);
    const fetchMock=mockAuthFetch(context);
    const {request,popupSender,accessLevels}=await mockWorker(chrome,{});
    assert.equal(await request("github.connect",{...popupSender,url:"https://example.com/"}),undefined);
    assert.equal(await request("github.disconnect",{...popupSender,id:"other-extension"}),undefined);
    assert.equal(await request("github.status",{...popupSender,origin:"null"}),undefined);
    assert.equal(await request("github.token"),undefined);
    assert.equal(fetchMock.mock.callCount(),0);
    assert.deepEqual(accessLevels,[]);
});

test("revalidates a saved session after the worker restarts and disconnects locally",async(context)=>{
    const chrome=mockChrome(context);
    const fetchMock=mockAuthFetch(context);
    const sessions={githubSession:{accessToken,expiresAt:Date.now()+3600000,user},unrelated:"keep"};
    const firstWorker=await mockWorker(chrome,sessions);
    const connected={state:"connected",username:user.login};
    assert.deepEqual(await firstWorker.request("github.status"),connected);
    assert.deepEqual(await firstWorker.request("github.status"),connected);
    assert.equal(fetchMock.mock.callCount(),1);

    const secondWorker=await mockWorker(chrome,sessions);
    assert.deepEqual(await secondWorker.request("github.status"),connected);
    assert.equal(fetchMock.mock.callCount(),2);
    assert.deepEqual(await secondWorker.request("github.disconnect"),{state:"disconnected"});
    assert.deepEqual(sessions,{unrelated:"keep"});
    assert.deepEqual(await secondWorker.request("github.status"),{state:"disconnected"});
    assert.equal(fetchMock.mock.callCount(),2);
});

test("clears an expired local session without contacting GitHub",async(context)=>{
    const chrome=mockChrome(context);
    const fetchMock=mockAuthFetch(context);
    const sessions={githubSession:{accessToken,expiresAt:0,user}};
    const {request}=await mockWorker(chrome,sessions);
    const status=await request("github.status");
    assert.equal(status.state,"error");
    assert.match(status.message,/expired/);
    assert.deepEqual(sessions,{});
    assert.equal(fetchMock.mock.callCount(),0);
});

test("clears a saved token after GitHub reports it as invalid",async(context)=>{
    const chrome=mockChrome(context);
    mockAuthFetch(context,{userReply:()=>new Response(null,{status:401})});
    const sessions={githubSession:{accessToken,expiresAt:Date.now()+3600000,user}};
    const {request}=await mockWorker(chrome,sessions);
    const status=await request("github.status");
    assert.equal(status.state,"error");
    assert.match(status.message,/no longer valid/);
    assert.deepEqual(sessions,{});
});

test("probes a matching GitHub account after restart without reconnecting or saving a token",async(context)=>{
    const chrome=mockChrome(context,(options)=>approvedCallback(options,false));
    const fetchMock=mockAuthFetch(context);
    const sessions={};
    const {request,notifications}=await mockWorker(chrome,sessions,"development");
    assert.deepEqual(await request("github.status"),{state:"disconnected"});
    assert.equal(fetchMock.mock.callCount(),0);
    const result=await request(silentProbe());
    assert.equal(result.state,"authorized");
    assert.match(result.message,/test-user/);
    assert.doesNotMatch(JSON.stringify(result),/ghu_|test-authorization-code/);
    assert.deepEqual(await request("github.status"),{state:"disconnected"});
    assert.deepEqual(notifications,[]);
    assert.deepEqual(sessions,{});
    assert.equal(fetchMock.mock.callCount(),3);
    const started=JSON.parse(fetchMock.mock.calls[0].arguments[1].body);
    const exchanged=JSON.parse(fetchMock.mock.calls[1].arguments[1].body);
    assert.equal(await createPkceChallenge(exchanged.codeVerifier),started.codeChallenge);
    assert.equal(exchanged.state,started.state);
});

test("preserves an existing session and rejects a different verified GitHub account",async(context)=>{
    const chrome=mockChrome(context,(options)=>approvedCallback(options,false));
    mockAuthFetch(context);
    const session={accessToken:"ghu_original_session",expiresAt:Date.now()+3600000,user:{id:99,login:"original-user"}};
    const sessions={githubSession:session};
    const {request,notifications}=await mockWorker(chrome,sessions,"development");
    const mismatch=await request(silentProbe(session.user.id));
    assert.equal(mismatch.state,"accountMismatch");
    assert.match(mismatch.message,/test-user \(ID 42\).*Expected ID 99/);
    assert.doesNotMatch(JSON.stringify(mismatch),/ghu_|test-authorization-code/);
    assert.equal((await request(silentProbe())).state,"authorized");
    assert.deepEqual(sessions,{githubSession:session});
    assert.deepEqual(notifications,[]);
});

test("leaves an explicitly disconnected account disconnected after a successful probe",async(context)=>{
    const chrome=mockChrome(context,(options)=>approvedCallback(options,false));
    const fetchMock=mockAuthFetch(context);
    const sessions={githubSession:{accessToken,expiresAt:Date.now()+3600000,user}};
    const {request,notifications}=await mockWorker(chrome,sessions,"development");
    assert.deepEqual(await request("github.disconnect"),{state:"disconnected"});
    assert.equal(fetchMock.mock.callCount(),0);
    const before=notifications.length;
    assert.equal((await request(silentProbe())).state,"authorized");
    assert.deepEqual(await request("github.status"),{state:"disconnected"});
    assert.equal(notifications.length,before);
    assert.deepEqual(sessions,{});
});

for(const scenario of ["signed out","app not authorized","interaction required","multiple accounts need a picker"]){
    test(`stops a silent probe without fallback when ${scenario}`,async(context)=>{
        const launch=context.mock.fn(async({interactive})=>{
            assert.equal(interactive,false);
            throw new Error(`raw browser detail for ${scenario}`);
        });
        const chrome=mockChrome(context,launch);
        const fetchMock=mockAuthFetch(context);
        const sessions={};
        const {request}=await mockWorker(chrome,sessions,"development");
        const result=await request(silentProbe());
        assert.equal(result.state,"failed");
        assert.match(result.message,/may require interaction/);
        assert.doesNotMatch(result.message,/raw browser detail/);
        assert.equal(launch.mock.callCount(),1);
        assert.equal(fetchMock.mock.callCount(),1);
        assert.deepEqual(sessions,{});
    });
}

test("rejects a silent callback with mismatched state before token exchange",async(context)=>{
    const chrome=mockChrome(context,({interactive})=>{
        assert.equal(interactive,false);
        return `${redirectUri}?code=${code}&state=unexpected`;
    });
    const fetchMock=mockAuthFetch(context);
    const {request}=await mockWorker(chrome,{},"development");
    const result=await request(silentProbe());
    assert.equal(result.state,"failed");
    assert.match(result.message,/could not be verified/);
    assert.equal(fetchMock.mock.callCount(),1);
});

test("reports an unavailable backend without launching Chrome authorization",async(context)=>{
    const launch=context.mock.fn();
    const chrome=mockChrome(context,launch);
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>{throw new Error("raw loopback error");});
    const {request}=await mockWorker(chrome,{},"development");
    const result=await request(silentProbe());
    assert.equal(result.state,"failed");
    assert.match(result.message,/local authentication backend did not respond/);
    assert.doesNotMatch(result.message,/raw loopback error/);
    assert.equal(fetchMock.mock.callCount(),1);
    assert.equal(launch.mock.callCount(),0);
});

test("blocks packaged, untrusted, and invalid silent probe requests before any network calls",async(context)=>{
    const chrome=mockChrome(context);
    const fetchMock=mockAuthFetch(context);
    const {request,popupSender}=await mockWorker(chrome,{},"normal");
    assert.equal((await request(silentProbe())).state,"unavailable");
    assert.equal(await request(silentProbe(),{...popupSender,frameId:1}),undefined);
    assert.equal(await request(silentProbe("42")),undefined);
    assert.equal(await request(silentProbe(0)),undefined);
    assert.equal(fetchMock.mock.callCount(),0);
});

test("keeps interactive and silent requests from sharing a backend attempt",async(context)=>{
    const started=Promise.withResolvers();
    const release=Promise.withResolvers();
    const launch=context.mock.fn(async(options)=>{
        if(!options.interactive){
            started.resolve();
            await release.promise;
        }
        return approvedCallback(options,options.interactive);
    });
    const chrome=mockChrome(context,launch);
    const fetchMock=mockAuthFetch(context);
    const {request}=await mockWorker(chrome,{},"development");
    const probe=request(silentProbe());
    await started.promise;
    assert.equal((await request(silentProbe())).state,"busy");
    const interactive=request("github.connect");
    assert.deepEqual(await request("github.status"),{state:"disconnected"});
    assert.equal(fetchMock.mock.callCount(),1);
    release.resolve();
    assert.equal((await probe).state,"authorized");
    assert.deepEqual(await interactive,{state:"connected",username:user.login});
    assert.deepEqual(launch.mock.calls.map(({arguments:[options]})=>options.interactive),[false,true]);
});
