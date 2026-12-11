import {authorizeGitHub,getGitHubUser,GitHubAuthError,isGitHubUser} from "../github/auth.js";
import {isGitHubUserToken} from "../github/oauth.js";
import {createRepository,listWritableRepositories,validateRepositoryCreation} from "../github/repositories.js";
import {
    clearGitHubSession,readGitHubSession,readSelectedRepository,restrictRepositoryStorage,
    restrictSessionStorage,saveGitHubSession,saveSelectedRepository
} from "../storage/storage.js";

const repositoryActions=["github.repositories","github.refreshRepositories","github.selectRepository","github.createRepository"];
const creationAccountChanged="Your GitHub account changed. Reopen the popup and refresh repositories.";
const creationOutcomeUnknown="The repository may already exist. Refresh repositories and check GitHub before trying to create it again.";
let storageReady;
let repositoryStorageReady;
let currentAction;
let creationPending=false;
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

async function checkCreationSession(session){
    const current=await readGitHubSession();
    if(current?.user?.id!==session.user.id || current.accessToken!==session.accessToken ||
        current.expiresAt!==session.expiresAt){
        verifiedAt=undefined;
        repositoryCache=undefined;
        return false;
    }
    if(session.expiresAt<=Date.now()){
        await forgetSession();
        throw new GitHubAuthError("Your GitHub session expired. Connect again.");
    }
    return true;
}

async function verifySession(session,creating=false){
    //reuse a recent identity check when the popup is reopened quickly
    if(!creating && verifiedAt!==undefined && Date.now()-verifiedAt<60000){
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
    if(creating && !await checkCreationSession(session)){
        return {state:"error",canDisconnect:true,message:creationAccountChanged};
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
    const repositories=await listWritableRepositories(session.accessToken);
    repositoryCache={accountId,repositories,expiresAt:Date.now()+60000};
    return repositories;
}

function creationError(error){
    if(error.rateLimited){
        return "GitHub rate limited repository creation. Try again later.";
    }
    if(error.nameConflict){
        return "A repository with that name already exists. Refresh repositories or choose a different name.";
    }
    if(error.status===403 || error.status===404){
        return "GitHub did not grant permission to create the repository. Check GitHub App access.";
    }
    if(error.status===400 || error.status===422 || error.status===451){
        return "GitHub rejected the repository details. Check the name and visibility and try again.";
    }
    return "GitHub could not create the repository. Try again.";
}

async function createForSession(session,{name,visibility}){
    if(!await checkCreationSession(session)){
        return {message:creationAccountChanged};
    }
    try{
        const {ownerId,...created}=await createRepository(session.accessToken,name,visibility);
        repositoryCache=undefined;
        if(ownerId!==session.user.id){
            return {message:creationOutcomeUnknown,refreshRequired:true};
        }
        return {created};
    }catch(error){
        if(error.outcomeUnknown){
            repositoryCache=undefined;
            return {message:creationOutcomeUnknown,refreshRequired:true};
        }
        if(!await checkCreationSession(session)){
            return {message:creationAccountChanged};
        }
        if(error.status===401){
            await forgetSession();
            throw new GitHubAuthError("Your GitHub session is no longer valid. Connect again.");
        }
        return {message:creationError(error)};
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
    const creation=operation.creation;
    if(creation && creation.accountId!==accountId){
        return {message:creationAccountChanged};
    }
    if(selection && selection.accountId!==accountId){
        return {message:"Your GitHub account changed. Refresh repositories before making a selection."};
    }
    const connection=await verifySession(session,!!creation);
    if(connection.state!=="connected"){
        return {connection};
    }
    operation.accountId=accountId;

    repositoryStorageReady??=restrictRepositoryStorage().catch((error)=>{
        repositoryStorageReady=undefined;
        throw error;
    });
    await repositoryStorageReady;
    const saved=await readSelectedRepository(accountId);
    if(creation){
        const result=await createForSession(session,creation);
        if(!result.created){
            return result;
        }
        operation.created=result.created;
        if(!await checkCreationSession(session)){
            return {...result,message:creationAccountChanged};
        }
    }

    let repositories;
    try{
        repositories=await loadRepositories(session,operation);
    }catch(error){
        if(creation && !await checkCreationSession(session)){
            return {created:operation.created,message:creationAccountChanged};
        }
        if(error.status===401){
            await forgetSession();
            throw new GitHubAuthError("Your GitHub session is no longer valid. Connect again.");
        }
        throw error;
    }
    if(creation && !await checkCreationSession(session)){
        return {created:operation.created,message:creationAccountChanged};
    }
    if(session.expiresAt<=Date.now()){
        await forgetSession();
        throw new GitHubAuthError("Your GitHub session expired. Connect again.");
    }

    const requestedId=operation.created?.id??selection?.repositoryId;
    const requested=requestedId===undefined?undefined:repositories.find(({id})=>id===requestedId);
    //match the saved ID against the eligible list before displaying or updating it
    const selected=requested ?? repositories.find(({id})=>id===saved?.id);
    if(selected && (!creation || requested) && (selected.id!==saved?.id || selected.owner!==saved.owner || selected.name!==saved.name ||
        selected.defaultBranch!==saved.defaultBranch)){
        await saveSelectedRepository(accountId,selected);
    }
    let message;
    if(!requested && creation){
        message="GitHub App write access is not available yet. Refresh repositories or manage GitHub App access, then select it.";
    }else if(!requested && selection){
        message="That repository is no longer available. Choose an available repository.";
    }
    const result={accountId,repositories,selected,selectionUnavailable:!!saved && !selected,message};
    return creation?{...result,created:operation.created}:result;
}

function runAction(action,input){
    const selection=action==="github.selectRepository"?input:undefined;
    const creation=action==="github.createRepository"?input:undefined;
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
        return currentAction.result.then(()=>runAction(action,input));
    }

    const operation={name:action,selection,creation,repositoryAction};
    const work=repositoryAction?updateRepositories(operation):updateConnection(action);
    operation.result=work.catch((error)=>{
        if(repositoryAction && !(error instanceof GitHubAuthError)){
            if(operation.created){
                return {created:operation.created,accountId:operation.accountId,
                    message:"Leet2Git could not verify access or save the selection. Refresh repositories and select it."};
            }
            if(creation){
                return {message:"Leet2Git could not prepare repository creation. Try again."};
            }
            const message=error.status===403 || error.status===429?
                "GitHub restricted repository listing. Check your installation access or try again shortly.":
                "Leet2Git could not load or save repositories. Try again.";
            return {message,accountId:operation.accountId};
        }
        lastError=error instanceof GitHubAuthError?error.message:"Leet2Git could not update the GitHub connection. Try again.";
        const status={state:"error",message:lastError};
        if(operation.created){
            return {created:operation.created,connection:status,
                message:"Reconnect to GitHub, then refresh repositories and select the new repository."};
        }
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
    if(action==="github.createRepository"){
        const {accountId,name,visibility}=message;
        if(!Number.isSafeInteger(accountId) || accountId<=0){
            return;
        }
        const validationError=validateRepositoryCreation(name,visibility);
        if(validationError){
            sendResponse({message:validationError});
            return;
        }
        if(creationPending){
            sendResponse({message:"A repository creation is already in progress."});
            return;
        }
        creationPending=true;
        runAction(action,{accountId,name,visibility}).finally(()=>{
            creationPending=false;
        }).then(sendResponse);
        return true;
    }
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
