const githubStatus=document.getElementById("github-status");
const githubError=document.getElementById("github-error");
const connectButton=document.getElementById("github-connect");
const disconnectButton=document.getElementById("github-disconnect");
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
const queueSection=document.getElementById("github-sync-queue");
const queueStatus=document.getElementById("github-queue-status");
const queueNotice=document.getElementById("github-queue-notice");
const queueEntries=document.getElementById("github-queue-entries");
const queueStateLabels=new Map([
    ["queued","Queued"],["processing","Synchronizing…"],["retry","Retry scheduled"],
    ["blocked","Needs attention"],["uncertain","Waiting for publication verification"]
]);
let connectAction="github.connect";
let latestRequest=0;
let latestRepositoryRequest=0;
let latestQueueRequest=0;
let connectedUsername;
let repositoryAccountId;
let activeRepositoryId;
let creatingRepository=false;
let readmeIndexEnabled=false;
let savingReadmeIndex=false;
let sampleRepository;
let synchronizingSample=false;
let retryingQueue=false;
let checkConnectionAfterWrite=false;
let refreshBeforeCreate=false;

function resetRepositoryOptions(){
    latestQueueRequest++;
    queueSection.hidden=true;
    queueEntries.replaceChildren();
    activeRepositoryId=undefined;
    sampleRepository=undefined;
    readmeIndexSection.hidden=true;
    readmeIndexStatus.textContent="";
    sampleSyncSection.hidden=true;
    selectedRepositoryNotice.hidden=true;
    repositoryAccessHint.hidden=true;
    repositoryPicker.hidden=true;
    selectRepositoryButton.hidden=true;
    selectedRepository.textContent="";
    repositorySelect.replaceChildren();
    sampleSubmissionSelect.replaceChildren();
}

function updateSelectRepositoryButton(){
    selectRepositoryButton.disabled=repositorySelect.disabled || Number(repositorySelect.value)===activeRepositoryId;
}

function updateRepositoryControls(busy){
    busy ||= synchronizingSample || savingReadmeIndex || retryingQueue;
    repositorySelect.disabled=busy || repositoryPicker.hidden;
    updateSelectRepositoryButton();
    refreshRepositoriesButton.disabled=busy;
    createRepositoryButton.disabled=busy || !repositoryAccountId || refreshBeforeCreate;
    readmeIndexButton.disabled=busy || !activeRepositoryId;
    sampleSubmissionSelect.disabled=busy || !sampleRepository;
    sampleSyncButton.disabled=sampleSubmissionSelect.disabled || !sampleSubmissionSelect.value;
    disconnectButton.disabled=creatingRepository || synchronizingSample || savingReadmeIndex || retryingQueue;
    repositoryName.disabled=creatingRepository;
    repositoryVisibility.disabled=creatingRepository;
    for(const button of queueEntries.querySelectorAll("button")){
        button.disabled=busy;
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
    if(checkConnectionAfterWrite){
        updateConnection("github.status");
    }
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
        return result.indexWarning?`Synchronization completed. ${result.indexWarning}`:"Synchronization completed.";
    }
    if(result?.status==="unchanged"){
        return "Nothing to update.";
    }
    return result?.message??"";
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
    queueStatus.textContent=result?.available===true?(pending?count:"Queue is empty"):"Queue status unavailable";
    const completedMessage=sameContext && !entries.length?queueResultMessage(result?.lastResult):"";
    queueNotice.textContent=actionMessage || result?.waitingMessage || (!sameContext && pending?waitingMessage:"") ||
        completedMessage || result?.message || "";
    queueNotice.hidden=!queueNotice.textContent;
    queueEntries.replaceChildren();
    for(const entry of entries){
        const row=document.createElement("li");
        const label=document.createElement("strong");
        label.textContent=entry.label;
        const detail=document.createElement("p");
        detail.textContent=queueStateLabels.get(entry.state)??"Waiting to synchronize";
        if(Number.isSafeInteger(entry.nextAt)){
            detail.textContent+=` · ${new Date(entry.nextAt).toLocaleString("en",{dateStyle:"short",timeStyle:"short"})}`;
        }
        if(entry.message){
            detail.textContent+=` · ${entry.message}`;
        }
        row.append(label,detail);
        if(entry.canRetry===true && sampleRepository?.id===activeRepositoryId && activeRepositoryId){
            const button=document.createElement("button");
            const accountId=repositoryAccountId;
            const repositoryId=activeRepositoryId;
            button.type="button";
            button.textContent="Retry sample";
            button.setAttribute("aria-label",`Retry ${entry.label}`);
            button.disabled=refreshRepositoriesButton.disabled;
            button.addEventListener("click",()=>retryQueueEntry(entry.id,accountId,repositoryId));
            row.append(button);
        }
        queueEntries.append(row);
    }
    queueEntries.hidden=entries.length===0;
    queueSection.hidden=false;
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

async function retryQueueEntry(id,accountId,repositoryId){
    if(refreshRepositoriesButton.disabled || accountId!==repositoryAccountId || repositoryId!==activeRepositoryId){
        return;
    }
    retryingQueue=true;
    updateRepositoryControls(true);
    queueNotice.textContent="Requesting a retry…";
    queueNotice.hidden=false;
    let result;
    try{
        result=await chrome.runtime.sendMessage({type:"github.retryQueue",id,accountId,repositoryId});
    }catch{
        //refresh the queue to recover the latest status after a lost response
    }
    retryingQueue=false;
    updateRepositoryControls(false);
    if(checkConnectionAfterWrite){
        updateConnection("github.status");
    }else{
        updateQueue(queueResultMessage(result) || (result?"":"Leet2Git could not confirm the retry request."));
    }
}

async function syncSample(){
    if(sampleSyncButton.disabled){
        return;
    }
    synchronizingSample=true;
    updateRepositoryControls(true);
    showSampleResult("Synchronizing…");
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
    synchronizingSample=false;
    updateRepositoryControls(false);
    if(checkConnectionAfterWrite){
        updateConnection("github.status");
    }else{
        updateQueue();
    }
}

function showRepositoryOptions({repositories,selected,selectionUnavailable,readmeIndexEnabled:enabled,sampleSyncOptions}){
    resetRepositoryOptions();
    if(selected){
        selectedRepository.textContent=`Selected ${selected.owner}/${selected.name}`;
        selectedRepositoryNotice.hidden=false;
        showReadmeIndexSetting(enabled===true);
        readmeIndexSection.hidden=false;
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
        sampleSyncSection.hidden=false;
    }
    if(repositories.length===0){
        repositoryAccessHint.hidden=false;
        return;
    }

    activeRepositoryId=selected?.id;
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
    if(checkConnectionAfterWrite){
        updateConnection("github.status");
    }else if(!result?.connection){
        updateQueue();
    }
}

function showConnection({state,username,message,canDisconnect}){
    const connected=state==="connected";
    const connecting=state==="connecting";
    if(connected){
        githubStatus.textContent=`GitHub connected as ${username}`;
    }else if(connecting){
        githubStatus.textContent="Connecting to GitHub…";
    }else{
        githubStatus.textContent=canDisconnect?"GitHub session saved locally":"GitHub not connected";
    }
    githubError.textContent=message??"";
    githubError.hidden=!message;
    connectAction=canDisconnect?"github.status":"github.connect";
    connectButton.textContent=canDisconnect?"Try again":"Connect GitHub";
    connectButton.hidden=connected;
    connectButton.disabled=connecting;
    disconnectButton.hidden=!connected && !canDisconnect;
    disconnectButton.disabled=false;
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
        resetRepositoryOptions();
        if(!connecting){
            updateQueue();
        }
    }
}

async function updateConnection(action){
    const request=++latestRequest;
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
    let status;
    try{
        status=await chrome.runtime.sendMessage(action);
    }catch{
        //the worker may have stopped while the popup was waiting
    }
    if(request===latestRequest){
        showConnection(status??{state:"error",message:"Leet2Git could not check the connection. Try again."});
    }
}

connectButton.addEventListener("click",()=>updateConnection(connectAction));
disconnectButton.addEventListener("click",()=>updateConnection("github.disconnect"));
refreshRepositoriesButton.addEventListener("click",()=>updateRepositories("github.refreshRepositories"));
repositorySelect.addEventListener("change",updateSelectRepositoryButton);
selectRepositoryButton.addEventListener("click",()=>updateRepositories({
    type:"github.selectRepository",
    repositoryId:Number(repositorySelect.value),
    accountId:repositoryAccountId
}));
repositoryName.addEventListener("input",updateRepositoryPreview);
readmeIndexButton.addEventListener("click",toggleReadmeIndex);
sampleSubmissionSelect.addEventListener("change",()=>showSampleResult("Ready to sync"));
sampleSyncButton.addEventListener("click",syncSample);
createRepositoryForm.addEventListener("submit",(event)=>{
    event.preventDefault();
    if(!createRepositoryButton.disabled){
        updateRepositories({
            type:"github.createRepository",
            name:repositoryName.value,
            visibility:repositoryVisibility.value,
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
    }else if(message==="github.statusChanged"){
        if(creatingRepository || synchronizingSample || savingReadmeIndex || retryingQueue){
            //let the write report its result before checking the connection again
            checkConnectionAfterWrite=true;
        }else{
            updateConnection("github.status");
        }
    }
});
updateConnection("github.status");
