import {createServer} from "node:http";
import {authBackendUrl,authorizationLifetime,createPkceChallenge,isAuthorizationCode,isClientId,isGitHubUserToken,isOAuthValue} from "../src/github/oauth.js";

const address=new URL(authBackendUrl);
const maxBodyBytes=2048;

function readConfig(env){
    const clientId=env.LEET2GIT_GITHUB_CLIENT_ID;
    const clientSecret=env.LEET2GIT_GITHUB_CLIENT_SECRET;
    const origin=env.LEET2GIT_EXTENSION_ORIGIN;
    const redirectUri=env.LEET2GIT_REDIRECT_URI;
    const extensionId=/^chrome-extension:\/\/([a-p]{32})$/.exec(origin)?.[1];
    if(!isClientId(clientId) || typeof clientSecret!=="string" || !/^[!-~]{1,512}$/.test(clientSecret)){
        throw new Error("Set the GitHub App Client ID and Client Secret in the backend environment.");
    }
    if(!extensionId || redirectUri!==`https://${extensionId}.chromiumapp.org/github`){
        throw new Error("Set the Chrome extension origin and its exact GitHub callback URL in the backend environment.");
    }
    return {clientId,clientSecret,origin,redirectUri};
}

function sendJson(response,status,data){
    response.writeHead(status,{
        "Content-Type":"application/json; charset=utf-8",
        "Cache-Control":"no-store",
        "Connection":"close"
    });
    response.end(JSON.stringify(data));
}

async function readBody(request){
    if(Number(request.headers["content-length"])>maxBodyBytes){
        return {tooLarge:true};
    }
    let size=0;
    const chunks=[];
    //leave the socket open long enough to send the size error
    for await(const chunk of request.iterator({destroyOnReturn:false})){
        size+=chunk.length;
        if(size>maxBodyBytes){
            return {tooLarge:true};
        }
        chunks.push(chunk);
    }
    return {data:JSON.parse(Buffer.concat(chunks).toString("utf8"))};
}

async function exchangeWithGitHub(response,{clientId,clientSecret,redirectUri},{code,codeVerifier}){
    const startedAt=Date.now();
    let token;
    try{
        const upstream=await fetch("https://github.com/login/oauth/access_token",{
            method:"POST",
            headers:{Accept:"application/json"},
            body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,redirect_uri:redirectUri,code,code_verifier:codeVerifier}),
            redirect:"error",
            signal:AbortSignal.timeout(8000)
        });
        if(!upstream.ok){
            await upstream.body?.cancel().catch(()=>{});
            return sendJson(response,502,{error:"GitHub token exchange failed."});
        }
        token=await upstream.json();
    }catch{
        return sendJson(response,502,{error:"GitHub token exchange failed."});
    }
    if(token?.error==="bad_verification_code"){
        return sendJson(response,422,{error:"GitHub rejected the authorization code."});
    }
    if(!token || Object.hasOwn(token,"error") || !isGitHubUserToken(token.access_token) ||
        typeof token.token_type!=="string" || token.token_type.toLowerCase()!=="bearer"){
        return sendJson(response,502,{error:"GitHub token exchange failed."});
    }
    const expiresIn=token.expires_in;
    if(!Number.isSafeInteger(expiresIn) || expiresIn<=0 || expiresIn>28800 || expiresIn*1000<=Date.now()-startedAt){
        return sendJson(response,502,{error:"GitHub did not return an expiring user access token."});
    }
    const expiresAt=startedAt+expiresIn*1000;
    return sendJson(response,200,{accessToken:token.access_token,expiresAt});
}

export function createAuthServer(env=process.env){
    const config=readConfig(env);
    let attempt;
    let exchanging=false;

    async function handleRequest(request,response){
        if(request.headers.host!==address.host || request.headers.origin!==config.origin){
            return sendJson(response,403,{error:"Request origin is not allowed."});
        }
        response.setHeader("Access-Control-Allow-Origin",config.origin);
        response.setHeader("Vary","Origin");
        const starting=request.url==="/github/start";
        if(!starting && request.url!=="/github/exchange"){
            return sendJson(response,404,{error:"Unknown authentication endpoint."});
        }
        if(request.method!=="POST"){
            response.setHeader("Allow","POST");
            return sendJson(response,405,{error:"Use POST for this endpoint."});
        }
        if(request.headers["content-type"]?.split(";",1)[0].trim().toLowerCase()!=="application/json"){
            return sendJson(response,415,{error:"Send an application/json request body."});
        }

        let body;
        try{
            body=await readBody(request);
        }catch{
            return sendJson(response,400,{error:"Invalid authentication request."});
        }
        if(body.tooLarge){
            return sendJson(response,413,{error:"Authentication request is too large."});
        }
        const data=body.data;
        if(data?.redirectUri!==config.redirectUri || !isOAuthValue(data.state)){
            return sendJson(response,400,{error:"Invalid authentication request."});
        }
        if(starting){
            if(Object.keys(data).length!==3 || !isOAuthValue(data.codeChallenge)){
                return sendJson(response,400,{error:"Invalid authentication request."});
            }
            if(exchanging){
                return sendJson(response,409,{error:"A GitHub token exchange is in progress."});
            }
            attempt={state:data.state,challenge:data.codeChallenge,expiresAt:Date.now()+authorizationLifetime};
            return sendJson(response,200,{clientId:config.clientId});
        }
        if(Object.keys(data).length!==4 || !isAuthorizationCode(data.code) || !isOAuthValue(data.codeVerifier)){
            return sendJson(response,400,{error:"Invalid authentication request."});
        }
        const challenge=await createPkceChallenge(data.codeVerifier);
        if(!attempt || Date.now()>=attempt.expiresAt || data.state!==attempt.state || challenge!==attempt.challenge){
            return sendJson(response,409,{error:"No matching GitHub authorization attempt."});
        }

        //consume the attempt before contacting GitHub so it cannot be replayed
        attempt=undefined;
        exchanging=true;
        try{
            await exchangeWithGitHub(response,config,data);
        }finally{
            exchanging=false;
        }
    }

    return createServer({headersTimeout:5000,requestTimeout:10000,connectionsCheckingInterval:1000},(request,response)=>{
        handleRequest(request,response).catch(()=>{
            if(!response.headersSent){
                sendJson(response,500,{error:"The local authentication backend could not complete this request."});
            }else{
                response.destroy();
            }
        });
    });
}

export function startAuthServer(env=process.env){
    try{
        const server=createAuthServer(env);
        server.once("error",(error)=>{
            const message=error.code==="EADDRINUSE"?`The Leet2Git backend address ${authBackendUrl} is already in use.`:
                "Could not start the Leet2Git backend on the loopback address.";
            console.error(message);
            process.exitCode=1;
        });
        server.listen(Number(address.port),address.hostname,()=>{
            console.log(`Leet2Git development backend listening at ${authBackendUrl}`);
        });
    }catch{
        console.error("Check the GitHub App Client ID, Client Secret, Chrome extension origin, and callback URL in the backend environment.");
        process.exitCode=1;
    }
}

if(import.meta.main){
    startAuthServer();
}
