import {readSubmissionPage} from "./submission-page.js";

const submissionPath=/^https:\/\/leetcode\.com(\/problems\/([a-z0-9]+(?:-[a-z0-9]+)*)\/submissions\/([1-9]\d*)\/?)(?=[?#]|$)/;
const openResult="Open one of your LeetCode practice submission results, then press Alt+G.";

async function capture(tab){
    const route=tab?.url?.match(submissionPath);
    if(!route || !Number.isInteger(tab.id) || tab.id<0){
        return {message:openResult};
    }
    const [,path,problemSlug,submissionId]=route;
    try{
        const [frame]=await chrome.scripting.executeScript({
            target:{tabId:tab.id},func:readSubmissionPage,args:[path,problemSlug,submissionId]
        });
        return frame?.result??{message:"Leet2Git could not read this submission. Try again."};
    }catch{
        return {message:"Leet2Git could not read this submission. Try again."};
    }
}

export async function captureSubmission(command,tab){
    if(command!=="capture-submission"){
        return;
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
