export const githubApiUrl="https://api.github.com";
const githubApiVersion="2026-03-10";

function milliseconds(seconds){
    if(typeof seconds==="string" && /^\d+$/.test(seconds)){
        const value=Number(seconds)*1000;
        if(Number.isSafeInteger(value)){
            return value;
        }
    }
}

function httpDate(value){
    const date=new Date(value??NaN);
    const time=date.getTime();
    if(Number.isFinite(time) && date.toUTCString()===value){
        return time;
    }
}

function retryAfter(headers){
    const value=headers.get("Retry-After");
    const delay=milliseconds(value);
    if(delay!==undefined){
        return {retryAfterMs:delay};
    }
    const retryAt=httpDate(value);
    return retryAt===undefined?{}:{retryAt};
}

export function retryTiming(response){
    const {status,headers}=response;
    if(status!==403 && status!==408 && status!==429 && status<500){
        return {};
    }
    const timing=retryAfter(headers);
    const remaining=headers.get("X-RateLimit-Remaining");
    if((status===403 || status===429) && (remaining==="0" || (status===429 && remaining===null))){
        const reset=milliseconds(headers.get("X-RateLimit-Reset"));
        if(reset!==undefined){
            timing.retryAt=Math.max(timing.retryAt??0,reset);
        }
    }
    const serverTime=httpDate(headers.get("Date"));
    const serverDelay=timing.retryAt-serverTime;
    if(Number.isSafeInteger(serverDelay) && serverDelay>0){
        //keep the server's minimum delay when the browser clock is ahead
        timing.retryAfterMs=Math.max(timing.retryAfterMs??0,serverDelay);
    }
    return timing;
}

export async function classifyRateLimit(response,data){
    const {status,headers}=response;
    if(status===429 || (status===403 && (headers.get("X-RateLimit-Remaining")==="0" || Object.keys(retryAfter(headers)).length))){
        return {rateLimited:true};
    }
    if(status===403){
        const body=data===undefined?await response.json():data;
        if(typeof body?.message==="string" && /\brate limit\b/i.test(body.message)){
            return {rateLimited:true};
        }
    }
}

function networkError(message){
    const error=new Error(message);
    error.code="network";
    return error;
}

export async function githubRequest(path,{method="GET",headers,body,cache,signal,redirect,includeHeaders=false,classifyError}={}){
    if(typeof path!=="string" || !/^\/(?![\\/])/.test(path) || /[\t\r\n]/.test(path)){
        throw new TypeError("GitHub API path must start with a single slash.");
    }

    let requestHeaders;
    try{
        requestHeaders=new Headers(headers);
    }catch{
        //keep invalid header values out of the error message
        throw new TypeError("GitHub API request headers are invalid.");
    }
    if(!requestHeaders.has("Accept")){
        requestHeaders.set("Accept","application/vnd.github+json");
    }
    if(!requestHeaders.has("X-GitHub-Api-Version")){
        requestHeaders.set("X-GitHub-Api-Version",githubApiVersion);
    }

    const request=new Request(`${githubApiUrl}${path}`,{method,headers:requestHeaders,body,cache,signal,redirect});
    let response;
    try{
        response=await fetch(request);
    }catch{
        throw networkError("Network error while contacting the GitHub API.");
    }
    if(!response.ok){
        const error=new Error(`GitHub API request failed with HTTP ${response.status}.`);
        error.status=response.status;
        Object.assign(error,retryTiming(response));
        if(classifyError){
            Object.assign(error,await classifyError(response).catch(()=>{}));
        }
        //release the response stream while keeping the HTTP error if cleanup fails
        await response.body?.cancel().catch(()=>{});
        throw error;
    }

    let responseBody;
    try{
        responseBody=await response.text();
    }catch{
        throw networkError("Network error while reading the GitHub API response.");
    }
    let data=null;
    if(responseBody!==""){
        try{
            data=JSON.parse(responseBody);
        }catch{
            throw new Error("GitHub API response contained invalid JSON.");
        }
    }
    return includeHeaders?{data,headers:response.headers,status:response.status}:data;
}

export async function getRepository(owner,repo){
    if(typeof owner!=="string" || !owner || /[^a-z0-9_-]/i.test(owner)){
        throw new TypeError("GitHub owner must contain only letters, numbers, hyphens, or underscores.");
    }
    if(typeof repo!=="string" || !repo || /[^a-z0-9._-]/i.test(repo) || repo==="." || repo===".."){
        throw new TypeError("GitHub repository name must be valid and non-empty.");
    }
    return githubRequest(`/repos/${owner}/${repo}`);
}
