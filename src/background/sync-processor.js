import {readSyncQueue,removeSyncEntry,syncQueueFailureMessages,updateSyncEntry} from "../storage/sync-queue.js";
import {clearPendingReferenceUpdate,readPendingReferenceUpdate} from "../storage/storage.js";
import {sameQueueDestination} from "./queued-submission.js";
import {classifySyncFailure,maxSyncAttempts,retryDeadline} from "./sync-retry.js";

export const syncQueueAlarm="leet2git.syncQueue";
const minute=60000;
const processingRecovery=5*minute;
const saved={status:"queued",message:"The submission is saved in the synchronization queue."};

function dueAt(entry){
    if(entry.state==="queued" || entry.state==="processing"){
        return 0;
    }
    if(entry.state==="retry" || entry.state==="uncertain"){
        return entry.nextAt??Infinity;
    }
    return Infinity;
}

function retryableByUser(entry){
    return (entry.state==="blocked" || entry.state==="uncertain") &&
        (entry.nextAt===undefined || (entry.state==="blocked" && entry.nextAt<=Date.now())) && entry.failure!=="authentication";
}

async function arm(when){
    if(when===Infinity || when===undefined){
        await chrome.alarms?.clear(syncQueueAlarm);
    }else{
        await chrome.alarms?.create(syncQueueAlarm,{when});
    }
}

async function nextEntry(scope){
    if(!scope.canProcess){
        return {};
    }
    const entries=await readSyncQueue();
    let candidates=entries.filter((entry)=>sameQueueDestination(entry,scope));
    if(!candidates.length){
        return {};
    }
    const pending=await readPendingReferenceUpdate(scope.repository.id);
    if(pending?.accountId!==undefined && pending.accountId!==scope.accountId){
        return {};
    }
    //settle the earlier reference update before attempting any other entry for this repo
    const interrupted=candidates.find(({id})=>id===pending?.queueId);
    if(interrupted){
        candidates=[interrupted];
    }
    const now=Date.now();
    const rateLimit=Math.max(0,...entries.filter((entry)=>entry.accountId===scope.accountId && entry.failure==="rateLimit")
        .map(({nextAt})=>nextAt??0));
    if(rateLimit>now && candidates.some((entry)=>dueAt(entry)<Infinity)){
        return {when:rateLimit};
    }
    const entry=candidates.find((entry)=>dueAt(entry)<=now);
    return entry?{entry,pending}:{when:Math.min(...candidates.map(dueAt))};
}

function safeFailure(error){
    if(error?.outcomeUnknown!==true && ["authentication","repositoryAccess","destinationChanged"].includes(error?.code)){
        return {state:"blocked",failure:error.code};
    }
    if(error?.outcomeUnknown!==true && error?.code==="storage"){
        return {state:"retry",failure:"storage"};
    }
    return classifySyncFailure(error);
}

async function saveFailure(entry,category,verifyFirst){
    const needsVerification=verifyFirst || category.state==="uncertain";
    const canSchedule=category.state!=="blocked";
    const timing={...category,state:"retry"};
    const next=canSchedule?retryDeadline(timing,entry.attempts):undefined;
    const cooldown=category.failure==="rateLimit" && next===undefined?
        retryDeadline(timing,maxSyncAttempts-1):undefined;
    const nextAt=next??(!needsVerification?cooldown:undefined);
    const state=needsVerification?"uncertain":next!==undefined?"retry":"blocked";
    const failure=canSchedule && next===undefined && !needsVerification && !cooldown?"retryLimit":category.failure;
    const message=needsVerification && !["uncertain","authentication","repositoryAccess"].includes(category.failure)?
        `GitHub needs to verify the previous update. ${syncQueueFailureMessages[failure]}`:syncQueueFailureMessages[failure];
    await updateSyncEntry(entry.id,{state,failure,nextAt});
    return {result:{status:needsVerification?"uncertain":state==="retry"?"queued":"failed",message},nextAt,
        pause:canSchedule};
}

export function createSyncProcessor({getScope,execute,settle,notify}){
    let running;
    let requested=false;
    let lastCompleted;
    const retrying=new Set();

    async function attempt(savedEntry,pending){
        if(savedEntry.attempts>=maxSyncAttempts && pending===undefined){
            const reason=syncQueueFailureMessages.retryLimit;
            await updateSyncEntry(savedEntry.id,{state:"blocked",failure:"retryLimit",nextAt:undefined});
            return {result:{status:"failed",message:reason}};
        }
        const entry=await updateSyncEntry(savedEntry.id,{state:"processing",attempts:savedEntry.attempts+1,nextAt:undefined,failure:undefined});
        notify();
        let outcome;
        try{
            outcome=await execute(entry,pending);
        }catch(error){
            return saveFailure(entry,safeFailure(error),pending!==undefined);
        }

        const journal=pending??outcome.pending;
        const repositoryId=entry.repository.id;
        const priorEntry=outcome.verifiedPrevious && journal?.queueId!==entry.id;
        try{
            if(outcome.status==="notPublished"){
                await clearPendingReferenceUpdate(repositoryId);
                return saveFailure(entry,{state:"retry",failure:"notPublished"},false);
            }
            if(journal?.indexState){
                await settle(repositoryId,journal);
            }
            if(!priorEntry){
                //keep the publication evidence until the queue no longer contains the submission
                await removeSyncEntry(entry.id);
            }
        }catch{
            return saveFailure(entry,{state:"retry",failure:"storage"},journal!==undefined);
        }

        const {pending:unused,...result}=outcome;
        if(!priorEntry){
            lastCompleted={scope:{accountId:entry.accountId,repository:entry.repository},result};
        }
        if(journal){
            try{
                await clearPendingReferenceUpdate(repositoryId);
            }catch{
                //a later run can verify the orphaned publication marker
                if(priorEntry){
                    return saveFailure(entry,{state:"retry",failure:"storage"},true);
                }
                return {result,pause:true,nextAt:Date.now()+minute};
            }
        }
        if(priorEntry){
            await updateSyncEntry(entry.id,{state:"queued",attempts:savedEntry.attempts,nextAt:undefined,failure:undefined});
            return {};
        }
        return {result};
    }

    async function drain(preferredId){
        let preferredResult;
        for(;;){
            const {entry,pending,when}=await nextEntry(await getScope());
            if(!entry){
                await arm(when);
                return preferredResult??saved;
            }
            await arm(Date.now()+processingRecovery);
            let outcome;
            try{
                outcome=await attempt(entry,pending);
            }catch{
                //if local storage rejected the state change, leave the record for a later event
                await arm();
                notify();
                return {status:"failed",message:syncQueueFailureMessages.storage};
            }
            notify();
            if(entry.id===preferredId){
                preferredResult??=outcome.result;
            }
            if(outcome.pause){
                const remaining=await nextEntry(await getScope());
                const wakeAt=remaining.entry?Math.min(outcome.nextAt??Infinity,Date.now()+minute):remaining.when;
                await arm(wakeAt);
                return preferredResult??saved;
            }
        }
    }

    function wake(preferredId){
        if(running){
            requested=true;
            return preferredId?Promise.resolve(saved):running;
        }
        running=drain(preferredId).catch(()=>({status:"failed",message:syncQueueFailureMessages.storage})).finally(()=>{
            running=undefined;
            if(requested){
                requested=false;
                void wake();
            }
        });
        return running;
    }

    async function resumeAuthentication(){
        if(running){
            await running;
        }
        const {accountId}=await getScope();
        for(const entry of await readSyncQueue()){
            if(entry.accountId===accountId && entry.failure==="authentication"){
                await updateSyncEntry(entry.id,{state:"queued",attempts:0,nextAt:undefined,failure:undefined});
            }
        }
        notify();
        return wake();
    }

    async function status(){
        const scope=await getScope();
        const entries=await readSyncQueue();
        const visible=entries.filter((entry)=>sameQueueDestination(entry,scope));
        const waitingCount=entries.length-visible.length;
        const pending=scope.canProcess && visible.length?await readPendingReferenceUpdate(scope.repository.id):undefined;
        const foreignPending=pending?.accountId!==undefined && pending.accountId!==scope.accountId;
        const projected=visible.map(({id,submission,state,failure,nextAt})=>({id,
            label:`${submission.problemTitle} · ${submission.language} · ${submission.status}`,state,
            message:syncQueueFailureMessages[failure],nextAt,canRetry:scope.canProcess && !foreignPending && retryableByUser({state,failure,nextAt})}));
        const waitingMessage=foreignPending?"An earlier GitHub update is waiting for its original account.":
            !scope.accountId && waitingCount?"Waiting for GitHub authentication.":
            waitingCount?"Some submissions are waiting for their original GitHub account and repository.":
            !scope.canProcess && visible.length?"Select the development test repository to continue.":undefined;
        return {available:true,accountId:scope.accountId,repositoryId:scope.repository?.id,entries:projected,waitingCount,waitingMessage,
            lastResult:sameQueueDestination(lastCompleted?.scope,scope)?lastCompleted.result:undefined};
    }

    async function retryEntry({id,accountId,repositoryId}){
        const scope=await getScope();
        const entry=(await readSyncQueue()).find((item)=>item.id===id);
        if(!scope.canProcess || scope.accountId!==accountId || scope.repository.id!==repositoryId || !sameQueueDestination(entry,scope)){
            return {status:"failed",message:"Select the original GitHub account and test repository to retry this sample."};
        }
        if(!retryableByUser(entry)){
            return {status:"failed",message:"This submission is already queued or waiting for its retry deadline."};
        }
        await updateSyncEntry(id,{state:"queued",attempts:0,nextAt:undefined,failure:undefined});
        notify();
        return wake(id);
    }

    async function retry(input){
        const {id}=input;
        if(retrying.has(id)){
            return saved;
        }
        retrying.add(id);
        try{
            return await retryEntry(input);
        }finally{
            retrying.delete(id);
        }
    }

    return {wake,status,retry,resumeAuthentication};
}
