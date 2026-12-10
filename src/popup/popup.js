const githubStatus=document.getElementById("github-status");
const githubError=document.getElementById("github-error");
const connectButton=document.getElementById("github-connect");
const disconnectButton=document.getElementById("github-disconnect");
let connectAction="github.connect";
let latestRequest=0;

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
}

async function updateConnection(action){
    const request=++latestRequest;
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
chrome.runtime.onMessage.addListener((message,sender)=>{
    if(message==="github.statusChanged" && sender.id===chrome.runtime.id &&
        sender.url===chrome.runtime.getURL("src/background/service-worker.js")){
        updateConnection("github.status");
    }
});
updateConnection("github.status");
