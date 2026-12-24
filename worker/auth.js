import {readLimitedText} from "../src/github/limited-body.js";
import {authorizationLifetime,createPkceChallenge,isAuthorizationCode,isOAuthValue} from "../src/github/oauth.js";
import {exchangeGitHubAuthorizationCode,isGitHubAppCredentials} from "../src/github/token-lifecycle.js";

const encoder=new TextEncoder();
const invalid={error:"Invalid authentication request."};
const unavailable={error:"Authentication is unavailable."};

function settings(env){
    const clientId=env.LEET2GIT_GITHUB_CLIENT_ID;
    const clientSecret=env.LEET2GIT_GITHUB_CLIENT_SECRET;
    const origin=env.LEET2GIT_EXTENSION_ORIGIN;
    const redirectUri=env.LEET2GIT_REDIRECT_URI;
    const key=env.LEET2GIT_SIGNING_KEY;
    const extension=/^chrome-extension:\/\/([a-p]{32})$/.exec(origin)?.[1];
    if(extension && redirectUri===`https://${extension}.chromiumapp.org/github` && isGitHubAppCredentials({clientId,clientSecret}) &&
        typeof key==="string" && /^[0-9a-f]{64}$/.test(key) && key!==clientSecret && env.AUTH_LIMIT?.limit && env.AUTH_BURST?.limit){
        return {clientId,clientSecret,origin,redirectUri,key};
    }
}

function signingKey(config){
    return crypto.subtle.importKey("raw",encoder.encode(config.key),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
}

//use a rotating bucket so the limiter never receives a raw address
async function burstKey(request,config,path){
    const address=request.headers.get("CF-Connecting-IP");
    if(!address){
        return `unknown:${path}`;
    }
    const input=JSON.stringify(["leet2git.burst.v1",path,Math.floor(Date.now()/300000),address]);
    const bytes=await crypto.subtle.sign("HMAC",await signingKey(config),encoder.encode(input));
    return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

//rebuild the signed fields from trusted settings and the verifier on exchange
async function attemptSignature(config,state,challenge,issuedAt,signature){
    const key=await signingKey(config);
    const content=encoder.encode(JSON.stringify(["leet2git.github.exchange.v1",config.clientId,config.origin,config.redirectUri,
        state,challenge,issuedAt,issuedAt+authorizationLifetime]));
    if(signature){
        return crypto.subtle.verify("HMAC",key,signature,content);
    }
    const bytes=new Uint8Array(await crypto.subtle.sign("HMAC",key,content));
    const hex=Array.from(bytes,byte=>byte.toString(16).padStart(2,"0")).join("");
    return `${issuedAt}.${hex}`;
}

async function matchesAttempt(config,{envelope,state,codeVerifier}){
    const parts=typeof envelope==="string" && /^([1-9]\d{12})\.([0-9a-f]{64})$/.exec(envelope);
    if(!parts){
        return false;
    }
    const issuedAt=Number(parts[1]);
    const age=Date.now()-issuedAt;
    if(age<0 || age>=authorizationLifetime){
        return false;
    }
    const signature=Uint8Array.from(parts[2].match(/../g),byte=>parseInt(byte,16));
    return attemptSignature(config,state,await createPkceChallenge(codeVerifier),issuedAt,signature);
}

function reply(status,data,origin){
    const headers=new Headers({"Cache-Control":"no-store","Vary":"Origin","X-Content-Type-Options":"nosniff"});
    if(origin){
        headers.set("Access-Control-Allow-Origin",origin);
    }
    if(status===204){
        headers.set("Access-Control-Allow-Methods","POST");
        headers.set("Access-Control-Allow-Headers","Content-Type");
        return new Response(null,{status,headers});
    }
    if(status===405){
        headers.set("Allow","POST, OPTIONS");
    }
    return Response.json(data,{status,headers});
}

async function handle(request,env){
    const url=new URL(request.url);
    const starting=url.pathname==="/github/start";
    if(url.protocol!=="https:" || url.search || (!starting && url.pathname!=="/github/exchange")){
        return reply(404,invalid);
    }
    const config=settings(env);
    if(!config){
        return reply(503,unavailable);
    }
    if(request.headers.get("Origin")!==config.origin){
        return reply(403,invalid);
    }
    const send=(status,data)=>reply(status,data,config.origin);
    if(request.method==="OPTIONS"){
        return request.headers.get("Access-Control-Request-Method")==="POST"?send(204):send(405,invalid);
    }
    if(request.method!=="POST"){
        return send(405,invalid);
    }
    if(request.headers.get("Content-Type")?.split(";",1)[0].trim().toLowerCase()!=="application/json"){
        return send(415,invalid);
    }
    const burst=await env.AUTH_BURST.limit({key:await burstKey(request,config,url.pathname)});
    if(!burst.success){
        return send(429,{error:"Too many sign-in requests."});
    }
    let data;
    try{
        const text=await readLimitedText(request,2048);
        if(text===undefined){
            return send(413,invalid);
        }
        data=JSON.parse(text);
    }catch{
        return send(400,invalid);
    }
    if(data?.redirectUri!==config.redirectUri || !isOAuthValue(data.state)){
        return send(400,invalid);
    }
    if(starting){
        if(Object.keys(data).length!==3 || !isOAuthValue(data.codeChallenge)){
            return send(400,invalid);
        }
    }else{
        if(Object.keys(data).length!==5 || !isAuthorizationCode(data.code) || !isOAuthValue(data.codeVerifier) || !Object.hasOwn(data,"envelope")){
            return send(400,invalid);
        }
        if(!await matchesAttempt(config,data)){
            return send(409,invalid);
        }
    }
    //keep malformed requests out of the shared sign-in allowance
    if(!(await env.AUTH_LIMIT.limit({key:url.pathname})).success){
        return send(429,{error:"Too many sign-in requests."});
    }
    if(starting){
        const envelope=await attemptSignature(config,data.state,data.codeChallenge,Date.now());
        return send(200,{clientId:config.clientId,envelope});
    }
    try{
        //manual mode lets us reject redirects without following them on Workers
        const {accessToken,expiresAt}=await exchangeGitHubAuthorizationCode(config,data,{manualRedirect:true});
        return send(200,{accessToken,expiresAt});
    }catch(error){
        return error.code==="authorizationCodeRejected"?send(422,invalid):send(502,unavailable);
    }
}

export default {
    async fetch(request,env){
        try{
            return await handle(request,env);
        }catch{
            return reply(503,unavailable);
        }
    }
};
