import {authorizeGitHub,getGitHubUser,GitHubAuthError,isGitHubUser} from "../github/auth.js";
import {isGitHubUserToken} from "../github/oauth.js";
import {listWritableRepositories} from "../github/repositories.js";
import {
    clearGitHubSession,readGitHubSession,readSelectedRepository,restrictRepositoryStorage,
    restrictSessionStorage,saveGitHubSession,saveSelectedRepository
} from "../storage/storage.js";

const repositoryActions=["github.repositories","github.refreshRepositories","github.selectRepository"];
let storageReady;
let repositoryStorageReady;
let currentAction;
let verifiedAt;
let lastError;
let repositoryCache;

function connected(user){
    return {state:"connected",username:user.login};
}

function disconnected(){
    return lastError?{state:"error",message:lastError}:{state:"disconnected"};
}

async function forgetSession(){
    await clearGitHubSession();
    verifiedAt=undefined;
    repositoryCache=undefined;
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
        await forgetSession();
        throw new GitHubAuthError("Your GitHub session is no longer valid. Connect again.");
    }
    if(user.login!==session.user.login){
        await saveGitHubSession({...session,user});
    }
    verifiedAt=Date.now();
    return connected(user);
}

async function prepareSessionStorage(){
    storageReady??=restrictSessionStorage().catch((error)=>{
        storageReady=undefined;
        throw error;
    });
    await storageReady;
}

async function readValidSession(allowReconnect=false){
    const session=await readGitHubSession();
    if(session!==undefined && (!isGitHubUserToken(session?.accessToken) || !isGitHubUser(session.user) ||
        !Number.isSafeInteger(session.expiresAt) || session.expiresAt<=Date.now())){
        await forgetSession();
        if(!allowReconnect){
            throw new GitHubAuthError("Your GitHub session expired or became invalid. Connect again.");
        }
        return;
    }
    return session;
}

async function updateConnection(action){
    await prepareSessionStorage();
    if(action==="github.disconnect"){
        await forgetSession();
        return {state:"disconnected"};
    }

    const session=await readValidSession(action==="github.connect");
    if(session){
        return verifySession(session);
    }
    if(action==="github.status"){
        return disconnected();
    }
    const authorized=await authorizeGitHub();
    await saveGitHubSession(authorized);
    repositoryCache=undefined;
    verifiedAt=Date.now();
    return connected(authorized.user);
}

async function loadRepositories(session,operation){
    const accountId=session.user.id;
    if(operation.name!=="github.refreshRepositories" && repositoryCache?.accountId===accountId &&
        repositoryCache.expiresAt>Date.now()){
        operation.usedCache=true;
        return repositoryCache.repositories;
    }
    repositoryCache=undefined;
    try{
        const repositories=await listWritableRepositories(session.accessToken);
        repositoryCache={accountId,repositories,expiresAt:Date.now()+60000};
        return repositories;
    }catch(error){
        if(error.status===401){
            await forgetSession();
            throw new GitHubAuthError("Your GitHub session is no longer valid. Connect again.");
        }
        throw error;
    }
}

async function updateRepositories(operation){
    await prepareSessionStorage();
    const session=await readValidSession();
    if(!session){
        return {connection:disconnected()};
    }
    const accountId=session.user.id;
    const selection=operation.selection;
    if(selection && selection.accountId!==accountId){
        return {message:"Your GitHub account changed. Refresh repositories before making a selection."};
    }
    const connection=await verifySession(session);
    if(connection.state!=="connected"){
        return {connection};
    }

    repositoryStorageReady??=restrictRepositoryStorage().catch((error)=>{
        repositoryStorageReady=undefined;
        throw error;
    });
    await repositoryStorageReady;
    const saved=await readSelectedRepository(accountId);
    const repositories=await loadRepositories(session,operation);
    if(session.expiresAt<=Date.now()){
        await forgetSession();
        throw new GitHubAuthError("Your GitHub session expired. Connect again.");
    }

    const requested=selection && repositories.find(({id})=>id===selection.repositoryId);
    //match the saved ID against the eligible list before displaying or updating it
    const selected=requested ?? repositories.find(({id})=>id===saved?.id);
    if(selected && (selected.id!==saved?.id || selected.owner!==saved.owner || selected.name!==saved.name ||
        selected.defaultBranch!==saved.defaultBranch)){
        await saveSelectedRepository(accountId,selected);
    }
    const message=selection && !requested?"That repository is no longer available. Choose an available repository.":undefined;
    return {accountId,repositories,selected,selectionUnavailable:!!saved && !selected,message};
}

function runAction(action,selection){
    const repositoryAction=repositoryActions.includes(action);
    if(currentAction){
        if(action==="github.status" && currentAction.name==="github.connect"){
            return Promise.resolve({state:"connecting"});
        }
        const sameSelection=selection?.repositoryId===currentAction.selection?.repositoryId &&
            selection?.accountId===currentAction.selection?.accountId;
        if((action===currentAction.name && sameSelection) || (action==="github.status" && !currentAction.repositoryAction) ||
            (action==="github.repositories" && currentAction.name==="github.refreshRepositories")){
            return currentAction.result;
        }
        const pending=currentAction;
        if(action==="github.refreshRepositories" && pending.name==="github.repositories"){
            return pending.result.then((result)=>pending.usedCache?runAction(action):result);
        }
        return currentAction.result.then(()=>runAction(action,selection));
    }

    const operation={name:action,selection,repositoryAction};
    const work=repositoryAction?updateRepositories(operation):updateConnection(action);
    operation.result=work.catch((error)=>{
        if(repositoryAction && !(error instanceof GitHubAuthError)){
            const message=error.status===403 || error.status===429?
                "GitHub restricted repository listing. Check your installation access or try again shortly.":
                "Leet2Git could not load or save repositories. Try again.";
            return {message};
        }
        lastError=error instanceof GitHubAuthError?error.message:"Leet2Git could not update the GitHub connection. Try again.";
        const status={state:"error",message:lastError};
        return repositoryAction?{connection:status}:status;
    }).then((status)=>{
        if(!repositoryAction && status.state!=="error"){
            lastError=undefined;
        }
        currentAction=undefined;
        if((!repositoryAction && action!=="github.status") || (status.connection?.state==="error" && !status.connection.canDisconnect)){
            chrome.runtime.sendMessage("github.statusChanged").catch(()=>{});
        }
        return status;
    });
    currentAction=operation;
    return operation.result;
}

chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
    if(sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL("src/popup/popup.html") ||
        (sender.origin!==undefined && sender.origin!==`chrome-extension://${chrome.runtime.id}`) || sender.frameId>0){
        return;
    }
    const action=typeof message==="string"?message:message?.type;
    if(action==="github.selectRepository"){
        if(!Number.isSafeInteger(message.repositoryId) || message.repositoryId<=0 ||
            !Number.isSafeInteger(message.accountId) || message.accountId<=0){
            return;
        }
        runAction(action,{repositoryId:message.repositoryId,accountId:message.accountId}).then(sendResponse);
        return true;
    }
    if(action!=="github.status" && action!=="github.connect" && action!=="github.disconnect" && !repositoryActions.includes(action)){
        return;
    }
    if(typeof message!=="string"){
        return;
    }
    runAction(action).then(sendResponse);
    return true;
});
