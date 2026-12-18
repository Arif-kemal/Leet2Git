import {inspectDescriptionPage} from "./description-diagnostics.js";
import {saveLeetCodeReadout} from "./leetcode-session.js";
import {mountCaptureIndicator} from "./status-indicator.js";
import {readSubmissionPage} from "./submission-page.js";

const submissionPath=/^https:\/\/leetcode\.com(\/problems\/([a-z0-9]+(?:-[a-z0-9]+)*)\/submissions\/([1-9]\d*)\/?)(?=[?#]|$)/;
const descriptionPath=/^https:\/\/leetcode\.com(\/problems\/([a-z0-9]+(?:-[a-z0-9]+)*)\/description\/?)(?=[?#]|$)/;
const openResult="Open one of your LeetCode practice submission results, then press Alt+G.";

export async function showCaptureBadge(target,page,state){
    try{
        const [indicator]=await chrome.scripting.executeScript({target,func:mountCaptureIndicator,args:[null,{page,state}]});
        if(indicator?.result===true){
            await chrome.scripting.insertCSS({target,files:["src/capture/status-indicator.css"]});
        }
    }catch{
        //the document can go away while the capture is being saved
    }
}

async function capture(tab,prepareSync){
    const route=tab?.url?.match(submissionPath);
    const description=tab?.url?.match(descriptionPath);
    if((!route && !description) || !Number.isInteger(tab.id) || tab.id<0){
        return {message:openResult};
    }
    const [,path,problemSlug,submissionId]=route??description;
    const failure={message:route?"Leet2Git could not read this submission. Try again.":"Leet2Git could not inspect this description. Try again."};
    const args=route?[path,problemSlug,submissionId]:[path,problemSlug];
    const [frame]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:readSubmissionPage,args}).catch(()=>[]);
    if(!frame?.result){
        return failure;
    }
    const {result:readout,documentId}=frame;
    if(!readout.diagnostics){
        return readout;
    }
    const target=documentId?{tabId:tab.id,documentIds:[documentId]}:{tabId:tab.id};
    const inspection=description?chrome.scripting.executeScript({target,func:inspectDescriptionPage,args}).catch(()=>[]):undefined;
    const {result,badge,submissions}=await saveLeetCodeReadout(tab.id,problemSlug,submissionId,readout).catch(()=>{
        const message="Capture storage is unavailable. Try again.";
        return {result:{message,diagnostics:readout.diagnostics},badge:{count:null,attention:message}};
    });
    await showCaptureBadge(target,{path,problemSlug},badge);
    const [diagnosticFrame]=await inspection??[];
    if(diagnosticFrame?.result?.descriptionDiagnostics){
        result.descriptionDiagnostics=diagnosticFrame.result.descriptionDiagnostics;
    }
    if(prepareSync && submissions?.length){
        const sync=await prepareSync(submissions,{tabId:tab.id,problemSlug})
            .catch(()=>({syncMessage:"Synchronization is unavailable. Press Alt+G to try again."}));
        Object.assign(result,sync,{syncMessage:[result.syncMessage,sync.syncMessage].filter(Boolean).join(" ")});
    }
    return result;
}

export async function captureSubmission(command,tab,prepareSync){
    if(command!=="capture-submission"){
        return;
    }
    const fixtureUrl=chrome.runtime.getURL("dev/capture-session.html");
    if(Number.isInteger(tab?.id) && (tab.url===fixtureUrl || !tab.url)){
        //let the fixture supply its current problem and result view
        const handled=await chrome.runtime.sendMessage({type:"capture.toggleFixtureSession",tabId:tab.id}).catch(()=>false);
        if(handled===true || tab.url===fixtureUrl){
            return;
        }
    }
    await openCapturePreview(await capture(tab,prepareSync));
}

export async function openCapturePreview(result){
    const key=`capture:${crypto.randomUUID()}`;
    try{
        await chrome.storage.session.set({[key]:result});
        await chrome.windows.create({url:chrome.runtime.getURL(`src/capture/preview.html#${key}`),type:"popup",width:560,height:500});
    }catch{
        await chrome.storage.session.remove(key).catch(()=>{});
        console.warn("Leet2Git could not open the submission preview.");
    }
}
