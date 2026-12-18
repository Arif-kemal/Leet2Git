import {inspectDescriptionPage} from "./description-diagnostics.js";
import {captureSessionTabs,changeCaptureActivity,closeLeetCodeSession,markCapturesQueued,readVerifiedCaptures,saveLeetCodeReadout} from "./leetcode-session.js";
import {openCapturePreview,showCaptureBadge} from "./manual-capture.js";
import {observeLeetCodePage} from "./observe-submissions.js";
import {readSubmissionPage} from "./submission-page.js";

const preference="experimentalLeetCodeCapture";
const origin="https://leetcode.com";
const problemPage=/^https:\/\/leetcode\.com(\/problems\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/[^?#]*)?)(?=[?#]|$)/;

function pageFor(url){
    const match=typeof url==="string" && url.match(problemPage);
    if(match){
        const [,path,problemSlug]=match;
        return {path,problemSlug};
    }
}

export function createLiveCapture(prepareSync){
    const tabWork=new Map();

    function inTab(tabId,work){
        const operation=(tabWork.get(tabId)??Promise.resolve()).catch(()=>{}).then(work).finally(()=>{
            if(tabWork.get(tabId)===operation){
                tabWork.delete(tabId);
            }
        });
        tabWork.set(tabId,operation);
        return operation;
    }

    async function enabled(){
        return (await chrome.storage.local.get(preference))[preference]===true;
    }

    async function stop(tabId,activity){
        await changeCaptureActivity(tabId,()=>undefined);
        if(activity.documentId){
            await chrome.scripting.executeScript({target:{tabId,documentIds:[activity.documentId]},func:observeLeetCodePage,
                args:[activity.problemSlug]}).catch(()=>{});
        }
    }

    async function setEnabled(value){
        await chrome.storage.local.set({[preference]:value});
        if(!value){
            await Promise.all((await captureSessionTabs()).map((tabId)=>inTab(tabId,async()=>{
                const activity=await changeCaptureActivity(tabId);
                if(activity){
                    await stop(tabId,activity);
                }
            })));
        }
        return value;
    }

    async function attach(tabId,page,activity){
        const [frame]=await chrome.scripting.executeScript({target:{tabId},func:readSubmissionPage,
            args:[page.path,page.problemSlug,null,{install:true}]}).catch(()=>[]);
        if(frame?.result!==true || !frame.documentId || frame.documentId===activity.documentId){
            return;
        }
        const target={tabId,documentIds:[frame.documentId]};
        await showCaptureBadge(target,page,{active:true,note:"Waiting for a completed result."});
        await changeCaptureActivity(tabId,()=>({...activity,documentId:frame.documentId}));
        const [observer]=await chrome.scripting.executeScript({target,func:observeLeetCodePage,
            args:[page.problemSlug,activity.id,page.path]}).catch(()=>[]);
        if(observer?.result!==true){
            await changeCaptureActivity(tabId,()=>({...activity,documentId:undefined}));
            await showCaptureBadge(target,page,{active:true,attention:"Reload this problem to restore the capture session."});
        }
    }

    function toggle(tab){
        const page=pageFor(tab?.url);
        if(!page || !Number.isInteger(tab.id) || tab.id<0){
            return false;
        }
        return inTab(tab.id,async()=>{
            if(!await enabled()){
                return false;
            }
            const activity=await changeCaptureActivity(tab.id);
            if(activity?.problemSlug===page.problemSlug){
                await stop(tab.id,activity);
            }else{
                const started={id:crypto.randomUUID(),problemSlug:page.problemSlug,queuedIds:[]};
                await changeCaptureActivity(tab.id,()=>started);
                await attach(tab.id,page,started);
            }
            return true;
        });
    }

    function tabUpdated(tabId,change,tab){
        if(!change.url && change.status!=="complete"){
            return;
        }
        return inTab(tabId,async()=>{
            const activity=await changeCaptureActivity(tabId);
            if(!activity){
                return;
            }
            const page=pageFor(change.url??tab.url);
            if(page?.problemSlug!==activity.problemSlug || !await enabled()){
                await stop(tabId,activity);
            }else if(change.status==="complete"){
                await attach(tabId,page,activity);
            }
        });
    }

    async function reviewOrCapture(tabId,activity,page,message){
        const routeId=page.path.match(/\/submissions\/([1-9]\d*)\/?$/)?.[1];
        const readout=message.readout;
        const submissionId=readout.attempt?.submissionId??routeId;
        if(submissionId!==undefined && (typeof submissionId!=="string" || !/^[1-9]\d{0,127}$/.test(submissionId) ||
            (routeId && submissionId!==routeId))){
            return {active:true};
        }
        const {problemSlug,path}=page;
        const {result,badge,submissions,outcome}=await saveLeetCodeReadout(tabId,problemSlug,submissionId,readout);
        const source={tabId,problemSlug,sessionId:activity.id};
        const details=message.action==="details";
        const candidates=details || outcome==="completed"?await readVerifiedCaptures(source):submissions;
        const pending=candidates.filter(({submissionId})=>!activity.queuedIds.includes(submissionId));
        if(pending.length){
            const {sync,syncMessage,queued}=await prepareSync(pending,source);
            if(queued){
                await markCapturesQueued({...source,submissionIds:pending.map(({submissionId})=>submissionId)});
            }
            result.sync=sync;
            result.syncMessage=[result.syncMessage,syncMessage].filter(Boolean).join(" ");
        }
        if(badge.pendingDetails){
            result.message="Open Description in this tab to add the problem details.";
        }
        if(details){
            if(/^\/problems\/[^/]+\/description\/?$/.test(path)){
                const [frame]=await chrome.scripting.executeScript({target:{tabId,documentIds:[activity.documentId]},
                    func:inspectDescriptionPage,args:[path,problemSlug]}).catch(()=>[]);
                result.descriptionDiagnostics=frame?.result?.descriptionDiagnostics;
            }
            await openCapturePreview(result);
        }
        const note=result.sync?"Review the GitHub destination before the first synchronization.":
            result.syncMessage || (submissionId || readout.message || badge.pendingDetails?result.message:"Waiting for a completed result.");
        return {active:true,badge:{...badge,active:true,review:!!result.sync,attention:undefined,note}};
    }

    function handleMessage(message,sender,sendResponse){
        if(message?.type!=="capture.liveSession" || sender.id!==chrome.runtime.id || sender.origin!==origin || sender.frameId!==0 ||
            !Number.isInteger(sender.tab?.id) || !sender.documentId || (sender.documentLifecycle && sender.documentLifecycle!=="active") ||
            !["observe","details","leave"].includes(message.action) || (message.action!=="leave" && !message.readout?.diagnostics)){
            return false;
        }
        const tabId=sender.tab.id;
        inTab(tabId,async()=>{
            const activity=await changeCaptureActivity(tabId);
            if(!activity || activity.id!==message.sessionId || activity.documentId!==sender.documentId){
                return {active:false};
            }
            const page=pageFor(sender.url);
            if(message.action==="leave" || page?.problemSlug!==activity.problemSlug || !await enabled()){
                await changeCaptureActivity(tabId,()=>undefined);
                return {active:false};
            }
            return reviewOrCapture(tabId,activity,page,message);
        }).then(sendResponse,()=>sendResponse({active:true,badge:{active:true,count:null,attention:"Capture is unavailable. Open capture details to try again."}}));
        return true;
    }

    return {enabled,setEnabled,toggle,tabUpdated,handleMessage,close:(tabId)=>inTab(tabId,()=>closeLeetCodeSession(tabId))};
}
