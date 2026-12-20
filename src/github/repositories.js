import {classifyRateLimit,githubApiUrl,githubRequest} from "./api.js";

export function repositoryVisibility({visibility,private:isPrivate}={}){
    if(typeof isPrivate!=="boolean"){
        return;
    }
    if(visibility==="internal"){
        return "internal";
    }
    const expected=isPrivate?"private":"public";
    return visibility===undefined || visibility===expected?expected:undefined;
}

export function isVisibility(value){
    return value==="private" || value==="public" || value==="internal";
}

function isRepositoryName(name){
    return typeof name==="string" && name.length>0 && name.length<=100 && !/[^a-z0-9._-]/i.test(name) &&
        name!=="." && name!==".." && !/\.(git|wiki)$/i.test(name);
}

export function validateRepositoryCreation(name,visibility){
    if(!isRepositoryName(name)){
        return "Enter a repository name with 1 to 100 letters, numbers, dots, hyphens, or underscores. Omit .git or .wiki at the end.";
    }
    if(visibility!=="public" && visibility!=="private"){
        return "Choose public or private repository visibility.";
    }
}

async function classifyCreationError(response){
    const {status}=response;
    if(status===409){
        return {nameConflict:true};
    }
    if(status===422){
        const data=await response.json();
        if(Array.isArray(data?.errors) && data.errors.some((error)=>error?.field==="name" &&
            (error.code==="already_exists" || (typeof error.message==="string" && /\balready exists\b/i.test(error.message))))){
            return {nameConflict:true};
        }
    }
    return classifyRateLimit(response);
}

export async function createRepository(accessToken,name,visibility){
    const validationError=validateRepositoryCreation(name,visibility);
    if(validationError){
        throw new TypeError(validationError);
    }

    const requestedPrivate=visibility==="private";
    let result;
    try{
        result=await githubRequest("/user/repos",{
            method:"POST",
            headers:{Authorization:`Bearer ${accessToken}`,"Content-Type":"application/json"},
            body:JSON.stringify({name,description:"Leet2Git synchronization destination.",private:requestedPrivate,auto_init:true}),
            cache:"no-store",
            signal:AbortSignal.timeout(20000),
            redirect:"error",
            includeHeaders:true,
            classifyError:classifyCreationError
        });
    }catch(error){
        //a lost or failed response can leave a real repository on GitHub
        if(error.status===undefined || error.status===408 || error.status>=500){
            error.outcomeUnknown=true;
        }
        throw error;
    }

    const {id,owner,name:createdName,default_branch:defaultBranch,private:isPrivate,visibility:createdVisibility}=result.data??{};
    if(result.status!==201 || !Number.isSafeInteger(id) || id<=0 || !Number.isSafeInteger(owner?.id) || owner.id<=0 ||
        typeof owner.login!=="string" || !owner.login || /[^a-z0-9_-]/i.test(owner.login) ||
        !isRepositoryName(createdName) || createdName.toLowerCase()!==name.toLowerCase() ||
        typeof defaultBranch!=="string" || !defaultBranch.trim() || isPrivate!==requestedPrivate ||
        (createdVisibility!==undefined && createdVisibility!==visibility)){
        const error=new Error("GitHub returned an invalid repository creation response.");
        error.outcomeUnknown=true;
        throw error;
    }
    return {id,owner:owner.login,ownerId:owner.id,name:createdName,defaultBranch,visibility};
}

async function* repositoryPages(path,key,options){
    let page=`${path}?per_page=100`;
    const requested=new Set();
    while(page){
        if(requested.has(page)){
            throw new Error("GitHub returned a repeated pagination link.");
        }
        requested.add(page);
        const {data,headers}=await githubRequest(page,options);
        if(!Array.isArray(data?.[key])){
            throw new Error("GitHub returned an invalid repository listing response.");
        }
        yield data[key];

        const next=headers.get("Link")?.match(/<([^>]+)>\s*;\s*rel="next"/i)?.[1];
        if(!next){
            return;
        }
        let url;
        try{
            url=new URL(next,`${githubApiUrl}${page}`);
        }catch{
            throw new Error("GitHub returned an invalid pagination link.");
        }
        //only follow pagination for the original GitHub API endpoint
        if(url.origin!==githubApiUrl || url.pathname!==path || url.username || url.password || url.hash){
            throw new Error("GitHub returned an invalid pagination link.");
        }
        page=`${url.pathname}${url.search}`;
    }
}

async function listInstallationRepositories(installationId,options){
    const repositories=[];
    const path=`/user/installations/${installationId}/repositories`;
    try{
        for await(const page of repositoryPages(path,"repositories",options)){
            for(const repository of page){
                if(repository?.permissions?.push!==true || repository.archived || repository.disabled ||
                    !Number.isSafeInteger(repository.id) || repository.id<=0){
                    continue;
                }
                const {id,owner,name,default_branch:defaultBranch}=repository;
                const visibility=repositoryVisibility(repository);
                if(typeof owner?.login!=="string" || !owner.login || typeof name!=="string" || !name ||
                    typeof defaultBranch!=="string" || !defaultBranch || !visibility){
                    continue;
                }
                repositories.push({id,owner:owner.login,name,defaultBranch,visibility});
            }
        }
    }catch(error){
        //an installation can be removed while its pages are loading
        if(error.status===404){
            return [];
        }
        throw error;
    }
    return repositories;
}

export async function listWritableRepositories(accessToken){
    const options={
        headers:{Authorization:`Bearer ${accessToken}`},
        cache:"no-store",redirect:"error",
        signal:AbortSignal.timeout(20000),
        includeHeaders:true,
        classifyError:classifyRateLimit
    };
    const installationIds=new Set();
    for await(const page of repositoryPages("/user/installations","installations",options)){
        for(const installation of page){
            if(installation?.permissions?.contents==="write" && installation.suspended_at==null &&
                Number.isSafeInteger(installation.id) && installation.id>0){
                installationIds.add(installation.id);
            }
        }
    }

    const repositories=new Map();
    for(const id of installationIds){
        for(const repository of await listInstallationRepositories(id,options)){
            repositories.set(repository.id,repository);
        }
    }
    return [...repositories.values()].sort((first,second)=>`${first.owner}/${first.name}`.localeCompare(`${second.owner}/${second.name}`));
}
