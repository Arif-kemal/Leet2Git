import {getSampleSubmission,sampleOptions} from "../../dev/submission-samples.js";
import {closeFixtureSession,handleFixtureSession} from "../capture/fixture-sessions.js";
import {markCapturesQueued,readVerifiedCaptures,saveLeetCodeReadout} from "../capture/leetcode-session.js";
import {createLiveCapture} from "../capture/live-session.js";
import {captureSubmission} from "../capture/manual-capture.js";
import {authorizeGitHub,getGitHubUser,GitHubAuthError,isGitHubUser} from "../github/auth.js";
import {createGitObjectCache} from "../github/git-object-cache.js";
import {isGitHubUserToken} from "../github/oauth.js";
import {createRepository,isVisibility,listWritableRepositories,validateRepositoryCreation} from "../github/repositories.js";
import {getProblemNotesUrl} from "../github/synchronization.js";
import {sameQueueDestination,sameRepository,settleIndexState,synchronizeQueuedSubmission} from "./queued-submission.js";
import {createStatisticsRecorder} from "./statistics-recorder.js";
import {createSyncProcessor,syncQueueAlarm} from "./sync-processor.js";
import {
    beginGitHubDisconnect,clearGitHubRestoration,clearGitHubSession,finishGitHubDisconnect,markGitHubRestorationAttempt,
    readAutomaticSyncPaused,readCaptureSyncApproval,readGitHubRestoration,readGitHubRestorationAttempt,readGitHubSession,readLearningNotesEnabled,
    readReadmeIndexSetting,readSelectedRepository,restrictRepositoryStorage,restrictSessionStorage,saveCaptureSyncApproval,saveGitHubRestoration,
    saveGitHubSession,saveLearningNotesEnabled,saveReadmeIndexSetting,saveSelectedRepository
} from "../storage/storage.js";
import {enqueueSync,enqueueSyncBatch,readSyncQueue,SyncQueueError} from "../storage/sync-queue.js";

const repositoryActions=["github.repositories","github.refreshRepositories","github.selectRepository","github.createRepository"];
const accountChanged="Your GitHub account changed. Reopen the popup and refresh repositories.";
const accountMismatch="GitHub account mismatch. Please verify your account and try again.";
const reconnectRequired="Automatic GitHub session restoration stopped. Connect GitHub to try again.";
const disconnectUnconfirmed="Leet2Git could not confirm a lasting disconnect. Try disconnecting again.";
const creationOutcomeUnknown="The repository may already exist. Refresh repositories and check GitHub before trying to create it again.";
const sampleRepository="Arif-kemal/Leet2Git-Creation-Test";
const syncSelectionChanged="The selected repository changed. Select the original repository to continue.";
const captureDestinationChanged="The GitHub destination changed. Return to the original account and repository to sync.";
let storageReady;
let repositoryStorageReady;
let currentAction;
let authorization;
let restorationSetting;
let creationPending=false;
let verifiedAt;
let lastError;
let repositoryCache;
const objectCache=createGitObjectCache();
const statistics=createStatisticsRecorder();
const liveCapture=createLiveCapture(saveCapture,prepareCapture);

function queueChanged(){
    chrome.runtime.sendMessage("github.queueChanged").catch(()=>{});
}

const processor=createSyncProcessor({getScope:readQueueScope,notify:queueChanged,
    execute:(entry,pending)=>runAction("github.processSyncEntry",{entry,pending}),
    settle:(repositoryId,pending)=>runAction("github.settleSyncIndex",{repositoryId,pending})});

function connected(user){
    return {state:"connected",username:user.login};
}

function disconnected(){
    return lastError?{state:"error",message:lastError}:{state:"disconnected"};
}

async function forgetSession(){
    await clearGitHubSession();
    clearSessionCaches();
}

function clearSessionCaches(){
    verifiedAt=undefined;
    repositoryCache=undefined;
    objectCache.clear();
}

async function isCurrentSession(session){
    const current=await readGitHubSession();
    if(current?.user?.id!==session.user.id || current.accessToken!==session.accessToken ||
        current.expiresAt!==session.expiresAt){
        verifiedAt=undefined;
        repositoryCache=undefined;
        objectCache.clear();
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

async function getRestorationSetting(){
    restorationSetting??=prepareRepositoryStorage().then(readGitHubRestoration).catch((error)=>{
        restorationSetting=undefined;
        throw error;
    });
    return restorationSetting;
}

async function rememberRestorationSetting(setting){
    await prepareRepositoryStorage();
    restorationSetting=undefined;
    if(setting){
        await saveGitHubRestoration(setting);
    }else{
        await clearGitHubRestoration();
    }
    restorationSetting=Promise.resolve(setting);
}

async function setSessionRestoration({enabled,username}){
    await prepareSessionStorage();
    const session=await readValidSession();
    const setting=await getRestorationSetting();
    if(!session || session.user.login!==username || setting?.accountId!==session.user.id){
        return {message:"Connect GitHub again before changing automatic restoration."};
    }
    await rememberRestorationSetting({accountId:setting.accountId,enabled});
    return {restorationEnabled:enabled};
}

function startAuthorization(options){
    authorization=authorizeGitHub(options).finally(()=>{authorization=undefined;});
    return authorization;
}

async function waitForAuthorization(work,signal){
    let abort;
    const canceled=new Promise((resolve,reject)=>{
        abort=()=>reject(signal.reason);
        if(signal.aborted){
            abort();
        }else{
            signal.addEventListener("abort",abort,{once:true});
        }
    });
    try{
        return await Promise.race([work,canceled]);
    }finally{
        signal.removeEventListener("abort",abort);
    }
}

async function installSession(session,operation,interactive=false){
    const {signal}=operation.controller;
    signal.throwIfAborted();
    if(session.expiresAt<=Date.now()){
        throw new GitHubAuthError("Your GitHub connection expired. Try connecting again.");
    }
    await saveGitHubSession(session,interactive);
    if(signal.aborted){
        await forgetSession();
        signal.throwIfAborted();
    }
    clearSessionCaches();
    verifiedAt=Date.now();
    operation.authenticatedAccountId=session.user.id;
}

function reconnectStatus(message){
    return {state:"error",canDisconnect:true,canReconnect:true,message};
}

async function restoreSession(operation,previousError){
    const {signal}=operation.controller;
    const setting=await getRestorationSetting();
    if(authorization || signal.aborted){
        return disconnected();
    }
    const attempted=setting?await readGitHubRestorationAttempt():undefined;
    if(attempted==="disconnecting"){
        return reconnectStatus(disconnectUnconfirmed);
    }
    if(!setting?.enabled){
        if(previousError){
            throw previousError;
        }
        return disconnected();
    }
    operation.restoring=true;
    if(attempted!==undefined && attempted!==false){
        return reconnectStatus(lastError??reconnectRequired);
    }
    //consume the attempt before contacting the backend so a stopped worker cannot replay it
    signal.throwIfAborted();
    const attemptId=crypto.randomUUID();
    await markGitHubRestorationAttempt(attemptId);
    signal.throwIfAborted();
    chrome.runtime.sendMessage("github.restoringSession").catch(()=>{});
    const session=await waitForAuthorization(startAuthorization({interactive:false,signal}),signal);
    if(session.user.id!==setting.accountId){
        throw new GitHubAuthError(accountMismatch);
    }
    const [current,activeSession,activeAttempt]=await Promise.all([
        readGitHubRestoration(),readGitHubSession(),readGitHubRestorationAttempt()
    ]);
    if(current?.accountId!==setting.accountId || !current.enabled || activeSession || activeAttempt!==attemptId){
        return disconnected();
    }
    await installSession(session,operation);
    return {...connected(session.user),restorationEnabled:true};
}

async function updateConnection(operation){
    const {name:action,controller}=operation;
    await prepareSessionStorage();
    if(action==="github.disconnect"){
        await beginGitHubDisconnect();
        clearSessionCaches();
        await rememberRestorationSetting();
        await finishGitHubDisconnect();
        return {state:"disconnected"};
    }

    const interactive=action==="github.connect";
    let previousError;
    try{
        const session=await readValidSession(interactive);
        if(session){
            const status=await verifySession(session);
            if(status.state!=="connected"){
                return status;
            }
            const setting=await getRestorationSetting().catch(()=>undefined);
            if(interactive && !controller.signal.aborted){
                operation.authenticatedAccountId=session.user.id;
            }
            return setting?.accountId===session.user.id?{...status,restorationEnabled:setting.enabled}:status;
        }
    }catch(error){
        if(interactive || !(error instanceof GitHubAuthError)){
            throw error;
        }
        previousError=error;
    }
    if(!interactive){
        return restoreSession(operation,previousError);
    }
    const {signal}=controller;
    if(authorization){
        //allow the backend's single active attempt to finish before starting another
        await waitForAuthorization(authorization.catch(()=>{}),signal);
    }
    signal.throwIfAborted();
    const authorized=await waitForAuthorization(startAuthorization({signal}),signal);
    const previous=await getRestorationSetting();
    signal.throwIfAborted();
    const enabled=previous?.accountId===authorized.user.id && previous.enabled;
    await rememberRestorationSetting({accountId:authorized.user.id,enabled});
    await installSession(authorized,operation,true);
    return {...connected(authorized.user),restorationEnabled:enabled};
}

async function testSilentAuthorization(expectedAccountId){
    if(!await isDevelopmentInstallation()){
        return {state:"unavailable",message:"Silent authorization testing is available in unpacked development installations only."};
    }
    if(authorization || ["github.connect","github.status","github.disconnect"].includes(currentAction?.name)){
        return {state:"busy",message:"Wait for the current GitHub authorization to finish."};
    }
    //keep the probe result separate from the connection and queue
    return startAuthorization({interactive:false}).then(({user})=>{
        if(user.id!==expectedAccountId){
            return {state:"accountMismatch",message:accountMismatch};
        }
        return {state:"authorized",message:`Silent authorization succeeded for ${user.login}. The probe discarded the token.`};
    },(error)=>({state:"failed",message:error instanceof GitHubAuthError?error.message:"The silent authorization test could not finish."}));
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
    //only approve the destination shown on the button click, never a fallback or refresh
    const syncDestination=(selection??creation)?.syncDestination;
    const approveSync=!!requested && syncDestination!==undefined;
    if(approveSync){
        const {owner,name,visibility}=requested;
        if(!isVisibility(visibility) || syncDestination!==`${owner}/${name} (${visibility})`){
            return {created:operation.created,message:"The repository changed. Refresh repositories and check its visibility before selecting it."};
        }
        if(!await isCurrentSession(session)){
            return {created:operation.created,message:accountChanged};
        }
    }
    const selected=requested ?? repositories.find(({id})=>id===saved?.id);
    if(selected && (!creation || requested) && (approveSync || selected.id!==saved?.id || selected.owner!==saved.owner || selected.name!==saved.name ||
        selected.defaultBranch!==saved.defaultBranch || selected.visibility!==saved.visibility)){
        await saveSelectedRepository(accountId,selected,approveSync);
    }
    let message;
    if(!requested && creation){
        message="GitHub App write access is not available yet. Refresh repositories or manage GitHub App access, then select it.";
    }else if(!requested && selection){
        message="That repository is no longer available. Choose an available repository.";
    }
    const result={accountId,repositories,selected,selectionUnavailable:!!saved && !selected,message};
    if(selected){
        result.captureApproved=approveSync || await captureSyncApproved({accountId,repository:selected});
        result.readmeIndexEnabled=!!await readReadmeIndexSetting(accountId,selected.id);
        result.realStatisticsEnabled=await statistics.enabled(accountId,false).catch(()=>undefined);
    }
    if(isSampleRepository(selected) && await isDevelopmentInstallation()){
        result.sampleSyncOptions=sampleOptions;
        result.learningNotesEnabled=await readLearningNotesEnabled(accountId,selected.id);
        result.statisticsEnabled=await statistics.enabled(accountId,true).catch(()=>undefined);
    }
    return creation?{...result,created:operation.created}:result;
}

async function setReadmeIndex({accountId,repositoryId,enabled}){
    await prepareSessionStorage();
    const session=await readValidSession().catch(showConnectionError);
    if(!session || session.user.id!==accountId){
        return {message:"Check your GitHub connection and reopen the popup before changing README indexing."};
    }
    await prepareRepositoryStorage();
    const selected=await readSelectedRepository(accountId);
    if(selected?.id!==repositoryId){
        return {message:"The selected repository changed. Refresh repositories before changing README indexing."};
    }
    const current=await readReadmeIndexSetting(accountId,repositoryId);
    if(!await isCurrentSession(session).catch(showConnectionError)){
        return {message:accountChanged};
    }
    if(enabled!==!!current){
        const setting=enabled?{enabled:true,approvalId:crypto.randomUUID()}:undefined;
        await saveReadmeIndexSetting(accountId,repositoryId,setting);
    }
    return {readmeIndexEnabled:enabled};
}

async function setLearningNotes({accountId,repositoryId,enabled}){
    if(!await isDevelopmentInstallation()){
        return {message:"Sample notes are available in unpacked development installations only."};
    }
    await prepareSessionStorage();
    const session=await readValidSession();
    if(!session || session.user.id!==accountId){
        return {message:"Check your GitHub connection and reopen the popup before changing learning notes."};
    }
    await prepareRepositoryStorage();
    const selected=await readSelectedRepository(accountId);
    if(selected?.id!==repositoryId || !isSampleRepository(selected)){
        return {message:"Select the development test repository before changing learning notes."};
    }
    if(!await isCurrentSession(session)){
        return {message:accountChanged};
    }
    await saveLearningNotesEnabled(accountId,repositoryId,enabled);
    return {learningNotesEnabled:enabled};
}

function isSampleRepository(repository){
    return `${repository?.owner}/${repository?.name}`.toLowerCase()===sampleRepository.toLowerCase();
}

async function isDevelopmentInstallation(){
    const extension=await chrome.management?.getSelf().catch(()=>undefined);
    return extension?.installType==="development";
}

function showConnectionError(error){
    if(error instanceof GitHubAuthError){
        lastError=error.message;
        chrome.runtime.sendMessage("github.statusChanged").catch(()=>{});
    }
    throw error;
}

async function readQueueScope(){
    await prepareSessionStorage();
    await prepareRepositoryStorage();
    const session=await readGitHubSession();
    if(!isGitHubUserToken(session?.accessToken) || !isGitHubUser(session.user) ||
        !Number.isSafeInteger(session.expiresAt) || session.expiresAt<=Date.now()){
        return {canProcess:false};
    }
    const accountId=session.user.id;
    const repository=await readSelectedRepository(accountId);
    return {accountId,repository,session,canProcess:!!repository,
        canProcessSamples:isSampleRepository(repository) && await isDevelopmentInstallation()};
}

async function submissionStatistics({accountId,repositoryId,enabled,isSample}){
    const scope=await readQueueScope();
    if(!scope.canProcess || (isSample && !scope.canProcessSamples) || scope.accountId!==accountId ||
        scope.repository.id!==repositoryId || !await isCurrentSession(scope.session)){
        const destination=isSample?"the development test repository":"a repository";
        return {message:`Connect GitHub and select ${destination} to use local statistics.`};
    }
    if(enabled!==undefined){
        await statistics.setEnabled(accountId,isSample,enabled);
        return {statisticsEnabled:enabled};
    }
    const result=await statistics.snapshot(accountId,isSample);
    const selected=await readSelectedRepository(accountId);
    if(!sameQueueDestination(scope,{accountId,repository:selected}) || !await isCurrentSession(scope.session)){
        return {message:"Your GitHub account or repository selection changed. Reopen local statistics."};
    }
    return result;
}

function queueAdmissionFailure(error){
    return {status:"failed",message:error instanceof SyncQueueError || error instanceof GitHubAuthError?error.message:
        "Leet2Git could not save the submission to the synchronization queue."};
}

async function enqueueSample({accountId,repositoryId,submission}){
    if(!await isDevelopmentInstallation()){
        return {status:"failed",message:"Sample synchronization is available in unpacked development installations only."};
    }
    await prepareSessionStorage();
    const session=await readValidSession().catch(showConnectionError);
    if(!session){
        throw new GitHubAuthError("Connect GitHub before synchronizing.");
    }
    if(session.user.id!==accountId){
        throw new GitHubAuthError(accountChanged);
    }
    await prepareRepositoryStorage();
    const repository=await readSelectedRepository(accountId);
    if(repository?.id!==repositoryId || !isSampleRepository(repository)){
        return {status:"failed",message:`Select ${sampleRepository} before synchronizing the sample solution.`};
    }
    if(!await isCurrentSession(session).catch(showConnectionError)){
        throw new GitHubAuthError(accountChanged);
    }
    //stage the observation alongside queue admission so either operation can succeed independently
    const observation=statistics.observe(accountId,submission);
    const result=await enqueueVerifiedSample({accountId,repository,submission}).catch(queueAdmissionFailure);
    const statisticsWarning=await observation;
    return statisticsWarning?{...result,statisticsWarning}:result;
}

async function enqueueVerifiedSample({accountId,repository,submission}){
    const {entry,added}=await enqueueSync({accountId,repository,submission});
    if(!added){
        return {status:"queued",message:"This submission is already queued."};
    }
    queueChanged();
    if(await readAutomaticSyncPaused(accountId,repository.id)){
        return {status:"queued",message:"Automatic synchronization is paused. The submission is saved."};
    }
    return processor.wake(entry.id);
}

async function captureSyncApproved(scope){
    return sameQueueDestination(await readCaptureSyncApproval(scope.accountId,scope.repository.id),scope);
}

async function checkCaptureDestination(scope){
    const repository=await readSelectedRepository(scope.accountId);
    if(!sameQueueDestination(scope,{accountId:scope.accountId,repository}) || !await isCurrentSession(scope.session)){
        throw new SyncQueueError("destinationChanged",captureDestinationChanged);
    }
}

async function enqueueCaptures(scope,submissions,source){
    const {accountId,repository}=scope;
    //the selection can change while another queue update finishes
    const entries=await enqueueSyncBatch({accountId,repository,submissions},()=>checkCaptureDestination(scope));
    await markCapturesQueued(source).catch(()=>{});
    const added=entries.filter(({added})=>added).length;
    if(!added){
        return {status:"queued",message:"The verified submissions are already queued."};
    }
    queueChanged();
    const paused=await readAutomaticSyncPaused(accountId,repository.id).catch(()=>false);
    if(!paused){
        void processor.wake();
    }
    const destination=`${repository.owner}/${repository.name}`;
    return {status:"queued",message:`${added} ${added===1?"submission queued":"submissions queued"} for ${destination}.${
        paused?" Automatic synchronization is paused.":""}`};
}

async function prepareCapture(){
    //only an explicit capture gesture can start the existing opt-in restoration flow
    try{
        if(!(await readQueueScope()).session && (await getRestorationSetting())?.enabled){
            await runAction("github.status");
        }
    }catch{
        //local capture still works when the auth backend is unavailable
    }
}

async function saveManualCapture(...args){
    await prepareCapture();
    return saveCapture(...args);
}

async function saveCapture(tabId,problemSlug,submissionId,readout,details=false){
    const scope=readout.attempt || readout.problem || details?await readQueueScope().catch(()=>({})):{};
    const {accountId,repository}=scope;
    const destination={accountId,repository:repository && {id:repository.id,owner:repository.owner,name:repository.name,visibility:repository.visibility}};
    const {result,badge,submissions,syncById}=await saveLeetCodeReadout(tabId,problemSlug,submissionId,readout,{destination,details});
    if(submissions.length){
        const {sync,syncMessage}=await prepareCaptureSync(scope,submissions,syncById,{tabId,problemSlug})
            .catch(()=>({syncMessage:"Synchronization is unavailable. Try again."}));
        result.sync=sync;
        result.syncMessage=[result.syncMessage,syncMessage].filter(Boolean).join(" ");
    }else if(readout.problem && !readout.message && !readout.attempt && !scope.session && !badge.count){
        result.syncMessage="Local capture is ready. Connect GitHub before submitting to sync future attempts.";
    }
    return {result,badge};
}

async function prepareCaptureSync(scope,submissions,syncById,source){
    if(!scope.session || !await isCurrentSession(scope.session)){
        return {syncMessage:"Connect GitHub before capturing submissions to sync them."};
    }
    const observed=submissions.filter(({submissionId})=>syncById?.[submissionId]?.accountId===scope.accountId);
    const observation=Promise.all(observed.map((submission)=>statistics.observe(scope.accountId,submission)));
    const eligible=observed.filter(({submissionId})=>{
        const original=syncById[submissionId];
        return !original.queued && sameRepository(original,scope);
    });
    let sync;
    let syncMessage;
    if(eligible.length){
        const {accountId,repository:{id,owner,name,visibility}}=scope;
        if(!isVisibility(visibility)){
            await observation;
            return {syncMessage:"Refresh repositories to check visibility, then open capture details again."};
        }
        const batch={...source,submissionIds:eligible.map(({submissionId})=>submissionId)};
        const sameAudience=eligible.every(({submissionId})=>sameQueueDestination(syncById[submissionId],scope));
        if(sameAudience && await captureSyncApproved(scope)){
            const result=await enqueueCaptures(scope,eligible,batch).catch(queueAdmissionFailure);
            syncMessage=result.message;
        }else{
            sync={destination:{accountId,repository:{id,owner,name,visibility}},source:batch};
        }
    }else if(!scope.repository){
        syncMessage="Select a GitHub repository before capturing submissions to sync them.";
    }
    const warnings=await observation;
    return {sync,syncMessage:[syncMessage,...new Set(warnings)].filter(Boolean).join(" ")};
}

const confirmingCaptures=new Set();

async function confirmCaptureSync(key){
    if(confirmingCaptures.has(key)){
        return {status:"failed",message:"This confirmation is already in progress."};
    }
    confirmingCaptures.add(key);
    try{
        await prepareSessionStorage();
        const preview=(await chrome.storage.session.get(key))[key]?.sync;
        if(!preview?.source?.submissionIds?.length){
            return {status:"failed",message:"This confirmation expired. Press Alt+G to preview the submission again."};
        }
        const scope=await readQueueScope();
        if(!sameQueueDestination(preview.destination,scope)){
            return {status:"failed",message:captureDestinationChanged};
        }
        const submissions=await readVerifiedCaptures(preview.source,(destination)=>sameRepository(destination,scope));
        if(submissions.length!==preview.source.submissionIds.length){
            return {status:"failed",message:"The captured results changed. Open capture details again to review them."};
        }
        await checkCaptureDestination(scope);
        await saveCaptureSyncApproval(scope.accountId,scope.repository);
        const result=await enqueueCaptures(scope,submissions,preview.source);
        await chrome.storage.session.remove(key).catch(()=>{});
        return result;
    }finally{
        confirmingCaptures.delete(key);
    }
}

async function openSampleNotes({accountId,repositoryId,defaultBranch,submission}){
    if(!await isDevelopmentInstallation()){
        return {status:"failed",message:"Sample notes are available in unpacked development installations only."};
    }
    await prepareSessionStorage();
    const session=await readValidSession();
    if(!session || session.user.id!==accountId){
        throw new GitHubAuthError("Check your GitHub connection and reopen the popup before opening notes.");
    }
    await prepareRepositoryStorage();
    const selected=await readSelectedRepository(accountId);
    const selectionChanged="Select the development test repository and refresh repositories before opening notes.";
    if(!isSampleRepository(selected) || selected.id!==repositoryId || selected.defaultBranch!==defaultBranch){
        return {status:"failed",message:selectionChanged};
    }
    if(!await readLearningNotesEnabled(accountId,repositoryId)){
        return {status:"failed",message:"Enable learning notes before opening problem notes."};
    }
    const user=await getGitHubUser(session.accessToken);
    if(user.id!==accountId){
        throw new GitHubAuthError(accountChanged);
    }
    const repositories=await listWritableRepositories(session.accessToken);
    const repository=repositories.find(({id})=>id===repositoryId);
    const matchesSelection=(repository)=>sameQueueDestination({accountId,repository:selected},{accountId,repository}) &&
        repository.defaultBranch===defaultBranch;
    if(!matchesSelection(repository)){
        return {status:"failed",message:"GitHub could not verify access to the selected repository and branch. Refresh repositories and try again."};
    }
    const url=await getProblemNotesUrl({accessToken:session.accessToken,repository,problem:submission,
        objectCache:objectCache.scope(accountId,repositoryId)});
    if(!matchesSelection(await readSelectedRepository(accountId))){
        return {status:"failed",message:selectionChanged};
    }
    if(!await isCurrentSession(session)){
        throw new GitHubAuthError(accountChanged);
    }
    await chrome.tabs.create({url});
    return {status:"opened"};
}

async function executeSyncEntry({entry,pending}){
    const scope=await readQueueScope();
    if(scope.accountId!==entry.accountId){
        throw new GitHubAuthError(accountChanged);
    }
    function destinationChanged(){
        return Object.assign(new Error(syncSelectionChanged),{code:"destinationChanged"});
    }
    //a queue entry carries its own approved visibility, independent of later captures
    if(!scope.canProcess || !sameRepository(entry,scope) || (entry.submission.isSample?!scope.canProcessSamples:
        !sameRepository(await readCaptureSyncApproval(scope.accountId,scope.repository.id),scope))){
        throw destinationChanged();
    }
    function checkVisibility(repository){
        if(!pending && !sameQueueDestination(entry,{accountId:entry.accountId,repository})){
            throw Object.assign(new Error("Review the repository visibility."),{code:"visibilityChanged"});
        }
    }
    checkVisibility(scope.repository);
    const {session}=scope;
    try{
        return await synchronizeQueuedSubmission({entry,pending,session,objectCache,
            checkDestination:async()=>{
                const repository=await readSelectedRepository(entry.accountId);
                if(!sameRepository(entry,{accountId:entry.accountId,repository})){
                    throw destinationChanged();
                }
                checkVisibility(repository);
                if(!await isCurrentSession(session).catch(showConnectionError)){
                    throw new GitHubAuthError(accountChanged);
                }
            },
            onUnauthorized:async()=>{
                if(await isCurrentSession(session).catch(showConnectionError)){
                    await forgetSession();
                    lastError="Your GitHub session is no longer valid. Connect again.";
                    chrome.runtime.sendMessage("github.statusChanged").catch(()=>{});
                }
            }
        });
    }catch(error){
        if(error.code==="repositoryAccess" || error.code==="visibilityChanged" || error.status===403 || error.status===404){
            repositoryCache=undefined;
            objectCache.clear();
        }
        throw error;
    }
}

function runAction(action,input){
    const selection=action==="github.selectRepository"?input:undefined;
    const creation=action==="github.createRepository"?input:undefined;
    const queueAttempt=action==="github.processSyncEntry";
    const settlingIndex=action==="github.settleSyncIndex";
    const queueAction=queueAttempt || settlingIndex;
    const settingRestoration=action==="github.setSessionRestoration";
    const settingIndex=action==="github.setReadmeIndex";
    const settingNotes=action==="github.setLearningNotes";
    const openingNotes=action==="github.openSampleNotes";
    const notesAction=settingNotes || openingNotes;
    const repositoryAction=queueAction || settingRestoration || settingIndex || notesAction || repositoryActions.includes(action);
    if(currentAction){
        if(action==="github.disconnect" || (action==="github.connect" && currentAction.name==="github.status")){
            currentAction.controller?.abort();
        }
        if(action==="github.status" && currentAction.name==="github.connect"){
            return Promise.resolve({state:"connecting"});
        }
        const sameSelection=selection?.repositoryId===currentAction.selection?.repositoryId &&
            selection?.accountId===currentAction.selection?.accountId && selection?.syncDestination===currentAction.selection?.syncDestination;
        if((!settingRestoration && !settingIndex && !notesAction && action===currentAction.name && sameSelection) ||
            (action==="github.status" && !currentAction.repositoryAction) ||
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
    if(action==="github.status" || action==="github.connect"){
        operation.controller=new AbortController();
    }
    const work=queueAttempt?executeSyncEntry(input):settlingIndex?settleIndexState(input.repositoryId,input.pending).then(()=>({})):
        settingRestoration?setSessionRestoration(input):
        settingIndex?setReadmeIndex(input):settingNotes?setLearningNotes(input):openingNotes?openSampleNotes(input):
        repositoryAction?updateRepositories(operation):updateConnection(operation);
    operation.result=work.catch((error)=>{
        if(operation.controller?.signal.aborted){
            return {state:"disconnected"};
        }
        if(queueAction){
            return {queueError:error};
        }
        if(settingRestoration){
            return {message:"Leet2Git could not save the automatic restoration setting. Try again."};
        }
        if(action==="github.disconnect" || operation.restoring){
            lastError=action==="github.disconnect"?disconnectUnconfirmed:
                error instanceof GitHubAuthError?error.message:reconnectRequired;
            return reconnectStatus(lastError);
        }
        if(settingIndex){
            return {message:error instanceof GitHubAuthError?error.message:"Leet2Git could not save the README indexing setting. Try again."};
        }
        if(settingNotes){
            return {message:error instanceof GitHubAuthError?error.message:"Leet2Git could not save the learning notes setting. Try again."};
        }
        if(openingNotes){
            const message=error instanceof GitHubAuthError?error.message:
                error.code==="fileConflict"?"The notes path conflicts with an existing file or folder. Check the problem directory on GitHub.":
                "Leet2Git could not open problem notes. Check your GitHub connection and repository, then try again.";
            return {status:"failed",message};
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
        if(action==="github.connect" || (action==="github.disconnect" && status.state==="disconnected") ||
            (status.connection?.state==="error" && !status.connection.canDisconnect)){
            chrome.runtime.sendMessage("github.statusChanged").catch(()=>{});
        }
        if(operation.authenticatedAccountId && !operation.controller.signal.aborted){
            void processor.resumeAuthentication(operation.authenticatedAccountId).catch(()=>{});
        }else if(action==="github.disconnect" || action==="github.selectRepository" || action==="github.createRepository"){
            queueChanged();
            void processor.restore().catch(()=>{});
        }
        return status;
    });
    currentAction=operation;
    return queueAction?operation.result.then((result)=>{
        if(result.queueError){
            throw result.queueError;
        }
        return result;
    }):operation.result;
}

chrome.commands?.onCommand.addListener(async(command,tab)=>{
    try{
        if(command!=="capture-submission" || !await liveCapture.toggle(tab)){
            await captureSubmission(command,tab,saveManualCapture);
        }
    }catch{
        console.warn("Leet2Git could not update the capture session.");
    }
});
chrome.tabs?.onRemoved?.addListener((tabId)=>{
    void closeFixtureSession(tabId).catch(()=>{});
    void liveCapture.close(tabId).catch(()=>{});
});
chrome.tabs?.onUpdated?.addListener((tabId,change,tab)=>{
    void liveCapture.tabUpdated(tabId,change,tab)?.catch(()=>{});
});

chrome.alarms?.onAlarm.addListener(({name})=>{
    if(name===syncQueueAlarm){
        void processor.wake();
    }
});

async function recoverLocalWork(){
    await prepareRepositoryStorage();
    void statistics.recover().catch(()=>{});
    if((await readSyncQueue()).length){
        return processor.restore();
    }
}

function startLocalWork(){
    void recoverLocalWork().catch(()=>{});
}

chrome.runtime.onStartup?.addListener(startLocalWork);
chrome.runtime.onInstalled?.addListener(startLocalWork);
startLocalWork();

chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
    if(handleFixtureSession(message,sender,sendResponse) || liveCapture.handleMessage(message,sender,sendResponse)){
        return true;
    }
    if(sender.id!==chrome.runtime.id ||
        (sender.origin!==undefined && sender.origin!==`chrome-extension://${chrome.runtime.id}`) || sender.frameId>0){
        return;
    }
    const previewUrl=chrome.runtime.getURL("src/capture/preview.html");
    if(message?.type==="github.confirmCaptureSync"){
        const {key}=message;
        if(typeof key!=="string" || !/^capture:[0-9a-f-]{36}$/.test(key) ||
            (sender.url!==previewUrl && sender.url!==`${previewUrl}#${key}`)){
            return;
        }
        confirmCaptureSync(key).catch(queueAdmissionFailure).then(sendResponse);
        return true;
    }
    if(sender.url!==chrome.runtime.getURL("src/popup/popup.html")){
        return;
    }
    const action=typeof message==="string"?message:message?.type;
    if(message==="capture.sessionsEnabled" || (action==="capture.setSessionsEnabled" && typeof message.enabled==="boolean")){
        const setting=message==="capture.sessionsEnabled"?liveCapture.enabled():liveCapture.setEnabled(message.enabled);
        setting.then((enabled)=>sendResponse({enabled}),()=>sendResponse({message:"Leet2Git could not update the capture setting."}));
        return true;
    }
    if(action==="github.testSilentAuthorization"){
        const {expectedAccountId}=message;
        if(!Number.isSafeInteger(expectedAccountId) || expectedAccountId<=0){
            return;
        }
        testSilentAuthorization(expectedAccountId).catch(()=>({state:"failed",message:"The silent authorization test could not finish."}))
            .then(sendResponse);
        return true;
    }
    if(action==="github.setSessionRestoration"){
        const {enabled,username}=message;
        if(typeof enabled!=="boolean" || typeof username!=="string"){
            return;
        }
        runAction(action,{enabled,username}).then(sendResponse);
        return true;
    }
    if(message==="github.queueStatus"){
        processor.status().catch(()=>({available:false})).then(sendResponse);
        return true;
    }
    if(action==="github.setSyncPaused" || action==="github.syncNow"){
        const {accountId,repositoryId,paused}=message;
        if(!Number.isSafeInteger(accountId) || accountId<=0 || !Number.isSafeInteger(repositoryId) || repositoryId<=0 ||
            (action==="github.setSyncPaused" && typeof paused!=="boolean")){
            return;
        }
        const work=action==="github.setSyncPaused"?processor.setPaused({accountId,repositoryId,paused}):
            processor.syncNow({accountId,repositoryId});
        work.catch(()=>({status:"failed",message:"Leet2Git could not update synchronization. Try again."})).then(sendResponse);
        return true;
    }
    if(action==="github.retryQueue"){
        const {id,accountId,repositoryId}=message;
        if(typeof id!=="string" || !Number.isSafeInteger(accountId) || accountId<=0 ||
            !Number.isSafeInteger(repositoryId) || repositoryId<=0){
            return;
        }
        processor.retry({id,accountId,repositoryId,review:message.review}).catch(()=>({status:"failed",message:"Leet2Git could not retry the submission."}))
            .then(sendResponse);
        return true;
    }
    if(action==="github.setReadmeIndex" || action==="github.setLearningNotes"){
        const {accountId,repositoryId,enabled}=message;
        if(!Number.isSafeInteger(accountId) || accountId<=0 || !Number.isSafeInteger(repositoryId) || repositoryId<=0 ||
            typeof enabled!=="boolean"){
            return;
        }
        runAction(action,{accountId,repositoryId,enabled}).then(sendResponse);
        return true;
    }
    if(["github.sampleStatistics","github.setSampleStatistics","github.submissionStatistics","github.setSubmissionStatistics"].includes(action)){
        const {accountId,repositoryId,enabled}=message;
        const setting=action.startsWith("github.set");
        const isSample=action.toLowerCase().includes("sample");
        if(!Number.isSafeInteger(accountId) || accountId<=0 || !Number.isSafeInteger(repositoryId) || repositoryId<=0 ||
            (setting && typeof enabled!=="boolean")){
            return;
        }
        submissionStatistics({accountId,repositoryId,isSample,enabled:setting?enabled:undefined}).catch(()=>({message:setting?
            "Leet2Git could not save the local statistics setting.":"Leet2Git could not load local statistics."})).then(sendResponse);
        return true;
    }
    if(action==="github.syncSample" || action==="github.openSampleNotes"){
        const {accountId,repositoryId,sampleKey,defaultBranch}=message;
        const openingNotes=action==="github.openSampleNotes";
        if(!Number.isSafeInteger(accountId) || accountId<=0 || !Number.isSafeInteger(repositoryId) || repositoryId<=0 ||
            (openingNotes && (typeof defaultBranch!=="string" || !defaultBranch))){
            return;
        }
        const submission=getSampleSubmission(sampleKey);
        if(!submission){
            sendResponse({status:"failed",message:"Choose an available development sample submission."});
            return;
        }
        if(openingNotes){
            runAction(action,{accountId,repositoryId,defaultBranch,submission}).then(sendResponse);
            return true;
        }
        enqueueSample({accountId,repositoryId,submission}).catch(queueAdmissionFailure).then(sendResponse);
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
        runAction(action,{accountId,name,visibility,syncDestination:message.syncDestination}).finally(()=>{
            creationPending=false;
        }).then(sendResponse);
        return true;
    }
    if(action==="github.selectRepository"){
        if(!Number.isSafeInteger(message.repositoryId) || message.repositoryId<=0 ||
            !Number.isSafeInteger(message.accountId) || message.accountId<=0){
            return;
        }
        runAction(action,{repositoryId:message.repositoryId,accountId:message.accountId,syncDestination:message.syncDestination}).then(sendResponse);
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
