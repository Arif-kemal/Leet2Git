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
let connectAction="github.connect";
let latestRequest=0;
let latestRepositoryRequest=0;
let repositoryAccountId;
let activeRepositoryId;

function resetRepositoryOptions(){
    repositoryAccountId=undefined;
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

async function updateRepositories(message){
    const request=++latestRepositoryRequest;
    const selecting=message?.type==="github.selectRepository";
    repositoryStatus.textContent=selecting?"Saving repository selection…":"Loading repositories…";
    repositorySelect.disabled=true;
    selectRepositoryButton.disabled=true;
    refreshRepositoriesButton.disabled=true;
    let result;
    try{
        result=await chrome.runtime.sendMessage(message);
    }catch{
        //refresh can wake the worker if it stopped while the popup was waiting
    }
    if(request!==latestRepositoryRequest){
        return;
    }
    resetRepositoryOptions();
    refreshRepositoriesButton.disabled=false;
    if(result?.connection){
        showConnection(result.connection);
        return;
    }
    if(!result?.repositories){
        repositoryStatus.textContent=result?.message??"Leet2Git could not load repositories. Try refreshing.";
        return;
    }

    const {repositories,selected,selectionUnavailable}=result;
    const successMessage=selecting?"Repository selected successfully":message==="github.refreshRepositories"?"Repositories refreshed":"";
    repositoryStatus.textContent=result.message??successMessage;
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

    repositoryAccountId=result.accountId;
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
    repositorySelect.disabled=false;
    selectRepositoryButton.hidden=false;
    updateSelectRepositoryButton();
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
    repositorySection.hidden=true;
    resetRepositoryOptions();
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
chrome.runtime.onMessage.addListener((message,sender)=>{
    if(message==="github.statusChanged" && sender.id===chrome.runtime.id &&
        sender.url===chrome.runtime.getURL("src/background/service-worker.js")){
        updateConnection("github.status");
    }
});
updateConnection("github.status");
