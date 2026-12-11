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
const repositoryName=document.getElementById("github-repository-name");
const repositoryVisibility=document.getElementById("github-repository-visibility");
const repositoryPreview=document.getElementById("github-repository-preview");
const createRepositoryButton=document.getElementById("github-create-repository");
const repositoryCreationStatus=document.getElementById("github-repository-creation-status");
const createdRepositoryLink=document.getElementById("github-created-repository");
let connectAction="github.connect";
let latestRequest=0;
let latestRepositoryRequest=0;
let connectedUsername;
let repositoryAccountId;
let activeRepositoryId;
let creatingRepository=false;
let checkConnectionAfterCreation=false;
let refreshBeforeCreate=false;

function resetRepositoryOptions(){
    activeRepositoryId=undefined;
    repositoryAccessHint.hidden=true;
    repositoryPicker.hidden=true;
    selectRepositoryButton.hidden=true;
    selectedRepository.textContent="";
    repositorySelect.replaceChildren();
}

function updateSelectRepositoryButton(){
    selectRepositoryButton.disabled=repositorySelect.disabled || Number(repositorySelect.value)===activeRepositoryId;
}

function updateRepositoryControls(busy){
    repositorySelect.disabled=busy || repositoryPicker.hidden;
    updateSelectRepositoryButton();
    refreshRepositoriesButton.disabled=busy;
    createRepositoryButton.disabled=busy || !repositoryAccountId || refreshBeforeCreate;
    disconnectButton.disabled=creatingRepository;
    repositoryName.disabled=creatingRepository;
    repositoryVisibility.disabled=creatingRepository;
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

function showRepositoryOptions({repositories,selected,selectionUnavailable}){
    resetRepositoryOptions();
    if(selected){
        selectedRepository.textContent=`Selected ${selected.owner}/${selected.name}`;
    }else if(selectionUnavailable){
        selectedRepository.textContent="Your previously selected repository is unavailable.";
    }else{
        selectedRepository.textContent="No repository selected.";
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
    if(checkConnectionAfterCreation){
        updateConnection("github.status");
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
    }
}

async function updateConnection(action){
    const request=++latestRequest;
    latestRepositoryRequest++;
    creatingRepository=false;
    checkConnectionAfterCreation=false;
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
    if(message==="github.statusChanged" && sender.id===chrome.runtime.id &&
        sender.url===chrome.runtime.getURL("src/background/service-worker.js")){
        if(creatingRepository){
            //let the creation response report a created repository before checking the connection again
            checkConnectionAfterCreation=true;
        }else{
            updateConnection("github.status");
        }
    }
});
updateConnection("github.status");
