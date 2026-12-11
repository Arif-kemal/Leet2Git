import assert from "node:assert/strict";
import {Server} from "node:http";
import {Readable} from "node:stream";
import {test} from "node:test";
import {createAuthServer,startAuthServer} from "../dev/auth-server.mjs";
import {authBackendUrl,authorizationLifetime,createPkceChallenge} from "../src/github/oauth.js";

const extensionId="abcdefghijklmnopabcdefghijklmnop";
const origin=`chrome-extension://${extensionId}`;
const redirectUri=`https://${extensionId}.chromiumapp.org/github`;
const env={
    LEET2GIT_GITHUB_CLIENT_ID:"Iv1.test-client-id",
    LEET2GIT_GITHUB_CLIENT_SECRET:"test-client-secret",
    LEET2GIT_EXTENSION_ORIGIN:origin,
    LEET2GIT_REDIRECT_URI:redirectUri
};
const state="a".repeat(43);
const codeVerifier="b".repeat(43);
const codeChallenge=await createPkceChallenge(codeVerifier);
const attempt={state,codeChallenge,redirectUri};
const exchange={state,codeVerifier,redirectUri,code:"test-authorization-code"};
const token={access_token:"ghu_mock_access",token_type:"bearer",expires_in:28800,refresh_token:"ghr_mock_refresh",refresh_token_expires_in:15897600};

function send(server,url,data,{method="POST",headers={},chunks}={}){
    const body=typeof data==="string"?data:JSON.stringify(data);
    const request=Readable.from(chunks??[Buffer.from(body)]);
    request.method=method;
    request.url=url;
    request.headers={host:new URL(authBackendUrl).host,origin,"content-type":"application/json",...headers};
    return new Promise((resolve)=>{
        const responseHeaders={};
        let status;
        server.emit("request",request,{
            setHeader(name,value){responseHeaders[name]=value;},
            writeHead(code,values){
                status=code;
                Object.assign(responseHeaders,values);
            },
            end(json){resolve({status,headers:responseHeaders,body:JSON.parse(json)});}
        });
    });
}

function rejectUnexpectedFetch(context){
    return context.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected upstream request."));
}

test("rejects backend configuration with a callback for another extension",()=>{
    assert.throws(()=>createAuthServer({...env,LEET2GIT_REDIRECT_URI:`${redirectUri}/extra`}),/exact GitHub callback URL/);
    assert.throws(()=>createAuthServer({...env,LEET2GIT_GITHUB_CLIENT_SECRET:""}),/Client ID and Client Secret/);
});

test("reports an occupied backend address without printing startup error details",(context)=>{
    const exitCode=process.exitCode;
    context.after(()=>{process.exitCode=exitCode;});
    const log=context.mock.method(console,"error",()=>{});
    let listenError;
    context.mock.method(Server.prototype,"listen",function(){
        this.emit("error",{code:listenError,message:"private startup detail"});
        return this;
    });
    for(const [code,message] of [
        ["EADDRINUSE",`The Leet2Git backend address ${authBackendUrl} is already in use.`],
        ["EACCES","Could not start the Leet2Git backend on the loopback address."]
    ]){
        listenError=code;
        startAuthServer(env);
        assert.equal(process.exitCode,1);
        assert.deepEqual(log.mock.calls.at(-1).arguments,[message]);
    }
});

test("rejects requests without the expected Origin and Host before exchange",async(context)=>{
    const fetchMock=rejectUnexpectedFetch(context);
    const server=createAuthServer(env);
    for(const headers of [{origin:undefined},{origin:"https://example.com"},{host:"localhost:43127"}]){
        const response=await send(server,"/github/start",attempt,{headers});
        assert.equal(response.status,403);
        assert.equal(response.headers["Access-Control-Allow-Origin"],undefined);
    }
    assert.equal((await send(server,"/github/exchange",exchange,{headers:{origin:"null"}})).status,403);
    assert.equal(fetchMock.mock.callCount(),0);
});

test("restricts backend routes, methods, and request content type",async(context)=>{
    const fetchMock=rejectUnexpectedFetch(context);
    const server=createAuthServer(env);
    const wrongMethod=await send(server,"/github/start",attempt,{method:"GET"});
    assert.equal(wrongMethod.status,405);
    assert.equal(wrongMethod.headers.Allow,"POST");
    assert.equal((await send(server,"/github/exchange?other=value",exchange)).status,404);
    assert.equal((await send(server,"/github/refresh",{refreshToken:"ghr_fixture"})).status,404);
    assert.equal((await send(server,"/github/revoke",{accessToken:"ghu_fixture"})).status,404);
    assert.equal((await send(server,"/github/exchange",exchange,{headers:{"content-type":"text/plain"}})).status,415);
    assert.equal(fetchMock.mock.callCount(),0);
});

test("rejects malformed requests, invalid codes, and inexact redirect URIs",async(context)=>{
    const fetchMock=rejectUnexpectedFetch(context);
    const server=createAuthServer(env);
    for(const data of ["{broken",null,{...attempt,redirectUri:`${redirectUri}?extra=1`},{...attempt,codeChallenge:""}]){
        assert.equal((await send(server,"/github/start",data)).status,400);
    }
    const started=await send(server,"/github/start",attempt);
    assert.equal(started.headers["Access-Control-Allow-Origin"],origin);
    for(const data of [{...exchange,code:""},{...exchange,code:"bad\ncode"},{...exchange,redirectUri:`${redirectUri}/`},{...exchange,target:"https://example.com"}]){
        assert.equal((await send(server,"/github/exchange",data)).status,400);
    }
    assert.equal(fetchMock.mock.callCount(),0);
});

test("limits both declared and streamed request body sizes",async(context)=>{
    const fetchMock=rejectUnexpectedFetch(context);
    const server=createAuthServer(env);
    const declared=await send(server,"/github/start",attempt,{headers:{"content-length":"2049"}});
    const streamed=await send(server,"/github/start",attempt,{chunks:[Buffer.alloc(1200),Buffer.alloc(1200)]});
    assert.equal(declared.status,413);
    assert.equal(streamed.status,413);
    assert.equal(fetchMock.mock.callCount(),0);
});

test("requires a current attempt with the matching state and PKCE verifier",async(context)=>{
    const fetchMock=rejectUnexpectedFetch(context);
    let now=1000;
    context.mock.method(Date,"now",()=>now);
    const server=createAuthServer(env);
    assert.equal((await send(server,"/github/exchange",exchange)).status,409);
    await send(server,"/github/start",attempt);
    assert.equal((await send(server,"/github/exchange",{...exchange,state:"c".repeat(43)})).status,409);
    assert.equal((await send(server,"/github/exchange",{...exchange,codeVerifier:"c".repeat(43)})).status,409);
    now+=authorizationLifetime;
    assert.equal((await send(server,"/github/exchange",exchange)).status,409);
    assert.equal(fetchMock.mock.callCount(),0);
});

test("exchanges a code once and returns only the expiring access token",async(context)=>{
    const enteringExchange=Promise.withResolvers();
    const tokenResponse=Promise.withResolvers();
    const fetchMock=context.mock.method(globalThis,"fetch",async(url,options)=>{
        enteringExchange.resolve({url,options});
        return tokenResponse.promise;
    });
    const server=createAuthServer(env);
    const started=await send(server,"/github/start",attempt);
    assert.deepEqual(started.body,{clientId:env.LEET2GIT_GITHUB_CLIENT_ID});
    const first=send(server,"/github/exchange",exchange);
    const {url,options}=await enteringExchange.promise;
    assert.equal(url,"https://github.com/login/oauth/access_token");
    assert.equal(options.method,"POST");
    assert.equal(options.redirect,"error");
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(Object.fromEntries(options.body),{
        client_id:env.LEET2GIT_GITHUB_CLIENT_ID,
        client_secret:env.LEET2GIT_GITHUB_CLIENT_SECRET,
        redirect_uri:redirectUri,
        code:exchange.code,
        code_verifier:codeVerifier
    });
    assert.equal((await send(server,"/github/start",attempt)).status,409);
    assert.equal((await send(server,"/github/exchange",exchange)).status,409);
    tokenResponse.resolve(Response.json(token));
    const result=await first;
    assert.equal(result.status,200);
    assert.equal(result.headers["Cache-Control"],"no-store");
    assert.ok(result.body.expiresAt>Date.now());
    assert.deepEqual(result.body,{accessToken:token.access_token,expiresAt:result.body.expiresAt});
    assert.equal((await send(server,"/github/exchange",exchange)).status,409);
    assert.equal(fetchMock.mock.callCount(),1);
});

test("handles GitHub OAuth error bodies under HTTP 200",async(context)=>{
    context.mock.method(globalThis,"fetch",async()=>Response.json({error:"bad_verification_code",error_description:"raw-error-detail"}));
    const server=createAuthServer(env);
    await send(server,"/github/start",attempt);
    const result=await send(server,"/github/exchange",exchange);
    assert.equal(result.status,422);
    assert.deepEqual(result.body,{error:"GitHub rejected the authorization code."});
});

test("rejects a token response without a valid expiration",async(context)=>{
    context.mock.method(globalThis,"fetch",async()=>Response.json({...token,expires_in:undefined}));
    const server=createAuthServer(env);
    await send(server,"/github/start",attempt);
    const result=await send(server,"/github/exchange",exchange);
    assert.equal(result.status,502);
    assert.deepEqual(result.body,{error:"GitHub did not return an expiring user access token."});
});

test("rejects a code exchange without the complete refresh credential",async(context)=>{
    context.mock.method(globalThis,"fetch",async()=>Response.json({...token,refresh_token:"invalid-refresh-token"}));
    const server=createAuthServer(env);
    await send(server,"/github/start",attempt);
    const result=await send(server,"/github/exchange",exchange);
    assert.equal(result.status,502);
    assert.deepEqual(result.body,{error:"GitHub token exchange failed."});
});

test("handles upstream HTTP failures and timeouts with a generic response",async(context)=>{
    const timeout=AbortSignal.abort();
    const timeoutMock=context.mock.method(AbortSignal,"timeout",()=>timeout);
    const outcomes=[new Response("raw-error-detail",{status:503}),timeout];
    context.mock.method(globalThis,"fetch",async(url,{signal})=>{
        const outcome=outcomes.shift();
        if(outcome===timeout){
            signal.throwIfAborted();
        }
        return outcome;
    });
    const server=createAuthServer(env);
    for(let attemptNumber=0;attemptNumber<2;attemptNumber++){
        await send(server,"/github/start",attempt);
        const result=await send(server,"/github/exchange",exchange);
        assert.equal(result.status,502);
        assert.deepEqual(result.body,{error:"GitHub token exchange failed."});
    }
    assert.deepEqual(timeoutMock.mock.calls.map((call)=>call.arguments),[[8000],[8000]]);
});
