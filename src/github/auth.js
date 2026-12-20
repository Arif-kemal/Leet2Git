import {classifyRateLimit,githubRequest} from "./api.js";
import {authBackendUrl,authorizationLifetime,createPkceChallenge,isAuthorizationCode,isClientId,isGitHubUserToken,randomOAuthValue} from "./oauth.js";

export class GitHubAuthError extends Error{}

export function readAuthorizationCode(callbackUrl,{redirectUri,state,expiresAt}){
    if(Date.now()>=expiresAt){
        throw new GitHubAuthError("GitHub sign-in expired. Try connecting again.");
    }
    if(!callbackUrl){
        throw new GitHubAuthError("GitHub sign-in was canceled. You can try again.");
    }
    if(typeof callbackUrl!=="string" || !callbackUrl.startsWith(`${redirectUri}?`) || /[#\s]/.test(callbackUrl)){
        throw new GitHubAuthError("GitHub returned an unexpected redirect. Try connecting again.");
    }
    const params=new URL(callbackUrl).searchParams;
    const states=params.getAll("state");
    if(states.length!==1 || states[0]!==state){
        throw new GitHubAuthError("GitHub authorization could not be verified. Try connecting again.");
    }
    if(params.has("error")){
        const message=params.get("error")==="access_denied"?"GitHub sign-in was canceled. You can try again.":"GitHub declined sign-in. Try connecting again.";
        throw new GitHubAuthError(message);
    }
    const codes=params.getAll("code");
    if(codes.length!==1 || !isAuthorizationCode(codes[0])){
        throw new GitHubAuthError("GitHub returned an invalid authorization code. Try connecting again.");
    }
    return codes[0];
}

const workerUrl="https://leet2git-auth.thequ07.workers.dev";

async function postToBackend(backend,path,data){
    const local=backend===authBackendUrl;
    let response;
    try{
        response=await fetch(`${backend}${path}`,{
            method:"POST",
            headers:{"Content-Type":"application/json"},
            body:JSON.stringify(data),
            credentials:"omit",
            cache:"no-store",
            redirect:"error",
            signal:AbortSignal.timeout(12000)
        });
    }catch{
        throw new GitHubAuthError(local?"The local authentication backend did not respond. Start it and try again.":
            "The sign-in service did not respond. Try again.");
    }
    if(!response.ok){
        await response.body?.cancel().catch(()=>{});
        if(response.status===403 || (path==="/github/start" && response.status===400)){
            throw new GitHubAuthError(local?"Check the extension origin and callback URL in the local backend settings, then try again.":
                "Check the registered extension ID and GitHub callback URL.");
        }
        if(response.status===409){
            throw new GitHubAuthError("The GitHub sign-in attempt is no longer active. Try connecting again.");
        }
        if(response.status===422){
            throw new GitHubAuthError("GitHub rejected the authorization code. Try connecting again.");
        }
        if(response.status===429){
            throw new GitHubAuthError("Too many sign-in requests. Try again in a minute.");
        }
        throw new GitHubAuthError(local?"GitHub sign-in could not finish. Check the local backend settings and try again.":
            "GitHub sign-in is unavailable. Try again later.");
    }
    try{
        return await response.json();
    }catch{
        throw new GitHubAuthError(local?"The local authentication backend returned an invalid response. Try again.":
            "The sign-in service returned an invalid response. Try again.");
    }
}

export function isGitHubUser(user){
    return Number.isSafeInteger(user?.id) && user.id>0 && typeof user.login==="string" && /^[A-Za-z0-9_-]{1,100}$/.test(user.login);
}

export async function getGitHubUser(accessToken){
    const user=await githubRequest("/user",{
        headers:{Authorization:`Bearer ${accessToken}`},
        cache:"no-store",redirect:"error",
        signal:AbortSignal.timeout(8000),
        classifyError:classifyRateLimit
    });
    if(!isGitHubUser(user)){
        throw new GitHubAuthError("GitHub returned an invalid account. Try connecting again.");
    }
    return {id:user.id,login:user.login};
}

export async function authorizeGitHub({interactive=true,signal}={}){
    signal?.throwIfAborted();
    const redirectUri=chrome.identity.getRedirectURL("github");
    const state=randomOAuthValue();
    const codeVerifier=randomOAuthValue();
    const codeChallenge=await createPkceChallenge(codeVerifier);
    signal?.throwIfAborted();
    const expiresAt=Date.now()+authorizationLifetime;
    //choose once so a failed exchange never sends the code to another backend
    const hosted=chrome.runtime?.getManifest?.().host_permissions?.includes(`${workerUrl}/*`);
    const backend=hosted?workerUrl:authBackendUrl;
    const start=await postToBackend(backend,"/github/start",{redirectUri,state,codeChallenge});
    signal?.throwIfAborted();
    if(hosted && (typeof start?.envelope!=="string" || !/^[1-9]\d{12}\.[0-9a-f]{64}$/.test(start.envelope))){
        throw new GitHubAuthError("The sign-in service returned an invalid attempt. Try again.");
    }
    if(!isClientId(start?.clientId)){
        throw new GitHubAuthError(hosted?"The sign-in service returned an invalid GitHub Client ID.":
            "The local authentication backend returned an invalid GitHub Client ID.");
    }

    const url=new URL("https://github.com/login/oauth/authorize");
    url.search=new URLSearchParams({
        client_id:start.clientId,
        redirect_uri:redirectUri,
        state,
        scope:"offline_access",
        code_challenge:codeChallenge,
        code_challenge_method:"S256"
    }).toString();
    let callbackUrl;
    const silentFailure="Chrome did not complete silent GitHub authorization. GitHub may require interaction, or the page may not have loaded.";
    try{
        callbackUrl=await chrome.identity.launchWebAuthFlow({url:url.href,interactive});
    }catch{
        throw new GitHubAuthError(interactive?"GitHub sign-in was canceled or interrupted. Try connecting again.":silentFailure);
    }
    signal?.throwIfAborted();
    if(!interactive && !callbackUrl){
        throw new GitHubAuthError(silentFailure);
    }
    const code=readAuthorizationCode(callbackUrl,{redirectUri,state,expiresAt});
    const attempt={redirectUri,state,code,codeVerifier};
    if(hosted){
        attempt.envelope=start.envelope;
    }
    const exchange=await postToBackend(backend,"/github/exchange",attempt);
    signal?.throwIfAborted();
    if(!isGitHubUserToken(exchange?.accessToken) || !Number.isSafeInteger(exchange.expiresAt) || exchange.expiresAt<=Date.now()){
        throw new GitHubAuthError("GitHub did not return a valid expiring token. Try connecting again.");
    }

    let user;
    try{
        user=await getGitHubUser(exchange.accessToken);
    }catch(error){
        if(error.status===401){
            throw new GitHubAuthError("GitHub rejected the access token. Try connecting again.");
        }
        throw new GitHubAuthError("Your GitHub account could not be verified. Try connecting again.");
    }
    signal?.throwIfAborted();
    if(exchange.expiresAt<=Date.now()){
        throw new GitHubAuthError("Your GitHub connection expired. Try connecting again.");
    }
    return {accessToken:exchange.accessToken,expiresAt:exchange.expiresAt,user};
}
