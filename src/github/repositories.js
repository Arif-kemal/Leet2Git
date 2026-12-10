import {githubApiUrl,githubRequest} from "./api.js";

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
                const {id,owner,name,default_branch:defaultBranch,private:isPrivate,visibility}=repository;
                if(typeof owner?.login!=="string" || !owner.login || typeof name!=="string" || !name ||
                    typeof defaultBranch!=="string" || !defaultBranch || typeof isPrivate!=="boolean"){
                    continue;
                }
                repositories.push({id,owner:owner.login,name,defaultBranch,visibility:visibility==="internal"?"internal":isPrivate?"private":"public"});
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
        cache:"no-store",
        signal:AbortSignal.timeout(20000),
        includeHeaders:true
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
