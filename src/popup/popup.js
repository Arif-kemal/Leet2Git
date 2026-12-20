import {renderStatistics} from "./statistics-view.js";

const captureSessions=document.getElementById("capture-sessions");
const captureSessionsStatus=document.getElementById("capture-sessions-status");

async function updateCaptureSessions(request){
    captureSessions.disabled=true;
    const result=await chrome.runtime.sendMessage(request).catch(()=>undefined);
    if(typeof result?.enabled==="boolean"){
        captureSessions.checked=result.enabled;
        captureSessionsStatus.textContent=result.enabled?"Start or stop on this problem.":"Preview one submission.";
    }else{
        captureSessions.checked=request.enabled===false;
        captureSessionsStatus.textContent=result?.message??"Leet2Git could not load the capture setting.";
    }
    captureSessions.disabled=false;
}

captureSessions.addEventListener("change",()=>updateCaptureSessions({type:"capture.setSessionsEnabled",enabled:captureSessions.checked}));
void updateCaptureSessions("capture.sessionsEnabled");

const destination=document.getElementById("destination");
const settings=document.getElementById("settings");
const developerTools=document.getElementById("developer-tools");
const githubStatus=document.getElementById("github-status");
const githubError=document.getElementById("github-error");
const connectButton=document.getElementById("github-connect");
const disconnectButton=document.getElementById("github-disconnect");
const restorationSetting=document.getElementById("github-session-restoration");
const restorationCheckbox=document.getElementById("github-restore-session");
const restorationStatus=document.getElementById("github-restore-session-status");
const silentAuthOptions=document.getElementById("github-silent-auth");
const silentAuthForm=document.getElementById("github-silent-auth-form");
const silentAuthAccount=document.getElementById("github-silent-auth-account");
const silentAuthButton=document.getElementById("github-silent-auth-run");
const silentAuthStatus=document.getElementById("github-silent-auth-status");
const repositorySection=document.getElementById("github-repositories");
const selectedRepository=document.getElementById("github-selected-repository");
const repositoryStatus=document.getElementById("github-repository-status");
const repositoryAccessHint=document.getElementById("github-repository-access-hint");
const repositoryPicker=document.getElementById("github-repository-picker");
const repositorySelect=document.getElementById("github-repository");
const selectRepositoryButton=document.getElementById("github-select-repository");
const refreshRepositoriesButton=document.getElementById("github-refresh-repositories");
const createRepositoryOptions=document.getElementById("github-create-repository-options");
const createRepositoryForm=document.getElementById("github-create-repository-form");
const selectedRepositoryNotice=document.getElementById("github-selected-repository-notice");
const repositoryName=document.getElementById("github-repository-name");
const repositoryVisibility=document.getElementById("github-repository-visibility");
const repositoryPreview=document.getElementById("github-repository-preview");
const createRepositoryButton=document.getElementById("github-create-repository");
const repositoryCreationStatus=document.getElementById("github-repository-creation-status");
const createdRepositoryLink=document.getElementById("github-created-repository");
const readmeIndexSection=document.getElementById("github-readme-index");
const readmeIndexButton=document.getElementById("github-toggle-readme-index");
const readmeIndexStatus=document.getElementById("github-readme-index-status");
const sampleSyncSection=document.getElementById("github-sample-sync");
const sampleSyncDestination=document.getElementById("github-sample-destination");
const sampleSubmissionSelect=document.getElementById("github-sample-submission");
const sampleSyncStatus=document.getElementById("github-sample-status");
const sampleSyncButton=document.getElementById("github-sync-sample");
const sampleCommitLink=document.getElementById("github-sample-commit");
const learningNotesButton=document.getElementById("github-toggle-learning-notes");
const sampleNotesButton=document.getElementById("github-open-sample-notes");
const sampleNotesStatus=document.getElementById("github-sample-notes-status");
const statisticsToggle=document.getElementById("toggle-local-statistics");
const statisticsOptions=document.getElementById("statistics-options");
const statisticsSourceOption=document.getElementById("statistics-source-option");
const statisticsSource=document.getElementById("statistics-source");
const statisticsDescription=document.getElementById("statistics-description");
const statisticsButton=document.getElementById("open-local-statistics");
const statisticsSettingStatus=document.getElementById("statistics-setting-status");
const statisticsSection=document.getElementById("local-statistics");
const statisticsCollection=document.getElementById("statistics-collection");
const statisticsStatus=document.getElementById("statistics-status");
const statisticsResults=document.getElementById("statistics-results");
const queueSection=document.getElementById("github-sync-queue");
const queueStatus=document.getElementById("github-queue-status");
const queueControls=document.getElementById("github-queue-controls");
const automaticSyncStatus=document.getElementById("github-automatic-sync-status");
const pauseSyncButton=document.getElementById("github-toggle-sync-pause");
const syncNowButton=document.getElementById("github-sync-now");
const queueNotice=document.getElementById("github-queue-notice");
const queueEntries=document.getElementById("github-queue-entries");
const queueStateLabels=new Map([
    ["queued","Queued"],["processing","Synchronizing…"],["retry","Retry scheduled"],
    ["blocked","Needs attention"],["uncertain","Waiting for publication verification"]
]);
let connectAction="github.connect";
let latestRequest=0;
let checkingConnection=false;
let latestRepositoryRequest=0;
let latestQueueRequest=0;
let connectedUsername;
let repositoryAccountId;
let activeRepositoryId;
let captureApproved=false;
let loadingRepositories=false;
let creatingRepository=false;
let readmeIndexEnabled=false;
let savingReadmeIndex=false;
let sampleRepository;
let synchronizingSample=false;
let sampleNotesBusy=false;
let statisticsPreferences={};
let savingStatistics=false;
let latestStatisticsRequest=0;
let runningQueueAction=false;
let savingSyncPause=false;
let queueCanControl=false;
let queueRunning=false;
let automaticPaused=false;
let checkConnectionAfterWrite=false;
let refreshBeforeCreate=false;

function resetRepositoryOptions(){
    latestQueueRequest++;
    queueSection.hidden=true;
    queueCanControl=false;
    queueRunning=false;
    showAutomaticSyncState(false);
    queueEntries.replaceChildren();
    activeRepositoryId=undefined;
    captureApproved=false;
    sampleRepository=undefined;
    readmeIndexSection.hidden=true;
    readmeIndexStatus.textContent="";
    sampleSyncSection.hidden=true;
    developerTools.hidden=silentAuthOptions.hidden;
    showLearningNotesSetting(false);
    sampleNotesStatus.textContent="";
    statisticsOptions.hidden=true;
    statisticsPreferences={};
    closeStatistics();
    statisticsSettingStatus.textContent="";
    selectedRepositoryNotice.hidden=true;
    repositoryAccessHint.hidden=true;
    repositoryPicker.hidden=true;
    selectRepositoryButton.hidden=true;
    selectedRepository.textContent="";
    repositorySelect.replaceChildren();
    sampleSubmissionSelect.replaceChildren();
}

function updateSelectRepositoryButton(){
    selectRepositoryButton.disabled=repositorySelect.disabled || (captureApproved && Number(repositorySelect.value)===activeRepositoryId);
}

function updateRepositoryControls(busy){
    busy ||= synchronizingSample || sampleNotesBusy || savingReadmeIndex || runningQueueAction || savingSyncPause;
    repositorySelect.disabled=busy || repositoryPicker.hidden;
    updateSelectRepositoryButton();
    refreshRepositoriesButton.disabled=busy;
    createRepositoryButton.disabled=busy || !repositoryAccountId || refreshBeforeCreate;
    readmeIndexButton.disabled=busy || !activeRepositoryId;
    sampleSubmissionSelect.disabled=busy || !sampleRepository;
    sampleSyncButton.disabled=sampleSubmissionSelect.disabled || !sampleSubmissionSelect.value;
    learningNotesButton.disabled=sampleSubmissionSelect.disabled;
    sampleNotesButton.disabled=sampleNotesButton.hidden || sampleSyncButton.disabled;
    statisticsToggle.disabled=busy || statisticsOptions.hidden || savingStatistics;
    statisticsButton.disabled=busy || statisticsOptions.hidden;
    disconnectButton.disabled=creatingRepository || synchronizingSample || sampleNotesBusy || savingReadmeIndex || runningQueueAction || savingSyncPause;
    repositoryName.disabled=creatingRepository;
    repositoryVisibility.disabled=creatingRepository;
    updateQueueControls();
}

function updateQueueControls(){
    const unavailable=!queueCanControl || loadingRepositories || savingSyncPause;
    pauseSyncButton.disabled=unavailable;
    syncNowButton.disabled=unavailable || queueRunning || runningQueueAction || synchronizingSample || savingReadmeIndex;
    for(const button of queueEntries.querySelectorAll("button")){
        button.disabled=syncNowButton.disabled;
    }
}

function refreshConnectionAfterWrite(){
    if(checkConnectionAfterWrite && !creatingRepository && !synchronizingSample && !savingReadmeIndex && !runningQueueAction && !savingSyncPause){
        updateConnection("github.status");
        return true;
    }
}

function showReadmeIndexSetting(enabled){
    readmeIndexEnabled=enabled;
    readmeIndexButton.textContent=enabled?"Disable README indexing":"Enable README indexing";
}

async function toggleReadmeIndex(){
    if(readmeIndexButton.disabled){
        return;
    }
    savingReadmeIndex=true;
    updateRepositoryControls(true);
    readmeIndexStatus.textContent="Saving README indexing setting…";
    let result;
    try{
        result=await chrome.runtime.sendMessage({type:"github.setReadmeIndex",accountId:repositoryAccountId,
            repositoryId:activeRepositoryId,enabled:!readmeIndexEnabled});
    }catch{
        //the setting can be checked on the next repository refresh
    }
    if(typeof result?.readmeIndexEnabled==="boolean"){
        showReadmeIndexSetting(result.readmeIndexEnabled);
        readmeIndexStatus.textContent=readmeIndexEnabled?"Indexing will start with the next sync that changes files.":"README indexing disabled.";
    }else{
        readmeIndexStatus.textContent=result?.message??"Leet2Git could not confirm the setting. Refresh repositories and try again.";
    }
    savingReadmeIndex=false;
    updateRepositoryControls(false);
    refreshConnectionAfterWrite();
}

function updateRepositoryPreview(){
    repositoryPreview.textContent=connectedUsername?`${connectedUsername}/${repositoryName.value || "…"}`:"";
}

function clearCreationNotice(){
    repositoryCreationStatus.textContent="";
    createdRepositoryLink.hidden=true;
    createdRepositoryLink.removeAttribute("href");
    createdRepositoryLink.textContent="";
}

function resetRepositoryCreation(){
    refreshBeforeCreate=false;
    createRepositoryOptions.open=false;
    createRepositoryForm.reset();
    clearCreationNotice();
}

function showCreationResult(result){
    const created=result?.created;
    refreshBeforeCreate=result?.refreshRequired===true || (!created && !result?.message);
    if(created){
        createdRepositoryLink.textContent=`View ${created.owner}/${created.name} on GitHub`;
        createdRepositoryLink.href=`https://github.com/${encodeURIComponent(created.owner)}/${encodeURIComponent(created.name)}`;
        createdRepositoryLink.hidden=false;
        const selectionStatus=result.selected?.id===created.id?"Repository selected successfully":
            result.message??"Refresh repositories and select the new repository.";
        repositoryCreationStatus.textContent=`Repository created. ${selectionStatus}`;
    }else{
        repositoryCreationStatus.textContent=result?.message??"GitHub may have created the repository. Refresh repositories before trying again.";
    }
}

function showSampleResult(message,commitSha){
    sampleSyncStatus.textContent=message;
    sampleCommitLink.hidden=true;
    sampleCommitLink.removeAttribute("href");
    if(sampleRepository && typeof commitSha==="string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(commitSha)){
        const {owner,name}=sampleRepository;
        sampleCommitLink.href=`https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commit/${commitSha}`;
        sampleCommitLink.hidden=false;
    }
}

function queueResultMessage(result){
    if(result?.status==="synced"){
        const message=result.message??"Synchronization completed.";
        return result.indexWarning?`${message} ${result.indexWarning}`:message;
    }
    if(result?.status==="unchanged"){
        return result.message??"Nothing to update.";
    }
    return result?.message??"";
}

function showAutomaticSyncState(paused){
    automaticPaused=paused;
    automaticSyncStatus.hidden=!queueCanControl;
    automaticSyncStatus.dataset.paused=String(paused);
    automaticSyncStatus.textContent=paused?"Auto-sync paused":"Auto-sync on";
    pauseSyncButton.textContent=paused?"Resume sync":"Pause sync";
    sampleSyncButton.textContent=paused?"Queue sample solution":"Sync sample solution";
}

function queueTime(timestamp){
    if(!Number.isSafeInteger(timestamp)){
        return "";
    }
    const date=new Date(timestamp);
    return Number.isFinite(date.getTime())?date.toLocaleString("en",{dateStyle:"short",timeStyle:"short"}):"";
}

function showQueue(result,actionMessage){
    const sameContext=!!repositoryAccountId && (result?.accountId===undefined || result.accountId===repositoryAccountId) &&
        (!activeRepositoryId || result?.repositoryId===undefined || result.repositoryId===activeRepositoryId);
    const scopedEntries=Array.isArray(result?.entries)?result.entries:[];
    const entries=sameContext?scopedEntries:[];
    const waitingCount=Number.isSafeInteger(result?.waitingCount)?result.waitingCount:0;
    const pending=scopedEntries.length+waitingCount;
    const count=pending===1?"1 submission pending":`${pending} submissions pending`;
    const waitingMessage=connectedUsername?"Waiting for the original repository.":
        connectAction==="github.status"?"Waiting for connection.":"Waiting for GitHub authentication.";
    queueCanControl=result?.canControl===true && sameContext && !!activeRepositoryId &&
        result.accountId===repositoryAccountId && result.repositoryId===activeRepositoryId;
    queueRunning=sameContext && result?.running===true;
    queueControls.hidden=!queueCanControl;
    showAutomaticSyncState(queueCanControl && result.automaticPaused===true);
    const summary=pending?count:"Queue is empty";
    queueStatus.textContent=result?.available===true?(queueRunning && pending?`${summary} · Synchronizing…`:summary):"Queue status unavailable";
    const completedMessage=sameContext && !entries.length?queueResultMessage(result?.lastResult):"";
    const notice=actionMessage || result?.waitingMessage || (!sameContext && pending?waitingMessage:"") ||
        completedMessage || result?.message || "";
    const nextRetryAt=sameContext?queueTime(result?.nextRetryAt):"";
    queueNotice.textContent=nextRetryAt?`GitHub rate limit reached. Next eligible retry ${nextRetryAt}.${notice?` ${notice}`:""}`:notice;
    queueNotice.hidden=!queueNotice.textContent;
    queueEntries.replaceChildren();
    for(const entry of entries){
        const row=document.createElement("li");
        const label=document.createElement("strong");
        label.textContent=entry.label;
        const detail=document.createElement("p");
        detail.textContent=queueStateLabels.get(entry.state)??"Waiting to synchronize";
        const nextAt=queueTime(entry.nextAt);
        if(nextAt){
            detail.textContent+=` · ${nextAt}`;
        }
        if(entry.message){
            detail.textContent+=` · ${entry.message}`;
        }
        row.append(label,detail);
        if(entry.canRetry===true && queueCanControl){
            const button=document.createElement("button");
            const accountId=repositoryAccountId;
            const repositoryId=activeRepositoryId;
            button.type="button";
            button.textContent=entry.review?`Send this submission to ${entry.review}`:"Retry";
            button.setAttribute("aria-label",`${button.textContent} · ${entry.label}`);
            const retry={type:"github.retryQueue",id:entry.id,accountId,repositoryId};
            if(entry.review){
                retry.review=entry.review;
            }
            button.addEventListener("click",()=>runQueueAction(retry,button,"Requesting a retry…"));
            row.append(button);
        }
        queueEntries.append(row);
    }
    queueEntries.hidden=entries.length===0;
    queueSection.hidden=false;
    updateQueueControls();
}

async function updateQueue(actionMessage){
    const request=++latestQueueRequest;
    let result;
    try{
        result=await chrome.runtime.sendMessage("github.queueStatus");
    }catch{
        //the next queue change can refresh the status if the worker was interrupted
    }
    if(request===latestQueueRequest){
        showQueue(result,actionMessage);
    }
}

async function runQueueAction(message,button,progress){
    if(button.disabled || runningQueueAction || !queueCanControl ||
        message.accountId!==repositoryAccountId || message.repositoryId!==activeRepositoryId){
        return;
    }
    runningQueueAction=true;
    updateRepositoryControls(true);
    queueNotice.textContent=progress;
    queueNotice.hidden=false;
    let result;
    try{
        result=await chrome.runtime.sendMessage(message);
    }catch{
        //refresh the queue to recover the latest status after a lost response
    }
    runningQueueAction=false;
    updateRepositoryControls(false);
    if(!refreshConnectionAfterWrite()){
        updateQueue(queueResultMessage(result) || (result?"":"Leet2Git could not confirm the request."));
    }
}

async function toggleSyncPause(){
    if(pauseSyncButton.disabled){
        return;
    }
    const accountId=repositoryAccountId;
    const repositoryId=activeRepositoryId;
    savingSyncPause=true;
    updateRepositoryControls(true);
    let result;
    try{
        result=await chrome.runtime.sendMessage({type:"github.setSyncPaused",accountId,repositoryId,paused:!automaticPaused});
    }catch{
        //the queue may have saved the setting before the response was lost
    }
    const saved=typeof result?.automaticPaused==="boolean";
    if(saved && accountId===repositoryAccountId && repositoryId===activeRepositoryId){
        showAutomaticSyncState(result.automaticPaused);
    }
    savingSyncPause=false;
    updateRepositoryControls(false);
    if(!refreshConnectionAfterWrite()){
        updateQueue(saved?"":result?.message??"Leet2Git could not confirm the automatic synchronization setting.");
    }
}

async function syncSample(){
    if(sampleSyncButton.disabled){
        return;
    }
    synchronizingSample=true;
    updateRepositoryControls(true);
    showSampleResult(automaticPaused?"Saving sample submission…":"Synchronizing…");
    let result;
    try{
        result=await chrome.runtime.sendMessage({
            type:"github.syncSample",accountId:repositoryAccountId,repositoryId:sampleRepository.id,
            sampleKey:sampleSubmissionSelect.value
        });
    }catch{
        //a lost response can leave the synchronization result uncertain
    }
    if(result?.status==="synced"){
        const message=result.verifiedPrevious?"Previous synchronization verified. Check the queue for the selected sample.":
            "Sample solution synchronized successfully.";
        const indexMessage=result.indexWarning??(result.indexUpdated?"README index updated.":"");
        showSampleResult(indexMessage?`${message} ${indexMessage}`:message,result.commitSha);
    }else if(result?.status==="unchanged"){
        showSampleResult("Nothing to update");
    }else if(result?.status==="failed"){
        showSampleResult(result.message?`Synchronization failed. ${result.message}`:"Synchronization failed");
    }else if(result?.status==="queued"){
        showSampleResult(result.message??"Sample submission queued.");
    }else if(result?.status==="uncertain"){
        showSampleResult(result.message??"The queue will verify publication before retrying.");
    }else{
        showSampleResult(result?.message??"Leet2Git could not confirm the request. Check the synchronization queue.");
    }
    if(result?.statisticsWarning){
        sampleSyncStatus.textContent+=` ${result.statisticsWarning}`;
    }
    synchronizingSample=false;
    updateRepositoryControls(false);
    if(!refreshConnectionAfterWrite()){
        updateQueue();
    }
}

function showLearningNotesSetting(enabled){
    learningNotesButton.textContent=enabled?"Disable learning notes":"Enable learning notes";
    sampleNotesButton.hidden=!enabled;
}

async function toggleLearningNotes(){
    if(learningNotesButton.disabled){
        return;
    }
    const request=latestRepositoryRequest;
    sampleNotesBusy=true;
    updateRepositoryControls(true);
    sampleNotesStatus.textContent="Saving learning notes setting…";
    let result;
    try{
        result=await chrome.runtime.sendMessage({type:"github.setLearningNotes",accountId:repositoryAccountId,
            repositoryId:sampleRepository.id,enabled:sampleNotesButton.hidden});
    }catch{
        //refreshing the repository can recover a lost settings response
    }
    sampleNotesBusy=false;
    if(request===latestRepositoryRequest){
        if(typeof result?.learningNotesEnabled==="boolean"){
            showLearningNotesSetting(result.learningNotesEnabled);
            sampleNotesStatus.textContent="";
        }else{
            sampleNotesStatus.textContent=result?.message??"Leet2Git could not confirm the setting. Refresh repositories and try again.";
        }
    }
    updateRepositoryControls(loadingRepositories);
}

async function openSampleNotes(){
    if(sampleNotesButton.disabled){
        return;
    }
    const request=latestRepositoryRequest;
    sampleNotesBusy=true;
    updateRepositoryControls(true);
    sampleNotesStatus.textContent="Opening problem notes…";
    let result;
    try{
        result=await chrome.runtime.sendMessage({type:"github.openSampleNotes",accountId:repositoryAccountId,
            repositoryId:sampleRepository.id,defaultBranch:sampleRepository.defaultBranch,sampleKey:sampleSubmissionSelect.value});
    }catch{
        //the popup may lose the response when Chrome opens GitHub
    }
    sampleNotesBusy=false;
    if(request===latestRepositoryRequest){
        sampleNotesStatus.textContent=result?.status==="opened"?"":result?.message??"Leet2Git could not open problem notes. Try again.";
    }
    updateRepositoryControls(loadingRepositories);
}

function showStatisticsSetting(){
    const source=statisticsSource.value;
    const enabled=statisticsPreferences[source]===true;
    statisticsToggle.textContent=enabled?"Disable local statistics":"Enable local statistics";
    statisticsCollection.textContent=enabled?"Collection is on.":"Collection is off.";
    statisticsDescription.textContent=source==="sample"?"Development samples observed while collection was on.":
        "Verified LeetCode submissions observed in this browser while collection was on.";
}

async function toggleStatisticsSetting(){
    if(statisticsToggle.disabled){
        return;
    }
    const request=latestRepositoryRequest;
    const source=statisticsSource.value;
    savingStatistics=true;
    statisticsToggle.disabled=true;
    statisticsSource.disabled=true;
    statisticsSettingStatus.textContent="Saving local statistics setting…";
    const result=await chrome.runtime.sendMessage({type:source==="sample"?"github.setSampleStatistics":"github.setSubmissionStatistics",
        accountId:repositoryAccountId,repositoryId:activeRepositoryId,enabled:!statisticsPreferences[source]}).catch(()=>undefined);
    savingStatistics=false;
    statisticsSource.disabled=false;
    if(request===latestRepositoryRequest){
        if(typeof result?.statisticsEnabled==="boolean"){
            statisticsPreferences[source]=result.statisticsEnabled;
            showStatisticsSetting();
            statisticsSettingStatus.textContent="";
        }else{
            statisticsSettingStatus.textContent=result?.message??"Leet2Git could not confirm the local statistics setting.";
        }
    }
    statisticsToggle.disabled=statisticsButton.disabled;
}

function closeStatistics(){
    latestStatisticsRequest++;
    statisticsSection.hidden=true;
    statisticsButton.setAttribute("aria-expanded","false");
    statisticsButton.textContent="View local statistics";
    statisticsStatus.textContent="";
    statisticsResults.replaceChildren();
}

async function toggleStatisticsView(){
    if(statisticsButton.disabled){
        return;
    }
    if(!statisticsSection.hidden){
        closeStatistics();
        return;
    }
    const request=++latestStatisticsRequest;
    statisticsSection.hidden=false;
    statisticsButton.setAttribute("aria-expanded","true");
    statisticsButton.textContent="Close local statistics";
    statisticsStatus.textContent="Loading local statistics…";
    const type=statisticsSource.value==="sample"?"github.sampleStatistics":"github.submissionStatistics";
    const result=(await chrome.runtime.sendMessage({type,accountId:repositoryAccountId,
        repositoryId:activeRepositoryId}).catch(()=>undefined))??{message:"Leet2Git could not load local statistics."};
    if(request===latestStatisticsRequest){
        const waiting=result.waiting?`${result.waiting} ${result.waiting===1?"observation is":"observations are"} awaiting storage confirmation.`:"";
        statisticsStatus.textContent=[result.message,result.warning,waiting].filter(Boolean).join(" ");
        if(result.data){
            renderStatistics(statisticsResults,result.data);
        }
    }
}

function showRepositoryOptions({repositories,selected,selectionUnavailable,captureApproved:approved,readmeIndexEnabled:enabled,sampleSyncOptions,learningNotesEnabled,
    realStatisticsEnabled,statisticsEnabled:sampleStatisticsEnabled}){
    resetRepositoryOptions();
    if(selected){
        selectedRepository.textContent=`${selected.owner}/${selected.name}`;
        selectedRepositoryNotice.hidden=false;
        showReadmeIndexSetting(enabled===true);
        readmeIndexSection.hidden=false;
        statisticsPreferences={submission:realStatisticsEnabled,sample:sampleStatisticsEnabled};
        statisticsSourceOption.hidden=!sampleSyncOptions?.length;
        if(statisticsSourceOption.hidden){
            statisticsSource.value="submission";
        }
        showStatisticsSetting();
        statisticsOptions.hidden=false;
    }else if(selectionUnavailable){
        selectedRepository.textContent="Your previously selected repository is unavailable.";
    }else{
        selectedRepository.textContent="No repository selected.";
    }
    if(sampleSyncOptions?.length && selected){
        sampleRepository=selected;
        sampleSyncDestination.textContent=`Sync to ${selected.owner}/${selected.name}`;
        for(const {key,label} of sampleSyncOptions){
            const option=document.createElement("option");
            option.value=key;
            option.textContent=label;
            sampleSubmissionSelect.append(option);
        }
        showSampleResult("Ready to sync");
        showLearningNotesSetting(learningNotesEnabled===true);
        sampleSyncSection.hidden=false;
        developerTools.hidden=false;
    }
    if(repositories.length===0){
        repositoryAccessHint.hidden=false;
        return;
    }

    activeRepositoryId=selected?.id;
    captureApproved=approved===true;
    const options=document.createDocumentFragment();
    for(const {id,owner,name,visibility} of repositories){
        const option=document.createElement("option");
        option.value=String(id);
        option.textContent=`${owner}/${name} (${visibility})`;
        option.selected=id===selected?.id;
        options.append(option);
    }
    repositorySelect.append(options);
    repositoryPicker.hidden=false;
    selectRepositoryButton.hidden=false;
}

async function updateRepositories(message){
    const request=++latestRepositoryRequest;
    loadingRepositories=true;
    const selecting=message?.type==="github.selectRepository";
    const creating=message?.type==="github.createRepository";
    const refreshing=message==="github.refreshRepositories";
    creatingRepository=creating;
    if(creating){
        clearCreationNotice();
        repositoryCreationStatus.textContent="Creating repository…";
    }else{
        repositoryStatus.textContent=selecting?"Saving repository selection…":"Loading repositories…";
    }
    updateRepositoryControls(true);
    let result;
    try{
        result=await chrome.runtime.sendMessage(message);
    }catch{
        //refresh can wake the worker if it stopped while the popup was waiting
    }
    if(request!==latestRepositoryRequest){
        return;
    }
    loadingRepositories=false;
    creatingRepository=false;
    if(result?.connection){
        showConnection(result.connection);
    }else{
        if(result?.accountId){
            if(repositoryAccountId!==undefined && repositoryAccountId!==result.accountId){
                resetRepositoryCreation();
                updateRepositoryPreview();
            }
            repositoryAccountId=result.accountId;
        }
        if(result?.repositories){
            showRepositoryOptions(result);
            destination.open=!result.selected || (refreshing && destination.open);
            if(refreshing && refreshBeforeCreate){
                refreshBeforeCreate=false;
                clearCreationNotice();
            }
            if(creating){
                repositoryStatus.textContent="";
            }else{
                const successMessage=selecting?"Repository selected successfully":refreshing?"Repositories refreshed":"";
                repositoryStatus.textContent=result.message??successMessage;
            }
        }else if(!creating){
            resetRepositoryOptions();
            repositoryStatus.textContent=result?.message??"Leet2Git could not load repositories. Try refreshing.";
        }
    }
    if(creating && (!result?.connection || result.created)){
        showCreationResult(result);
    }
    updateRepositoryControls(false);
    if(!refreshConnectionAfterWrite() && !result?.connection){
        updateQueue();
    }
}

function showConnection({state,username,message,canDisconnect,canReconnect,restorationEnabled}){
    const connected=state==="connected";
    const connecting=state==="connecting";
    const retryStatus=canDisconnect && !canReconnect;
    githubStatus.dataset.connected=String(connected);
    if(connected){
        githubStatus.textContent=`GitHub · ${username}`;
    }else if(connecting){
        githubStatus.textContent="Connecting to GitHub…";
    }else{
        githubStatus.textContent=retryStatus?"GitHub session saved locally":"GitHub not connected";
    }
    githubStatus.title=connected?`Connected to GitHub as ${username}`:"";
    githubError.textContent=message??"";
    githubError.hidden=!message;
    connectAction=retryStatus?"github.status":"github.connect";
    connectButton.textContent=retryStatus?"Try again":"Connect GitHub";
    connectButton.hidden=connected;
    connectButton.disabled=connecting;
    disconnectButton.hidden=!connected && !canDisconnect;
    settings.hidden=disconnectButton.hidden;
    disconnectButton.disabled=false;
    restorationSetting.hidden=!connected || typeof restorationEnabled!=="boolean";
    restorationCheckbox.checked=restorationEnabled===true;
    restorationCheckbox.disabled=restorationSetting.hidden;
    restorationStatus.textContent="";
    restorationStatus.hidden=true;
    const nextUsername=connected?username:undefined;
    if(connectedUsername!==nextUsername){
        repositoryAccountId=undefined;
        resetRepositoryCreation();
    }
    connectedUsername=nextUsername;
    updateRepositoryPreview();
    repositorySection.hidden=!connected;
    if(connected){
        updateRepositories("github.repositories");
    }else{
        latestRepositoryRequest++;
        loadingRepositories=false;
        resetRepositoryOptions();
        if(!connecting){
            updateQueue();
        }
    }
}

async function updateConnection(action){
    const request=++latestRequest;
    checkingConnection=action==="github.status";
    latestRepositoryRequest++;
    creatingRepository=false;
    checkConnectionAfterWrite=false;
    repositorySection.hidden=true;
    resetRepositoryOptions();
    updateRepositoryControls(true);
    if(action==="github.connect"){
        showConnection({state:"connecting"});
    }
    connectButton.disabled=true;
    disconnectButton.disabled=true;
    restorationCheckbox.disabled=true;
    let status;
    try{
        status=await chrome.runtime.sendMessage(action);
    }catch{
        //the worker may have stopped while the popup was waiting
    }
    if(request===latestRequest){
        checkingConnection=false;
        showConnection(status??{state:"error",message:"Leet2Git could not check the connection. Try again."});
    }
}

restorationCheckbox.addEventListener("change",async()=>{
    const request=latestRequest;
    const enabled=restorationCheckbox.checked;
    restorationCheckbox.disabled=true;
    restorationStatus.hidden=true;
    const result=await chrome.runtime.sendMessage({type:"github.setSessionRestoration",username:connectedUsername,enabled})
        .catch(()=>undefined);
    if(request!==latestRequest){
        return;
    }
    if(typeof result?.restorationEnabled==="boolean"){
        restorationCheckbox.checked=result.restorationEnabled;
    }else{
        restorationCheckbox.checked=!enabled;
        restorationStatus.textContent=result?.message??"Leet2Git could not confirm the setting. Try again.";
        restorationStatus.hidden=false;
    }
    restorationCheckbox.disabled=false;
});

silentAuthForm.addEventListener("submit",async(event)=>{
    event.preventDefault();
    if(silentAuthOptions.hidden || silentAuthButton.disabled){
        return;
    }
    const expectedAccountId=Number(silentAuthAccount.value);
    if(!Number.isSafeInteger(expectedAccountId) || expectedAccountId<=0){
        silentAuthStatus.textContent="Enter a valid numeric GitHub user ID.";
        return;
    }
    silentAuthButton.disabled=true;
    silentAuthAccount.disabled=true;
    silentAuthStatus.textContent="Testing silent GitHub authorization…";
    const result=await chrome.runtime.sendMessage({type:"github.testSilentAuthorization",expectedAccountId}).catch(()=>undefined);
    silentAuthStatus.textContent=result?.message??"The silent authorization test could not finish.";
    silentAuthButton.disabled=false;
    silentAuthAccount.disabled=false;
});
chrome.management?.getSelf().then(({installType})=>{
    silentAuthOptions.hidden=installType!=="development";
    developerTools.hidden=silentAuthOptions.hidden && sampleSyncSection.hidden;
}).catch(()=>{});

connectButton.addEventListener("click",()=>updateConnection(connectAction));
disconnectButton.addEventListener("click",()=>updateConnection("github.disconnect"));
refreshRepositoriesButton.addEventListener("click",()=>updateRepositories("github.refreshRepositories"));
repositorySelect.addEventListener("change",updateSelectRepositoryButton);
selectRepositoryButton.addEventListener("click",()=>updateRepositories({
    type:"github.selectRepository",
    repositoryId:Number(repositorySelect.value),
    syncDestination:repositorySelect.selectedOptions[0].textContent,
    accountId:repositoryAccountId
}));
repositoryName.addEventListener("input",updateRepositoryPreview);
readmeIndexButton.addEventListener("click",toggleReadmeIndex);
pauseSyncButton.addEventListener("click",toggleSyncPause);
syncNowButton.addEventListener("click",()=>runQueueAction({type:"github.syncNow",accountId:repositoryAccountId,
    repositoryId:activeRepositoryId},syncNowButton,"Synchronizing…"));
sampleSubmissionSelect.addEventListener("change",()=>{
    showSampleResult("Ready to sync");
    sampleNotesStatus.textContent="";
});
sampleSyncButton.addEventListener("click",syncSample);
learningNotesButton.addEventListener("click",toggleLearningNotes);
sampleNotesButton.addEventListener("click",openSampleNotes);
statisticsToggle.addEventListener("click",toggleStatisticsSetting);
statisticsButton.addEventListener("click",toggleStatisticsView);
statisticsSource.addEventListener("change",()=>{
    closeStatistics();
    statisticsSettingStatus.textContent="";
    showStatisticsSetting();
});
createRepositoryForm.addEventListener("submit",(event)=>{
    event.preventDefault();
    if(!createRepositoryButton.disabled){
        updateRepositories({
            type:"github.createRepository",
            name:repositoryName.value,
            visibility:repositoryVisibility.value,
            syncDestination:`${connectedUsername}/${repositoryName.value} (${repositoryVisibility.value})`,
            accountId:repositoryAccountId
        });
    }
});
chrome.runtime.onMessage.addListener((message,sender)=>{
    if(sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL("src/background/service-worker.js")){
        return;
    }
    if(message==="github.queueChanged"){
        updateQueue();
    }else if(message==="github.restoringSession" && checkingConnection){
        githubStatus.dataset.connected="false";
        githubStatus.title="";
        githubStatus.textContent="Restoring GitHub session…";
        settings.hidden=false;
        disconnectButton.hidden=false;
        disconnectButton.disabled=false;
    }else if(message==="github.statusChanged"){
        if(creatingRepository || synchronizingSample || savingReadmeIndex || runningQueueAction || savingSyncPause){
            //let the write report its result before checking the connection again
            checkConnectionAfterWrite=true;
        }else{
            updateConnection("github.status");
        }
    }
});
updateConnection("github.status");
