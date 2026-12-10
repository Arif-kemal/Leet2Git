import {authorizeGitHub,getGitHubUser,GitHubAuthError,isGitHubUser} from "../github/auth.js";
import {isGitHubUserToken} from "../github/oauth.js";
import {clearGitHubSession,readGitHubSession,restrictSessionStorage,saveGitHubSession} from "../storage/storage.js";

let storageReady;
let currentAction;
let verifiedAt;
let lastError;

function connected(user){
    return {state:"connected",username:user.login};
}

async function verifySession(session){
    //reuse a recent identity check when the popup is reopened quickly
    if(verifiedAt!==undefined && Date.now()-verifiedAt<60000){
        return connected(session.user);
    }
    let user;
    try{
        user=await getGitHubUser(session.accessToken);
    }catch(error){
        if(error.status!==401 && !(error instanceof GitHubAuthError)){
            return {state:"error",canDisconnect:true,message:"GitHub could not verify your session. Try again."};
        }
    }
    if(user?.id!==session.user.id || session.expiresAt<=Date.now()){
        await clearGitHubSession();
        verifiedAt=undefined;
        throw new GitHubAuthError("Your GitHub session is no longer valid. Connect again.");
    }
    if(user.login!==session.user.login){
        await saveGitHubSession({...session,user});
    }
    verifiedAt=Date.now();
    return connected(user);
}

async function updateConnection(action){
    storageReady??=restrictSessionStorage().catch((error)=>{
        storageReady=undefined;
        throw error;
    });
    await storageReady;
    if(action==="github.disconnect"){
        await clearGitHubSession();
        verifiedAt=undefined;
        return {state:"disconnected"};
    }

    let session=await readGitHubSession();
    if(session!==undefined && (!isGitHubUserToken(session?.accessToken) || !isGitHubUser(session.user) ||
        !Number.isSafeInteger(session.expiresAt) || session.expiresAt<=Date.now())){
        await clearGitHubSession();
        verifiedAt=undefined;
        session=undefined;
        if(action==="github.status"){
            throw new GitHubAuthError("Your GitHub session expired or became invalid. Connect again.");
        }
    }
    if(session){
        return verifySession(session);
    }
    if(action==="github.status"){
        return lastError?{state:"error",message:lastError}:{state:"disconnected"};
    }
    session=await authorizeGitHub();
    await saveGitHubSession(session);
    verifiedAt=Date.now();
    return connected(session.user);
}

function runAuthAction(action){
    if(currentAction){
        if(action==="github.status" && currentAction.name==="github.connect"){
            return Promise.resolve({state:"connecting"});
        }
        if(action===currentAction.name || action==="github.status"){
            return currentAction.result;
        }
        return currentAction.result.then(()=>runAuthAction(action));
    }

    const result=updateConnection(action).catch((error)=>{
        lastError=error instanceof GitHubAuthError?error.message:"Leet2Git could not update the GitHub connection. Try again.";
        return {state:"error",message:lastError};
    }).then((status)=>{
        if(status.state!=="error"){
            lastError=undefined;
        }
        currentAction=undefined;
        if(action!=="github.status"){
            chrome.runtime.sendMessage("github.statusChanged").catch(()=>{});
        }
        return status;
    });
    currentAction={name:action,result};
    return result;
}

chrome.runtime.onMessage.addListener((action,sender,sendResponse)=>{
    if(sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL("src/popup/popup.html") ||
        (sender.origin!==undefined && sender.origin!==`chrome-extension://${chrome.runtime.id}`) || sender.frameId>0){
        return;
    }
    if(action!=="github.status" && action!=="github.connect" && action!=="github.disconnect"){
        return;
    }
    runAuthAction(action).then(sendResponse);
    return true;
});
