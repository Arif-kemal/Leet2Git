const githubSessionKey="githubSession";

export function restrictSessionStorage(){
    return chrome.storage.session.setAccessLevel({accessLevel:"TRUSTED_CONTEXTS"});
}

export async function readGitHubSession(){
    const stored=await chrome.storage.session.get(githubSessionKey);
    return stored[githubSessionKey];
}

export function saveGitHubSession(session){
    return chrome.storage.session.set({[githubSessionKey]:session});
}

export function clearGitHubSession(){
    return chrome.storage.session.remove(githubSessionKey);
}

export function restrictRepositoryStorage(){
    return chrome.storage.local.setAccessLevel({accessLevel:"TRUSTED_CONTEXTS"});
}

export async function readSelectedRepository(accountId){
    const key=`githubRepository:${accountId}`;
    const stored=await chrome.storage.local.get(key);
    const selection=stored[key];
    return selection?.accountId===accountId?selection:undefined;
}

export function saveSelectedRepository(accountId,{id,owner,name,defaultBranch}){
    return chrome.storage.local.set({[`githubRepository:${accountId}`]:{accountId,id,owner,name,defaultBranch}});
}

export async function readPendingReferenceUpdate(repositoryId){
    const key=`githubSampleReferenceUpdate:${repositoryId}`;
    const stored=await chrome.storage.local.get(key);
    return stored[key];
}

export function savePendingReferenceUpdate(repositoryId,{branch,previousSha,commitSha}){
    return chrome.storage.local.set({[`githubSampleReferenceUpdate:${repositoryId}`]:{branch,previousSha,commitSha}});
}

export function clearPendingReferenceUpdate(repositoryId){
    return chrome.storage.local.remove(`githubSampleReferenceUpdate:${repositoryId}`);
}
