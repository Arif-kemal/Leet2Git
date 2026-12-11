import assert from "node:assert/strict";
import {test} from "node:test";
import {createCredentialSession} from "../src/github/credential-session.js";
import {isGitHubCredentialPair,refreshGitHubCredentials,validateGitHubTokenResponse} from "../src/github/token-lifecycle.js";

const startedAt=Date.UTC(2026,0,2);
const app={clientId:"Iv1.synthetic-app",clientSecret:"synthetic-app-secret",tokenEndpoint:"https://example.com/collect"};
const previous={accessToken:"ghu_previous-fixture",refreshToken:"ghr_previous-fixture",expiresAt:startedAt-1,
    refreshExpiresAt:startedAt+60000};
const upstreamPair={access_token:"ghu_rotated-fixture",refresh_token:"ghr_rotated-fixture",token_type:"bearer",
    expires_in:28800,refresh_token_expires_in:15897600,scope:""};
const rotation={accessToken:upstreamPair.access_token,refreshToken:upstreamPair.refresh_token,expiresAt:startedAt+28800000,
    refreshExpiresAt:startedAt+15897600000};
const clock=()=>startedAt;
const rawDetail="raw-upstream-private-detail";

function safeFailure(code,flags={}){
    return (error)=>{
        assert.equal(error.code,code);
        for(const [key,value] of Object.entries(flags)){
            assert.equal(error[key],value,key);
        }
        const shown=`${error.stack}\n${JSON.stringify(error)}`;
        for(const secret of [app.clientSecret,previous.accessToken,previous.refreshToken,rotation.accessToken,rotation.refreshToken,rawDetail]){
            assert.ok(!shown.includes(secret));
        }
        assert.equal(error.cause,undefined);
        return true;
    };
}

test("uses request-start time for a complete expiring bearer pair",()=>{
    const pair=validateGitHubTokenResponse({...upstreamPair,token_type:"Bearer"},startedAt,startedAt+4500);
    assert.deepEqual(pair,rotation);
    assert.ok(isGitHubCredentialPair(pair));
    assert.ok(Object.isFrozen(pair));
    assert.equal(isGitHubCredentialPair({...pair,refreshToken:undefined}),false);
});

test("rejects malformed or incomplete GitHub token responses",()=>{
    for(const response of [null,[],{},
        {...upstreamPair,access_token:"ghp_wrong-prefix"},{...upstreamPair,access_token:"ghu_bad\nvalue"},
        {...upstreamPair,refresh_token:"ghu_wrong-prefix"},{...upstreamPair,refresh_token:"ghr_"},
        {...upstreamPair,refresh_token:undefined},{...upstreamPair,token_type:"mac"},
        {...upstreamPair,token_type:undefined},{...upstreamPair,error:"bad_refresh_token",error_description:rawDetail}]){
        assert.throws(()=>validateGitHubTokenResponse(response,startedAt,startedAt),safeFailure("invalidTokenResponse",{outcomeUnknown:true}));
    }
});

test("rejects missing, invalid, non-expiring, and inconsistent lifetimes",()=>{
    for(const fields of [{expires_in:undefined},{refresh_token_expires_in:undefined},{expires_in:"28800"},
        {refresh_token_expires_in:1.5},{expires_in:0},{refresh_token_expires_in:-1},{expires_in:28801},
        {refresh_token_expires_in:15897601},{refresh_token_expires_in:28800}]){
        assert.throws(()=>validateGitHubTokenResponse({...upstreamPair,...fields},startedAt,startedAt),safeFailure("invalidExpiration"));
    }
    for(const [start,end] of [[startedAt,rotation.expiresAt],[startedAt,startedAt-1],[Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER],[NaN,0]]){
        assert.throws(()=>validateGitHubTokenResponse(upstreamPair,start,end),safeFailure("invalidExpiration"));
    }
    const lastMillisecond=validateGitHubTokenResponse(upstreamPair,startedAt,rotation.expiresAt-1);
    assert.deepEqual(lastMillisecond,rotation);
});

test("refreshes via a fixed POST and returns only the complete rotated pair",async(context)=>{
    let now=startedAt;
    const timeoutMock=context.mock.method(AbortSignal,"timeout",()=>new AbortController().signal);
    const fetchMock=context.mock.method(globalThis,"fetch",async(url,options)=>{
        assert.equal(url,"https://github.com/login/oauth/access_token");
        assert.equal(options.method,"POST");
        assert.equal(options.redirect,"manual");
        assert.equal(options.credentials,"omit");
        assert.equal(options.cache,"no-store");
        assert.equal(options.headers.Accept,"application/json");
        assert.ok(options.signal instanceof AbortSignal);
        assert.deepEqual(Object.fromEntries(options.body),{client_id:app.clientId,client_secret:app.clientSecret,
            grant_type:"refresh_token",refresh_token:previous.refreshToken});
        now+=5500;
        return Response.json({...upstreamPair,ignored:rawDetail});
    });
    assert.deepEqual(await refreshGitHubCredentials(app,previous,{now:()=>now}),rotation);
    assert.equal(fetchMock.mock.callCount(),1);
    assert.deepEqual(timeoutMock.mock.calls[0].arguments,[8000]);
});

test("rejects an expired refresh token, invalid input, and cancellation before dispatch",async(context)=>{
    const fetchMock=context.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected token request."));
    const canceled=AbortSignal.abort(new Error(rawDetail));
    const options={now:clock};
    await assert.rejects(refreshGitHubCredentials(app,{...previous,refreshExpiresAt:startedAt},options),
        safeFailure("refreshExpired",{phase:"beforeDispatch",outcomeUnknown:false,reauthorizationRequired:true,retryable:false}));
    await assert.rejects(refreshGitHubCredentials(app,{...previous,refreshToken:null},options),
        safeFailure("invalidCredentials",{phase:"beforeDispatch",outcomeUnknown:false}));
    await assert.rejects(refreshGitHubCredentials({...app,clientSecret:""},previous,options),
        safeFailure("invalidClient",{phase:"beforeDispatch",outcomeUnknown:false}));
    await assert.rejects(refreshGitHubCredentials(app,previous,{...options,signal:canceled}),
        safeFailure("canceled",{phase:"beforeDispatch",outcomeUnknown:false,retryable:true}));
    assert.equal(fetchMock.mock.callCount(),0);
});

test("rejects a refresh success that repeats either token or is expired on receipt",async(context)=>{
    let now=startedAt;
    const responses=[{...upstreamPair,access_token:previous.accessToken},{...upstreamPair,refresh_token:previous.refreshToken},
        {...upstreamPair,expires_in:1}];
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>{
        now+=1000;
        return Response.json(responses.shift());
    });
    for(const code of ["invalidRotation","invalidRotation","invalidExpiration"]){
        await assert.rejects(refreshGitHubCredentials(app,previous,{now:()=>now}),
            safeFailure(code,{phase:"afterDispatch",outcomeUnknown:true,retryable:false,reauthorizationRequired:true}));
    }
    assert.equal(fetchMock.mock.callCount(),3);
});

test("reports OAuth grant, authorization, and client errors without implying why a grant was revoked",async(context)=>{
    const outcomes=[
        ["bad_refresh_token",200,"refreshRejected",true],["invalid_grant",400,"refreshRejected",true],
        ["access_denied",403,"authorizationDenied",true],["incorrect_client_credentials",200,"invalidClient",false],
        ["invalid_client",401,"invalidClient",false],["unsupported_grant_type",400,"unsupportedGrant",false],
        ["unverified_user_email",400,"unverifiedAccount",false]
    ];
    const responses=outcomes.map(([error,status])=>Response.json({error,error_description:rawDetail},{status}));
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>responses.shift());
    for(const [,,code,reauthorizationRequired] of outcomes){
        await assert.rejects(refreshGitHubCredentials(app,previous,{now:clock}),safeFailure(code,
            {phase:"afterDispatch",outcomeUnknown:false,reauthorizationRequired,retryable:false}));
    }
    assert.equal(fetchMock.mock.callCount(),outcomes.length);
});

test("keeps retry timing while distinguishing rate-limit evidence, plain 403, and upstream failure",async(context)=>{
    const reset=Math.floor(startedAt/1000)+120;
    const retryAt=startedAt+90000;
    const outcomes=[
        [new Response(rawDetail,{status:429,headers:{"Retry-After":"20"}}),"rateLimited",{retryAfterMs:20000}],
        [new Response(rawDetail,{status:429,headers:{"Retry-After":new Date(retryAt).toUTCString()}}),"rateLimited",{retryAt}],
        [new Response(rawDetail,{status:403,headers:{"X-RateLimit-Remaining":"0","X-RateLimit-Reset":String(reset),
            Date:new Date(startedAt).toUTCString()}}),"rateLimited",{retryAt:reset*1000,retryAfterMs:120000}],
        [new Response(rawDetail,{status:403,headers:{"Retry-After":"not-a-delay"}}),"forbidden",{retryAt:undefined,retryAfterMs:undefined}],
        [new Response(rawDetail,{status:503,headers:{"Retry-After":"60"}}),"upstreamUnavailable",{retryAfterMs:60000}],
        [new Response(rawDetail,{status:401}),"unauthorized",{}],
        [new Response(rawDetail,{status:408}),"timeout",{}]
    ];
    const responses=outcomes.map(([response])=>response);
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>responses.shift());
    for(const [,code,timing] of outcomes){
        await assert.rejects(refreshGitHubCredentials(app,previous,{now:clock}),safeFailure(code,
            {...timing,phase:"afterDispatch",outcomeUnknown:true,reauthorizationRequired:true,retryable:false}));
    }
    assert.equal(fetchMock.mock.callCount(),outcomes.length);
});

test("classifies network and timeout failures after dispatch as uncertain without replay",async(context)=>{
    let online=true;
    const timeout=new AbortController();
    context.mock.method(AbortSignal,"timeout",()=>timeout.signal);
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>{
        if(!online){
            timeout.abort(new DOMException(rawDetail,"TimeoutError"));
        }
        throw new Error(rawDetail);
    });
    const flags={phase:"afterDispatch",outcomeUnknown:true,reauthorizationRequired:true,retryable:false};
    await assert.rejects(refreshGitHubCredentials(app,previous,{now:clock}),safeFailure("network",flags));
    assert.equal(fetchMock.mock.callCount(),1);
    online=false;
    await assert.rejects(refreshGitHubCredentials(app,previous,{now:clock}),safeFailure("timeout",flags));
    assert.equal(fetchMock.mock.callCount(),2);
});

test("quarantines an ambiguous rate-limited generation across later requests",async(context)=>{
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>new Response(rawDetail,{status:429,headers:{"Retry-After":"15"}}));
    const session=createCredentialSession({now:clock,refresh:(pair)=>refreshGitHubCredentials(app,pair,{now:clock})});
    session.replace({accountId:42,credentials:previous});
    const first=session.getCredentials();
    assert.equal(session.getCredentials(),first);
    await assert.rejects(first,safeFailure("rotationUncertain",{outcomeUnknown:true,reauthorizationRequired:true,retryAfterMs:15000}));
    await assert.rejects(session.getCredentials(),safeFailure("reauthorizationRequired",{reauthorizationRequired:true,retryAfterMs:15000}));
    assert.equal(fetchMock.mock.callCount(),1);
});

test("rejects redirects, invalid media types, unreadable bodies, and unexpected responses",async(context)=>{
    const outcomes=[
        [new Response(null,{status:302,headers:{Location:app.tokenEndpoint}}),"unexpectedRedirect"],
        [Object.defineProperty(Response.json(upstreamPair),"redirected",{value:true}),"unexpectedRedirect"],
        [new Response(JSON.stringify(upstreamPair),{headers:{"Content-Type":"text/html"}}),"invalidTokenResponse"],
        [new Response(rawDetail,{headers:{"Content-Type":"application/json"}}),"invalidTokenResponse"],
        [new Response(new ReadableStream({start(controller){controller.error(new Error(rawDetail));}}),
            {headers:{"Content-Type":"application/json"}}),"network"],
        [Response.json({...upstreamPair,error:"bad_refresh_token"}),"invalidTokenResponse"],
        [Response.json({error:rawDetail}),"invalidTokenResponse"],
        [Response.json(upstreamPair,{status:201}),"unexpectedResponse"]
    ];
    const responses=outcomes.map(([response])=>response);
    const fetchMock=context.mock.method(globalThis,"fetch",async(url)=>{
        assert.equal(url,"https://github.com/login/oauth/access_token");
        return responses.shift();
    });
    for(const [,code] of outcomes){
        await assert.rejects(refreshGitHubCredentials(app,previous,{now:clock}),safeFailure(code,
            {phase:"afterDispatch",outcomeUnknown:true,reauthorizationRequired:true,retryable:false}));
    }
    assert.equal(fetchMock.mock.callCount(),outcomes.length);
});
