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

export async function readAutomaticSyncPaused(accountId,repositoryId){
    const key=`githubAutomaticSyncPaused:${accountId}:${repositoryId}`;
    return (await chrome.storage.local.get(key))[key]===true;
}

export function saveAutomaticSyncPaused(accountId,repositoryId,paused){
    const key=`githubAutomaticSyncPaused:${accountId}:${repositoryId}`;
    return paused?chrome.storage.local.set({[key]:true}):chrome.storage.local.remove(key);
}

export async function readReadmeIndexSetting(accountId,repositoryId){
    const key=`githubReadmeIndex:${accountId}:${repositoryId}`;
    const stored=await chrome.storage.local.get(key);
    return stored[key]?.enabled===true?stored[key]:undefined;
}

export function saveReadmeIndexSetting(accountId,repositoryId,setting){
    const key=`githubReadmeIndex:${accountId}:${repositoryId}`;
    return setting?chrome.storage.local.set({[key]:setting}):chrome.storage.local.remove(key);
}

export async function readLearningNotesEnabled(accountId,repositoryId){
    const key=`githubLearningNotesEnabled:${accountId}:${repositoryId}`;
    return (await chrome.storage.local.get(key))[key]===true;
}

export function saveLearningNotesEnabled(accountId,repositoryId,enabled){
    const key=`githubLearningNotesEnabled:${accountId}:${repositoryId}`;
    return enabled?chrome.storage.local.set({[key]:true}):chrome.storage.local.remove(key);
}

export async function readPendingReferenceUpdate(repositoryId){
    const key=`githubSampleReferenceUpdate:${repositoryId}`;
    const stored=await chrome.storage.local.get(key);
    return stored[key];
}

export function savePendingReferenceUpdate(repositoryId,{branch,previousSha,commitSha,queueId,accountId,indexState,indexUpdated,indexWarning}){
    const pending={branch,previousSha,commitSha};
    if(typeof queueId==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(queueId)){
        pending.queueId=queueId;
    }
    if(Number.isSafeInteger(accountId) && accountId>0){
        pending.accountId=accountId;
    }
    if(indexState){
        pending.indexState=indexState;
    }
    if(indexUpdated){
        pending.indexUpdated=true;
    }
    if(indexWarning){
        pending.indexWarning=indexWarning;
    }
    return chrome.storage.local.set({[`githubSampleReferenceUpdate:${repositoryId}`]:pending});
}

export function clearPendingReferenceUpdate(repositoryId){
    return chrome.storage.local.remove(`githubSampleReferenceUpdate:${repositoryId}`);
}
