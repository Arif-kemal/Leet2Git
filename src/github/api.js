export const githubApiUrl="https://api.github.com";
const githubApiVersion="2026-03-10";

export async function classifyRateLimit(response,data){
    const {status,headers}=response;
    if(status===429 || (status===403 && (headers.get("X-RateLimit-Remaining")==="0" || headers.has("Retry-After")))){
        return {rateLimited:true};
    }
    if(status===403){
        const body=data===undefined?await response.json():data;
        if(typeof body?.message==="string" && /\brate limit\b/i.test(body.message)){
            return {rateLimited:true};
        }
    }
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
        throw new Error("Network error while contacting the GitHub API.");
    }
    if(!response.ok){
        const error=new Error(`GitHub API request failed with HTTP ${response.status}.`);
        error.status=response.status;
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
        throw new Error("Network error while reading the GitHub API response.");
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
