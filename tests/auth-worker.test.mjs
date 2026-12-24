import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import worker from "../worker/auth.js";
import {authorizeGitHub} from "../src/github/auth.js";
import {authorizationLifetime,createPkceChallenge,randomOAuthValue} from "../src/github/oauth.js";

const url="https://leet2git-auth.thequ07.workers.dev";
const id="abcdefghijklmnopabcdefghijklmnop";
const origin=`chrome-extension://${id}`;
const redirectUri=`https://${id}.chromiumapp.org/github`;
const env={
    LEET2GIT_GITHUB_CLIENT_ID:"Iv1.mock",
    LEET2GIT_GITHUB_CLIENT_SECRET:"mock-client-secret",
    LEET2GIT_EXTENSION_ORIGIN:origin,
    LEET2GIT_REDIRECT_URI:redirectUri,
    LEET2GIT_SIGNING_KEY:"ab".repeat(32),
    AUTH_BURST:{limit:async()=>({success:true})},
    AUTH_LIMIT:{limit:async()=>({success:true})}
};
const headers={Origin:origin,"Content-Type":"application/json"};
const pair={access_token:"ghu_mock",refresh_token:"ghr_private",token_type:"bearer",expires_in:28800,refresh_token_expires_in:15897600};
const tokenUrl="https://github.com/login/oauth/access_token";

function post(path,data,settings=env){
    return worker.fetch(new Request(url+path,{method:"POST",headers,body:JSON.stringify(data)}),settings);
}

async function start(){
    const state=randomOAuthValue();
    const codeVerifier=randomOAuthValue();
    const codeChallenge=await createPkceChallenge(codeVerifier);
    const response=await post("/github/start",{state,codeChallenge,redirectUri});
    assert.equal(response.status,200);
    assert.equal(response.headers.get("Cache-Control"),"no-store");
    const result=await response.json();
    assert.deepEqual(Object.keys(result).sort(),["clientId","envelope"]);
    assert.equal(result.clientId,env.LEET2GIT_GITHUB_CLIENT_ID);
    assert.match(result.envelope,/^[1-9]\d{12}\.[0-9a-f]{64}$/);
    return {redirectUri,state,codeVerifier,code:"mock-code",envelope:result.envelope};
}

test("two sign-ins can finish in reverse order without sharing an active attempt",async context=>{
    const [first,second]=await Promise.all([start(),start()]);
    const upstream=context.mock.method(globalThis,"fetch",async(endpoint,options)=>{
        assert.equal(endpoint,tokenUrl);
        assert.equal(options.method,"POST");
        assert.equal(options.redirect,"manual");
        assert.equal(options.cache,"no-store");
        const data=Object.fromEntries(options.body);
        assert.equal(data.redirect_uri,redirectUri);
        assert.equal(data.client_secret,env.LEET2GIT_GITHUB_CLIENT_SECRET);
        assert.equal(data.code_verifier,data.code==="other"?second.codeVerifier:first.codeVerifier);
        assert.equal(data.envelope,undefined);
        return Response.json({...pair,access_token:"ghu_"+data.code});
    });
    for(const attempt of [{...second,code:"other"},first]){
        const response=await post("/github/exchange",attempt,{...env});
        assert.equal(response.status,200);
        assert.equal(response.headers.get("Cache-Control"),"no-store");
        const data=await response.json();
        assert.deepEqual(Object.keys(data).sort(),["accessToken","expiresAt"]);
        assert.equal(data.accessToken,"ghu_"+attempt.code);
        assert.ok(data.expiresAt>Date.now());
    }
    assert.equal(upstream.mock.callCount(),2);
});

test("mismatched, edited, expired or future attempts cannot reach GitHub",async context=>{
    const upstream=context.mock.method(globalThis,"fetch",()=>assert.fail());
    const now=Date.now();
    const clock=context.mock.method(Date,"now",()=>now);
    const attempt=await start();
    const altered=attempt.envelope.slice(0,-1)+(attempt.envelope.endsWith("0")?"1":"0");
    for(const change of [{state:randomOAuthValue()},{codeVerifier:randomOAuthValue()},{envelope:altered},
        {envelope:(await start()).envelope},{envelope:"bad"}]){
        assert.equal((await post("/github/exchange",{...attempt,...change})).status,409);
    }
    for(const change of [{LEET2GIT_GITHUB_CLIENT_ID:"Iv1.other"},{LEET2GIT_SIGNING_KEY:"12".repeat(32)}]){
        assert.equal((await post("/github/exchange",attempt,{...env,...change})).status,409);
    }
    for(const delta of [-1,authorizationLifetime]){
        clock.mock.mockImplementation(()=>now+delta);
        assert.equal((await post("/github/exchange",attempt)).status,409);
    }
    assert.equal(upstream.mock.callCount(),0);
});

test("only the configured extension can read a preflight response",async()=>{
    const options={method:"OPTIONS",headers:{Origin:origin,"Access-Control-Request-Method":"POST"}};
    const response=await worker.fetch(new Request(url+"/github/start",options),env);
    assert.equal(response.status,204);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"),origin);
    assert.equal(response.headers.get("Access-Control-Allow-Headers"),"Content-Type");
    for(const value of ["null",origin+"x","https://example.org"]){
        options.headers.Origin=value;
        const rejected=await worker.fetch(new Request(url+"/github/start",options),env);
        assert.equal(rejected.status,403);
        assert.equal(rejected.headers.get("Access-Control-Allow-Origin"),null);
    }
});

test("rejects misconfiguration, rate limits, unexpected fields, routes, media types and oversized requests",async context=>{
    const upstream=context.mock.method(globalThis,"fetch",()=>assert.fail());
    const data=await start();
    for(const change of [{LEET2GIT_SIGNING_KEY:""},{LEET2GIT_GITHUB_CLIENT_SECRET:""},
        {LEET2GIT_REDIRECT_URI:redirectUri+"/"},{AUTH_BURST:null},{AUTH_LIMIT:null},{AUTH_LIMIT:{limit(){throw new Error("private");}}}]){
        const response=await post("/github/exchange",data,{...env,...change});
        assert.equal(response.status,503);
        assert.doesNotMatch(await response.text(),/private/);
    }
    assert.equal((await post("/github/exchange",data,{...env,AUTH_LIMIT:{limit:()=>({success:false})}})).status,429);
    for(const change of [{redirectUri:redirectUri+"/"},{code:""},{envelope:undefined},{target:"unused"}]){
        assert.equal((await post("/github/exchange",{...data,...change})).status,400);
    }
    assert.equal((await post("/github/exchange","x".repeat(2049))).status,413);
    assert.equal((await post("/github/exchange?x=1",data)).status,404);
    assert.equal((await post("/github/refresh",data)).status,404);
    assert.equal((await worker.fetch(new Request(url+"/github/start",{headers}),env)).status,405);
    const request=new Request(url+"/github/start",{method:"POST",headers:{Origin:origin},body:"text"});
    assert.equal((await worker.fetch(request,env)).status,415);
    assert.equal(upstream.mock.callCount(),0);
});

test("rejects provider redirects, oversized replies and invalid grants without leaking provider details",async context=>{
    const attempt=await start();
    const upstream=context.mock.method(globalThis,"fetch",()=>assert.fail());
    for(const [response,status] of [[Response.redirect("https://example.org"),502],
        [Response.json({...pair,extra:"x".repeat(33000)}),502],[Response.json({error:"bad_verification_code",detail:"private"}),422],
        [Response.json({...pair,expires_in:0}),502]]){
        upstream.mock.mockImplementationOnce(()=>response);
        const result=await post("/github/exchange",attempt);
        assert.equal(result.status,status);
        assert.doesNotMatch(await result.text(),/private|ghu_mock|mock-code|mock-client-secret/);
    }
    assert.equal(upstream.mock.callCount(),4);
});

function mockExtension(context){
    const manifest=JSON.parse(readFileSync(new URL("../manifest.json",import.meta.url),"utf8"));
    assert.deepEqual(manifest.host_permissions,["https://api.github.com/*",url+"/*"]);
    globalThis.chrome={
        runtime:{getManifest:()=>manifest},
        identity:{
            getRedirectURL:()=>redirectUri,
            async launchWebAuthFlow({url}){
                const authorization=new URL(url);
                assert.equal(authorization.origin,"https://github.com");
                assert.equal(authorization.searchParams.has("envelope"),false);
                return `${redirectUri}?code=mock-code&state=${authorization.searchParams.get("state")}`;
            }
        }
    };
    context.after(()=>delete globalThis.chrome);
}

test("the hosted manifest passes the envelope to the Worker and checks the account directly with GitHub",async context=>{
    mockExtension(context);
    const routes=[];
    context.mock.method(globalThis,"fetch",async(endpoint,options)=>{
        if(endpoint===tokenUrl){
            routes.push("exchange");
            return Response.json(pair);
        }
        if(endpoint instanceof Request){
            assert.equal(endpoint.url,"https://api.github.com/user");
            assert.equal(endpoint.headers.get("Authorization"),"Bearer ghu_mock");
            routes.push("user");
            return Response.json({id:7,login:"mock"});
        }
        assert.equal(new URL(endpoint).origin,url);
        routes.push(new URL(endpoint).pathname);
        return worker.fetch(new Request(endpoint,{...options,headers:{...options.headers,Origin:origin}}),env);
    });
    const session=await authorizeGitHub();
    assert.deepEqual(session.user,{id:7,login:"mock"});
    assert.deepEqual(routes,["/github/start","/github/exchange","exchange","user"]);
});

test("hosted sign-in never falls back to loopback on a missing envelope or network error",async context=>{
    mockExtension(context);
    const calls=context.mock.method(globalThis,"fetch",async()=>Response.json({clientId:"Iv1.mock"}));
    await assert.rejects(authorizeGitHub(),/invalid attempt/);
    calls.mock.mockImplementation(()=>{throw new Error("offline");});
    await assert.rejects(authorizeGitHub(),/service did not respond/);
    assert.deepEqual(calls.mock.calls.map(call=>call.arguments[0]),[url+"/github/start",url+"/github/start"]);
});

test("a source burst stops before the shared limit and uses separate rotating keys",async context=>{
    const upstream=context.mock.method(globalThis,"fetch",()=>assert.fail());
    const clock=context.mock.method(Date,"now",()=>1700000000000);
    const keys=[];
    const shared=context.mock.fn(()=>({success:true}));
    const config={...env,AUTH_LIMIT:{limit:shared},AUTH_BURST:{limit:({key})=>{
        keys.push(key);
        return {success:false};
    }}};
    async function blocked(address,path="/github/start"){
        const response=await worker.fetch(new Request(url+path,{
            method:"POST",headers:{...headers,"CF-Connecting-IP":address},body:"{}"
        }),config);
        assert.equal(response.status,429);
        assert.ok(!keys.at(-1).includes(address));
    }
    await blocked("192.0.2.10");
    await blocked("192.0.2.10");
    assert.equal(keys[0],keys[1]);
    await blocked("192.0.2.11");
    await blocked("192.0.2.10","/github/exchange");
    clock.mock.mockImplementation(()=>1700000300000);
    await blocked("192.0.2.10");
    assert.equal(new Set(keys).size,4);
    assert.equal(shared.mock.callCount(),0);
    assert.equal(upstream.mock.callCount(),0);
});

test("the source threshold leaves room in each shared endpoint budget",()=>{
    const config=JSON.parse(readFileSync(new URL("../worker/wrangler.jsonc",import.meta.url),"utf8"));
    const {AUTH_BURST:source,AUTH_LIMIT:shared}=Object.fromEntries(config.ratelimits.map(item=>[item.name,item]));
    assert.notEqual(source.namespace_id,shared.namespace_id);
    assert.equal(source.simple.period,10);
    assert.equal(shared.simple.period,60);
    assert.ok(source.simple.limit>=1);
    assert.ok(shared.simple.limit<=60);
    const perMinute=source.simple.limit*60/source.simple.period;
    assert.ok(perMinute<=shared.simple.limit/3);
});

test("invalid login requests count against their source but spare the shared allowance",async context=>{
    const upstream=context.mock.method(globalThis,"fetch",()=>assert.fail());
    const source=context.mock.fn(()=>({success:true}));
    const shared=context.mock.fn(()=>({success:true}));
    const config={...env,AUTH_BURST:{limit:source},AUTH_LIMIT:{limit:shared}};
    const data=await start();
    assert.equal((await post("/github/start",{},config)).status,400);
    assert.equal((await post("/github/exchange",{...data,envelope:"invalid"},config)).status,409);
    assert.equal(source.mock.callCount(),2);
    assert.equal(shared.mock.callCount(),0);
    assert.equal(upstream.mock.callCount(),0);
});

test("a busy network can retry later while a second network still starts sign-in",async context=>{
    const config=JSON.parse(readFileSync(new URL("../worker/wrangler.jsonc",import.meta.url),"utf8"));
    const clock=context.mock.method(Date,"now",()=>1700000000000);
    const counters=new Map();
    let seconds=0;
    const bindings=Object.fromEntries(config.ratelimits.map(({name,simple:{limit,period}})=>[name,{
        limit({key}){
            const bucket=JSON.stringify([name,key,Math.floor(seconds/period)]);
            const count=(counters.get(bucket)??0)+1;
            counters.set(bucket,count);
            return {success:count<=limit};
        }
    }]));
    const body=JSON.stringify({redirectUri,state:randomOAuthValue(),codeChallenge:await createPkceChallenge(randomOAuthValue())});
    async function login(address){
        const response=await worker.fetch(new Request(url+"/github/start",{
            method:"POST",headers:{...headers,"CF-Connecting-IP":address},body
        }),{...env,...bindings});
        return response.status;
    }
    for(seconds=0;seconds<60;seconds+=10){
        clock.mock.mockImplementation(()=>1700000000000+seconds*1000);
        for(let i=0;i<3;i++){
            assert.equal(await login("192.0.2.10"),200);
        }
        assert.equal(await login("192.0.2.10"),429);
        assert.equal(await login("192.0.2.11"),200);
    }
});
