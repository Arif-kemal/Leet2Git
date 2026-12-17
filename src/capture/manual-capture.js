import {inspectDescriptionPage} from "./description-diagnostics.js";
import {readSubmissionPage} from "./submission-page.js";

const submissionPath=/^https:\/\/leetcode\.com(\/problems\/([a-z0-9]+(?:-[a-z0-9]+)*)\/submissions\/([1-9]\d*)\/?)(?=[?#]|$)/;
const descriptionPath=/^https:\/\/leetcode\.com(\/problems\/([a-z0-9]+(?:-[a-z0-9]+)*)\/description\/?)(?=[?#]|$)/;
const openResult="Open one of your LeetCode practice submission results, then press Alt+G.";

async function capture(tab){
    const route=tab?.url?.match(submissionPath);
    const description=tab?.url?.match(descriptionPath);
    if((!route && !description) || !Number.isInteger(tab.id) || tab.id<0){
        return {message:openResult};
    }
    const [,path,problemSlug,submissionId]=route??description;
    const failure={message:route?"Leet2Git could not read this submission. Try again.":"Leet2Git could not inspect this description. Try again."};
    try{
        const [frame]=await chrome.scripting.executeScript({
            target:{tabId:tab.id},func:route?readSubmissionPage:inspectDescriptionPage,
            args:route?[path,problemSlug,submissionId]:[path,problemSlug]
        });
        return frame?.result??failure;
    }catch{
        return failure;
    }
}

export async function captureSubmission(command,tab){
    if(command!=="capture-submission"){
        return;
    }
    const fixtureUrl=chrome.runtime.getURL("dev/capture-session.html");
    if(Number.isInteger(tab?.id) && (tab.url===fixtureUrl || !tab.url)){
        //the fixture tab owns its session, so it can survive an idle worker
        const handled=await chrome.runtime.sendMessage({type:"capture.toggleFixtureSession",tabId:tab.id}).catch(()=>false);
        if(handled===true || tab.url===fixtureUrl){
            return;
        }
    }
    const result=await capture(tab);
    const key=`capture:${crypto.randomUUID()}`;
    try{
        await chrome.storage.session.set({[key]:result});
        await chrome.windows.create({url:chrome.runtime.getURL(`src/capture/preview.html#${key}`),type:"popup",width:560,height:500});
    }catch{
        await chrome.storage.session.remove(key).catch(()=>{});
        console.warn("Leet2Git could not open the submission preview.");
    }
}
