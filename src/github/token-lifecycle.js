import {readLimitedText} from "./limited-body.js";
import {retryTiming} from "./api.js";
import {isAuthorizationCode,isClientId,isGitHubUserToken,isOAuthValue} from "./oauth.js";

const tokenEndpoint="https://github.com/login/oauth/access_token";
const maxAccessLifetime=28800;
const maxRefreshLifetime=15897600;
const requestTimeout=8000;
const messages=Object.freeze({
    invalidClient:"GitHub App credentials could not be verified.",
    invalidCredentials:"A complete expiring credential pair is required.",
    refreshExpired:"The GitHub refresh token expired. Connect again.",
    refreshRejected:"GitHub rejected the refresh grant. Connect again.",
    authorizationDenied:"GitHub denied authorization. Connect again.",
    authorizationCodeRejected:"GitHub rejected the authorization code.",
    invalidRequest:"GitHub authorization details were invalid.",
    unsupportedGrant:"GitHub rejected the type of authorization request.",
    unverifiedAccount:"The GitHub account needs a verified email address.",
    invalidTokenResponse:"GitHub returned an invalid token response.",
    invalidExpiration:"GitHub did not return valid token expirations.",
    invalidRotation:"GitHub did not return a complete replacement credential pair.",
    unexpectedRedirect:"GitHub redirected the token request unexpectedly.",
    unexpectedResponse:"GitHub returned an unexpected response to the token request.",
    unauthorized:"GitHub did not authorize the token request.",
    forbidden:"GitHub refused the token request.",
    rateLimited:"GitHub rate limited the token request.",
    upstreamUnavailable:"GitHub could not complete the token request.",
    network:"The GitHub token response could not be received.",
    timeout:"The GitHub token request timed out.",
    canceled:"The GitHub token request was canceled."
});
const oauthErrors=new Map([
    ["bad_refresh_token","refreshRejected"],["access_denied","authorizationDenied"],
    ["incorrect_client_credentials","invalidClient"],["invalid_client","invalidClient"],
    ["bad_verification_code","authorizationCodeRejected"],["redirect_uri_mismatch","invalidRequest"],
    ["invalid_request","invalidRequest"],["unsupported_grant_type","unsupportedGrant"],
    ["unverified_user_email","unverifiedAccount"]
]);
const reauthorizationErrors=new Set(["refreshExpired","refreshRejected","authorizationDenied"]);

class GitHubTokenError extends Error{
    constructor(code,{phase="beforeDispatch",outcomeUnknown=false,retryable=false,timing}={}){
        super(messages[code]);
        this.name="GitHubTokenError";
        this.code=code;
        this.phase=phase;
        this.outcomeUnknown=outcomeUnknown;
        this.reauthorizationRequired=outcomeUnknown || reauthorizationErrors.has(code);
        this.retryable=retryable;
        Object.assign(this,timing);
    }
}

function timestamp(value){
    return Number.isSafeInteger(value) && value>=0;
}

function isGitHubRefreshToken(value){
    return typeof value==="string" && /^ghr_[A-Za-z0-9._~-]{1,4096}$/.test(value);
}

export function isGitHubAppCredentials(config){
    return isClientId(config?.clientId) && typeof config.clientSecret==="string" && /^[!-~]{1,512}$/.test(config.clientSecret);
}

export function isGitHubCredentialPair(pair){
    return isGitHubUserToken(pair?.accessToken) && isGitHubRefreshToken(pair.refreshToken) &&
        timestamp(pair.expiresAt) && pair.expiresAt>0 && timestamp(pair.refreshExpiresAt) && pair.refreshExpiresAt>pair.expiresAt;
}

function expiry(seconds,maximum,startedAt,receivedAt){
    if(!Number.isSafeInteger(seconds) || seconds<=0 || seconds>maximum){
        return;
    }
    const value=startedAt+seconds*1000;
    return timestamp(value) && value>receivedAt?value:undefined;
}

function afterDispatch(code,{rotating,definitive=false,timing}={}){
    return new GitHubTokenError(code,{phase:"afterDispatch",outcomeUnknown:rotating && !definitive,timing});
}

export function validateGitHubTokenResponse(data,startedAt,receivedAt,{rotating=true}={}){
    if(!data || typeof data!=="object" || Array.isArray(data) || Object.hasOwn(data,"error") ||
        !isGitHubUserToken(data.access_token) || !isGitHubRefreshToken(data.refresh_token) ||
        typeof data.token_type!=="string" || data.token_type.toLowerCase()!=="bearer"){
        throw afterDispatch("invalidTokenResponse",{rotating});
    }
    if(!timestamp(startedAt) || !timestamp(receivedAt) || receivedAt<startedAt){
        throw afterDispatch("invalidExpiration",{rotating});
    }
    const expiresAt=expiry(data.expires_in,maxAccessLifetime,startedAt,receivedAt);
    const refreshExpiresAt=expiry(data.refresh_token_expires_in,maxRefreshLifetime,startedAt,receivedAt);
    if(expiresAt===undefined || refreshExpiresAt===undefined || refreshExpiresAt<=expiresAt){
        throw afterDispatch("invalidExpiration",{rotating});
    }
    return Object.freeze({accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt,refreshExpiresAt});
}

function requireAppCredentials(config){
    if(!isGitHubAppCredentials(config)){
        throw new GitHubTokenError("invalidClient");
    }
    return {client_id:config.clientId,client_secret:config.clientSecret};
}

function discardBody(response){
    void response.body?.cancel().catch(()=>{});
}

function tokenHttpFailure(response){
    const {status}=response;
    if(response.redirected || response.type==="opaqueredirect" || (status>=300 && status<400)){
        return "unexpectedRedirect";
    }
    if(status===429){
        return "rateLimited";
    }
    if(status===408){
        return "timeout";
    }
    if(status>=500 && status<600){
        return "upstreamUnavailable";
    }
}

async function requestToken(body,{startedAt,now,rotating=false,signal,manualRedirect=false}){
    if(signal!==undefined && !(signal instanceof AbortSignal)){
        throw new GitHubTokenError("invalidRequest");
    }
    if(signal?.aborted){
        throw new GitHubTokenError("canceled",{retryable:true});
    }
    const timeout=AbortSignal.timeout(requestTimeout);
    const requestSignal=signal?AbortSignal.any([signal,timeout]):timeout;
    const transportFailure=()=>timeout.aborted?"timeout":signal?.aborted?"canceled":"network";
    let response;
    try{
        response=await fetch(tokenEndpoint,{method:"POST",headers:{Accept:"application/json"},body,
            credentials:"omit",cache:"no-store",redirect:rotating || manualRedirect?"manual":"error",signal:requestSignal});
    }catch{
        throw afterDispatch(transportFailure(),{rotating});
    }
    //a cooldown does not establish whether GitHub consumed the refresh token
    const timing=retryTiming(response);
    const httpFailure=tokenHttpFailure(response);
    const fail=(code)=>afterDispatch(code,{rotating,timing});
    if(httpFailure){
        discardBody(response);
        throw fail(httpFailure);
    }

    let data;
    const contentType=response.headers.get("Content-Type")?.split(";",1)[0].trim().toLowerCase();
    if(contentType==="application/json"){
        let text;
        try{
            text=await readLimitedText(response,32768);
        }catch{
            throw fail(transportFailure());
        }
        try{
            data=JSON.parse(text);
        }catch{
            //a non-JSON body cannot establish an OAuth rejection
        }
    }else{
        discardBody(response);
    }
    if(data && typeof data==="object" && Object.hasOwn(data,"error") &&
        !Object.hasOwn(data,"access_token") && !Object.hasOwn(data,"refresh_token") &&
        (response.status===200 || (response.status>=400 && response.status<500))){
        const code=data.error==="invalid_grant"?(rotating?"refreshRejected":"authorizationCodeRejected"):oauthErrors.get(data.error);
        if(code){
            throw afterDispatch(code,{rotating,definitive:true,timing});
        }
    }
    if(response.status!==200){
        if(response.status===403 && (response.headers.get("X-RateLimit-Remaining")==="0" || Object.keys(timing).length)){
            throw fail("rateLimited");
        }
        throw fail(response.status===401?"unauthorized":response.status===403?"forbidden":"unexpectedResponse");
    }
    return validateGitHubTokenResponse(data,startedAt,now(),{rotating});
}

export function exchangeGitHubAuthorizationCode(config,{code,codeVerifier},{now=Date.now,manualRedirect=false}={}){
    const app=requireAppCredentials(config);
    if(!isAuthorizationCode(code) || !isOAuthValue(codeVerifier) || typeof config.redirectUri!=="string" || !config.redirectUri){
        throw new GitHubTokenError("invalidRequest");
    }
    return requestToken(new URLSearchParams({...app,redirect_uri:config.redirectUri,code,code_verifier:codeVerifier}),{startedAt:now(),now,manualRedirect});
}

export async function refreshGitHubCredentials(config,credentials,{now=Date.now,signal}={}){
    const app=requireAppCredentials(config);
    const startedAt=now();
    if(!isGitHubCredentialPair(credentials) || !timestamp(startedAt)){
        throw new GitHubTokenError("invalidCredentials");
    }
    const {accessToken,refreshToken,refreshExpiresAt}=credentials;
    if(refreshExpiresAt<=startedAt){
        throw new GitHubTokenError("refreshExpired");
    }
    const pair=await requestToken(new URLSearchParams({...app,grant_type:"refresh_token",refresh_token:refreshToken}),
        {startedAt,now,rotating:true,signal});
    if(pair.accessToken===accessToken || pair.refreshToken===refreshToken){
        throw afterDispatch("invalidRotation",{rotating:true});
    }
    return pair;
}
