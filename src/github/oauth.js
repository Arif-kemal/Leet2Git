export const authBackendUrl="http://127.0.0.1:43127";
export const authorizationLifetime=5*60*1000;

function base64Url(bytes){
    return btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
}

export function randomOAuthValue(){
    return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function createPkceChallenge(verifier){
    const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier));
    return base64Url(new Uint8Array(hash));
}

export function isOAuthValue(value){
    return typeof value==="string" && value.length===43 && /^[A-Za-z0-9_-]+$/.test(value);
}

export function isAuthorizationCode(code){
    return typeof code==="string" && /^[A-Za-z0-9._~-]{1,512}$/.test(code);
}

export function isClientId(clientId){
    return typeof clientId==="string" && /^[A-Za-z0-9._-]{1,128}$/.test(clientId);
}

export function isGitHubUserToken(token){
    return typeof token==="string" && /^ghu_[A-Za-z0-9._~-]{1,4096}$/.test(token);
}
