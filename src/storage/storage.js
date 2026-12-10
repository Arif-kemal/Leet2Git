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
