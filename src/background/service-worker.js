import {getSampleSubmission,sampleOptions} from "../../dev/submission-samples.js";
import {authorizeGitHub,getGitHubUser,GitHubAuthError,isGitHubUser} from "../github/auth.js";
import {isGitHubUserToken} from "../github/oauth.js";
import {createRepository,listWritableRepositories,validateRepositoryCreation} from "../github/repositories.js";
import {GitHubSyncError,synchronizeManagedSubmission,verifyReferenceUpdate} from "../github/synchronization.js";
import {
    clearGitHubSession,clearPendingReferenceUpdate,readGitHubSession,readPendingReferenceUpdate,readSelectedRepository,
    restrictRepositoryStorage,restrictSessionStorage,saveGitHubSession,savePendingReferenceUpdate,saveSelectedRepository
} from "../storage/storage.js";

const repositoryActions=["github.repositories","github.refreshRepositories","github.selectRepository","github.createRepository"];
const accountChanged="Your GitHub account changed. Reopen the popup and refresh repositories.";
const creationOutcomeUnknown="The repository may already exist. Refresh repositories and check GitHub before trying to create it again.";
const sampleRepository="Arif-kemal/Leet2Git-Creation-Test";
const syncSelectionChanged="The selected repository changed. Refresh repositories and select the test repository again.";
let storageReady;
let repositoryStorageReady;
let currentAction;
let creationPending=false;
let sampleSyncPending=false;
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

async function isCurrentSession(session){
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
    if(creating && !await isCurrentSession(session)){
        return {state:"error",canDisconnect:true,message:accountChanged};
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

async function prepareRepositoryStorage(){
    repositoryStorageReady??=restrictRepositoryStorage().catch((error)=>{
        repositoryStorageReady=undefined;
        throw error;
    });
    await repositoryStorageReady;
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
    if(!await isCurrentSession(session)){
        return {message:accountChanged};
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
        if(!await isCurrentSession(session)){
            return {message:accountChanged};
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
        return {message:accountChanged};
    }
    if(selection && selection.accountId!==accountId){
        return {message:"Your GitHub account changed. Refresh repositories before making a selection."};
    }
    const connection=await verifySession(session,!!creation);
    if(connection.state!=="connected"){
        return {connection};
    }
    operation.accountId=accountId;

    await prepareRepositoryStorage();
    const saved=await readSelectedRepository(accountId);
    if(creation){
        const result=await createForSession(session,creation);
        if(!result.created){
            return result;
        }
        operation.created=result.created;
        if(!await isCurrentSession(session)){
            return {...result,message:accountChanged};
        }
    }

    let repositories;
    try{
        repositories=await loadRepositories(session,operation);
    }catch(error){
        if(creation && !await isCurrentSession(session)){
            return {created:operation.created,message:accountChanged};
        }
        if(error.status===401){
            await forgetSession();
            throw new GitHubAuthError("Your GitHub session is no longer valid. Connect again.");
        }
        throw error;
    }
    if(creation && !await isCurrentSession(session)){
        return {created:operation.created,message:accountChanged};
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
    if(isSampleRepository(selected) && await sampleSyncEnabled()){
        result.sampleSyncOptions=sampleOptions;
    }
    return creation?{...result,created:operation.created}:result;
}

function isSampleRepository(repository){
    return `${repository?.owner}/${repository?.name}`.toLowerCase()===sampleRepository.toLowerCase();
}

async function sampleSyncEnabled(){
    const extension=await chrome.management?.getSelf().catch(()=>undefined);
    return extension?.installType==="development";
}

function sampleSyncError(error){
    if(error instanceof GitHubAuthError || error instanceof GitHubSyncError){
        return error.message;
    }
    if(error.rateLimited){
        return "GitHub rate limited synchronization. Try again later.";
    }
    if(error.status===401){
        return "Your GitHub session is no longer valid. Connect again.";
    }
    if(error.status===403 || error.status===404){
        return "GitHub denied repository access. Check your access and the GitHub App installation, then refresh repositories.";
    }
    if(error.status){
        return `GitHub could not synchronize the sample solution (HTTP ${error.status}). Try again later.`;
    }
    return "Leet2Git could not synchronize the sample solution. Check your connection and try again.";
}

function showSyncConnectionError(error){
    if(error instanceof GitHubAuthError){
        lastError=error.message;
        chrome.runtime.sendMessage("github.statusChanged").catch(()=>{});
    }
    throw error;
}

async function syncSample({accountId,repositoryId,submission}){
    if(!await sampleSyncEnabled()){
        return {status:"failed",message:"Sample synchronization is available in unpacked development installations only."};
    }
    await prepareSessionStorage();
    const session=await readValidSession().catch(showSyncConnectionError);
    if(!session){
        throw new GitHubAuthError("Connect GitHub before synchronizing.");
    }
    if(session.user.id!==accountId){
        throw new GitHubAuthError(accountChanged);
    }
    await prepareRepositoryStorage();
    const selected=await readSelectedRepository(accountId);
    if(selected?.id!==repositoryId || !isSampleRepository(selected)){
        return {status:"failed",message:`Select ${sampleRepository} before synchronizing the sample solution.`};
    }

    const {accessToken}=session;
    let recovering=false;
    let recorded=false;
    async function checkDestination(){
        const current=await readSelectedRepository(accountId);
        if(current?.id!==repositoryId || !isSampleRepository(current)){
            throw new GitHubAuthError(syncSelectionChanged);
        }
        if(!await isCurrentSession(session).catch(showSyncConnectionError)){
            throw new GitHubAuthError(accountChanged);
        }
    }
    try{
        const pending=await readPendingReferenceUpdate(repositoryId);
        recovering=pending!==undefined;
        const user=await getGitHubUser(accessToken);
        if(user.id!==accountId){
            throw new GitHubAuthError(accountChanged);
        }
        const repositories=await listWritableRepositories(accessToken);
        const repository=repositories.find(({id})=>id===repositoryId);
        await checkDestination();
        if(!isSampleRepository(repository)){
            repositoryCache=undefined;
            throw new GitHubAuthError("GitHub App write access to the selected test repository is unavailable. Check installation access and refresh repositories.");
        }

        if(recovering){
            const previous=await verifyReferenceUpdate({accessToken,repository,pending});
            await checkDestination();
            await clearPendingReferenceUpdate(repositoryId);
            return previous.state==="synced"?{status:"synced",commitSha:previous.commitSha,verifiedPrevious:true}:
                {status:"failed",message:"The previous commit is absent from the branch. Click Sync sample solution to try again."};
        }
        const result=await synchronizeManagedSubmission({
            accessToken,repository,submission,
            commitMessage:`Sync sample ${submission.problemTitle} (${submission.language}, ${submission.status})`,
            beforeWrite:checkDestination,
            recordReferenceUpdate:async(pending)=>{
                //save the expected commit before the branch update can leave this browser
                await savePendingReferenceUpdate(repositoryId,pending);
                recorded=true;
            }
        });
        if(recorded){
            await clearPendingReferenceUpdate(repositoryId).catch(()=>{});
        }
        return result.state==="synced"?{status:"synced",commitSha:result.commitSha}:{status:"unchanged"};
    }catch(error){
        if(recorded && !error.outcomeUnknown){
            await clearPendingReferenceUpdate(repositoryId).catch(()=>{});
        }
        if(error.status===401 && await isCurrentSession(session).catch(showSyncConnectionError)){
            await forgetSession();
            lastError=sampleSyncError(error);
            chrome.runtime.sendMessage("github.statusChanged").catch(()=>{});
        }
        if(error.outcomeUnknown){
            return {status:"uncertain",message:"GitHub may have updated the branch. Click Sync sample solution to check the previous attempt."};
        }
        if(recovering){
            return {status:"uncertain",message:`The previous update is still unverified. ${sampleSyncError(error)}`};
        }
        return {status:"failed",message:sampleSyncError(error)};
    }
}

function runAction(action,input){
    const selection=action==="github.selectRepository"?input:undefined;
    const creation=action==="github.createRepository"?input:undefined;
    const sampleSync=action==="github.syncSample";
    const repositoryAction=sampleSync || repositoryActions.includes(action);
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
    const work=sampleSync?syncSample(input):repositoryAction?updateRepositories(operation):updateConnection(action);
    operation.result=work.catch((error)=>{
        if(sampleSync){
            return {status:"failed",message:sampleSyncError(error)};
        }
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
    if(action==="github.syncSample"){
        const {accountId,repositoryId,sampleKey}=message;
        if(!Number.isSafeInteger(accountId) || accountId<=0 || !Number.isSafeInteger(repositoryId) || repositoryId<=0){
            return;
        }
        const submission=getSampleSubmission(sampleKey);
        if(!submission){
            sendResponse({status:"failed",message:"Choose an available development sample submission."});
            return;
        }
        if(sampleSyncPending){
            sendResponse({status:"failed",message:"A sample synchronization is already in progress."});
            return;
        }
        sampleSyncPending=true;
        runAction(action,{accountId,repositoryId,submission}).finally(()=>{
            sampleSyncPending=false;
        }).then(sendResponse);
        return true;
    }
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
