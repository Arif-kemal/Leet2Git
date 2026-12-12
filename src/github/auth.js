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

async function postToBackend(path,data){
    let response;
    try{
        response=await fetch(`${authBackendUrl}${path}`,{
            method:"POST",
            headers:{"Content-Type":"application/json"},
            body:JSON.stringify(data),
            credentials:"omit",
            cache:"no-store",
            redirect:"error",
            signal:AbortSignal.timeout(12000)
        });
    }catch{
        throw new GitHubAuthError("The local authentication backend did not respond. Start it and try again.");
    }
    if(!response.ok){
        await response.body?.cancel().catch(()=>{});
        if(response.status===403 || (path==="/github/start" && response.status===400)){
            throw new GitHubAuthError("Check the extension origin and callback URL in the local backend settings, then try again.");
        }
        if(response.status===409){
            throw new GitHubAuthError("The GitHub sign-in attempt is no longer active. Try connecting again.");
        }
        if(response.status===422){
            throw new GitHubAuthError("GitHub rejected the authorization code. Try connecting again.");
        }
        throw new GitHubAuthError("GitHub sign-in could not finish. Check the local backend settings and try again.");
    }
    try{
        return await response.json();
    }catch{
        throw new GitHubAuthError("The local authentication backend returned an invalid response. Try again.");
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
    const start=await postToBackend("/github/start",{redirectUri,state,codeChallenge});
    signal?.throwIfAborted();
    if(!isClientId(start?.clientId)){
        throw new GitHubAuthError("The local authentication backend returned an invalid GitHub Client ID.");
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
    const exchange=await postToBackend("/github/exchange",{redirectUri,state,code,codeVerifier});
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
