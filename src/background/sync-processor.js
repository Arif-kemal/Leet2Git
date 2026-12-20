import {approveQueuedVisibility,readSyncQueue,removeSyncEntry,resumeQueuedAuthentication,snapshotSyncQueue,syncQueueFailureMessages,updateSyncEntry} from "../storage/sync-queue.js";
import {clearPendingReferenceUpdate,readAutomaticSyncPaused,readPendingReferenceUpdate,saveAutomaticSyncPaused} from "../storage/storage.js";
import {sameRepository} from "./queued-submission.js";
import {isVisibility} from "../github/repositories.js";
import {classifySyncFailure,maxSyncAttempts,retryDeadline} from "./sync-retry.js";

export const syncQueueAlarm="leet2git.syncQueue";
const minute=60000;
const processingRecovery=5*minute;
const saved={status:"queued",message:"The submission is saved in the synchronization queue."};
const busy={status:"queued",message:"Synchronization is already in progress."};
const nothing={status:"unchanged",message:"No eligible submissions to synchronize."};

function selectedScope(scope){
    return Number.isSafeInteger(scope.accountId) && scope.accountId>0 &&
        Number.isSafeInteger(scope.repository?.id) && scope.repository.id>0;
}

function matchesRequest(scope,{accountId,repositoryId}){
    return selectedScope(scope) && scope.accountId===accountId && scope.repository.id===repositoryId;
}

function eligibleDestination(entry,scope){
    return scope.canProcess && sameRepository(entry,scope) && (!entry.submission.isSample || scope.canProcessSamples!==false);
}

function scopeWarning(scope){
    return scope.accountId?"Select the original repository before continuing.":"Connect GitHub before synchronizing.";
}

function accountCooldown(entries,accountId){
    let deadline=0;
    for(const entry of entries){
        if(entry.accountId===accountId && entry.failure==="rateLimit"){
            deadline=Math.max(deadline,entry.nextAt??0);
        }
    }
    return deadline;
}

function rateWaiting(nextAt){
    return {status:"queued",message:"GitHub rate limited synchronization. Wait until the next eligible retry time.",nextAt};
}

function dueAt(entry){
    if(entry.state==="queued" || entry.state==="processing"){
        return 0;
    }
    if(entry.state==="retry" || entry.state==="uncertain"){
        return entry.nextAt??Infinity;
    }
    return Infinity;
}

function reviewDestination(repository){
    if(isVisibility(repository?.visibility)){
        return `${repository.owner}/${repository.name} (${repository.visibility})`;
    }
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

async function nextEntry(getScope,manual){
    const entries=await readSyncQueue();
    if(!entries.length){
        return {};
    }
    const scope=await getScope();
    if(manual && !sameRepository(manual.scope,scope)){
        return {scopeChanged:true};
    }
    if(!scope.canProcess){
        return {};
    }
    if(!manual && await readAutomaticSyncPaused(scope.accountId,scope.repository.id)){
        return {paused:true};
    }
    let candidates=entries.filter((entry)=>eligibleDestination(entry,scope));
    if(!candidates.length){
        return {};
    }
    const pending=await readPendingReferenceUpdate(scope.repository.id);
    if(pending?.accountId!==undefined && pending.accountId!==scope.accountId){
        return {};
    }
    //settle the earlier reference update before attempting any other entry for this repo
    const interrupted=entries.find(({id})=>id===pending?.queueId);
    if(interrupted){
        if(!eligibleDestination(interrupted,scope)){
            return {};
        }
        candidates=[interrupted];
    }
    if(manual){
        candidates=candidates.filter(({id})=>manual.ids.has(id));
    }
    const now=Date.now();
    const rateLimit=accountCooldown(entries,scope.accountId);
    if(rateLimit>now && candidates.some((entry)=>dueAt(entry)<Infinity)){
        return {when:rateLimit,rateLimit};
    }
    const entry=candidates.find((entry)=>dueAt(entry)<=now);
    return entry?{entry,pending}:{when:Math.min(...candidates.map(dueAt))};
}

function safeFailure(error){
    if(error?.outcomeUnknown!==true && ["authentication","repositoryAccess","destinationChanged","visibilityChanged"].includes(error?.code)){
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
    const hasServerDeadline=category.retryAfterMs!==undefined || category.retryAt!==undefined;
    const cooldown=(category.failure==="rateLimit" || (needsVerification && hasServerDeadline)) && next===undefined?
        retryDeadline(timing,maxSyncAttempts-1):undefined;
    const nextAt=next??cooldown;
    const state=needsVerification && cooldown===undefined?"uncertain":next!==undefined?"retry":"blocked";
    const failure=canSchedule && next===undefined && !needsVerification && !cooldown?"retryLimit":category.failure;
    const message=needsVerification && !["uncertain","authentication","repositoryAccess"].includes(category.failure)?
        `GitHub needs to verify the previous update. ${syncQueueFailureMessages[failure]}`:syncQueueFailureMessages[failure];
    await updateSyncEntry(entry.id,{state,failure,nextAt});
    return {result:{status:needsVerification?"uncertain":state==="retry"?"queued":"failed",message,
        ...(nextAt!==undefined?{nextAt}:{})},nextAt,
        pause:canSchedule};
}

export function createSyncProcessor({getScope,execute,settle,notify}){
    let running;
    let requested=false;
    let lastCompleted;
    let active;
    let manualPass;
    let controls=Promise.resolve();

    function control(work){
        const operation=controls.then(work);
        controls=operation.then(()=>{},()=>{});
        return operation;
    }

    function claimNext(manual){
        return control(async()=>{
            const plan=manual?.stopped?{paused:true}:await nextEntry(getScope,manual);
            const {entry,pending}=plan;
            if(!entry){
                if(!manual){
                    await arm(plan.when);
                }
                return plan;
            }
            if(entry.attempts>=maxSyncAttempts && pending===undefined){
                await updateSyncEntry(entry.id,{state:"blocked",failure:"retryLimit",nextAt:undefined});
                return {...plan,result:{status:"failed",message:syncQueueFailureMessages.retryLimit}};
            }
            await arm(Date.now()+processingRecovery);
            //the pause setting and the next claim share a short local operation
            active=await updateSyncEntry(entry.id,{state:"processing",attempts:entry.attempts+1,nextAt:undefined,failure:undefined});
            return {...plan,entry:active,previousAttempts:entry.attempts};
        });
    }

    async function attempt(entry,pending,previousAttempts){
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
            await updateSyncEntry(entry.id,{state:"queued",attempts:previousAttempts,nextAt:undefined,failure:undefined});
            return {};
        }
        return {result};
    }

    function scheduleAutomatic(outcome){
        return control(async()=>{
            const next=await nextEntry(getScope);
            if(!next.entry){
                await arm(next.when);
                return;
            }
            await arm(Math.min(outcome?.nextAt??Infinity,Date.now()+minute));
            if(!outcome?.pause){
                requested=true;
            }
        });
    }

    async function drain(preferredId,manual){
        manualPass=manual;
        let preferredResult;
        let completed=0;
        let published=false;
        let interrupted;
        while(!manual || manual.ids.size){
            const plan=await claimNext(manual);
            const {entry,pending,previousAttempts}=plan;
            if(!entry){
                if(!manual){
                    return preferredResult??(plan.paused?{...saved,message:"Automatic synchronization is paused. The submission is saved."}:saved);
                }
                if(plan.rateLimit){
                    interrupted=rateWaiting(plan.rateLimit);
                }else if(plan.scopeChanged){
                    interrupted={status:"failed",message:"The selected GitHub account or repository changed."};
                }else if(plan.paused){
                    interrupted={status:"queued",message:"Synchronization paused. The remaining submissions are saved."};
                }
                break;
            }
            notify();
            let outcome;
            try{
                outcome=plan.result?{result:plan.result}:await attempt(entry,pending,previousAttempts);
            }finally{
                active=undefined;
                notify();
            }
            const {result}=outcome;
            if(manual && result){
                manual.ids.delete(entry.id);
                if(result.status==="synced" || result.status==="unchanged"){
                    completed++;
                    published ||= result.status==="synced";
                }else{
                    interrupted=result;
                }
            }
            if(entry.id===preferredId){
                preferredResult??=result;
            }
            if(outcome.pause){
                await scheduleAutomatic(outcome);
                return preferredResult??(manual?manualResult(completed,published,interrupted):saved);
            }
        }
        await scheduleAutomatic();
        return preferredResult??manualResult(completed,published,interrupted);
    }

    function manualResult(completed,published,interrupted){
        if(interrupted){
            return completed?{...interrupted,message:`Processed ${completed} ${completed===1?"submission":"submissions"}. ${interrupted.message}`}:
                interrupted;
        }
        if(!completed){
            return nothing;
        }
        return published?{status:"synced",message:`Synchronization completed for ${completed} ${completed===1?"submission":"submissions"}.`}:
            {status:"unchanged",message:"Nothing to update."};
    }

    function start(work){
        running=work().catch(async()=>{
            await control(()=>arm()).catch(()=>{});
            return {status:"failed",message:syncQueueFailureMessages.storage};
        }).finally(()=>{
            running=undefined;
            manualPass=undefined;
            notify();
            if(requested){
                requested=false;
                void wake();
            }
        });
        return running;
    }

    function wake(preferredId){
        if(running){
            requested=true;
            return preferredId?Promise.resolve(saved):running;
        }
        return start(()=>drain(preferredId));
    }

    function restore(){
        return control(async()=>{
            if(running){
                return true;
            }
            const next=await nextEntry(getScope);
            if(!next.entry){
                await arm(next.when);
            }
            return !!next.entry;
        }).then((ready)=>ready?wake():undefined);
    }

    async function resumeAuthentication(accountId){
        if(running){
            await running;
        }
        if((await getScope()).accountId!==accountId){
            return;
        }
        await resumeQueuedAuthentication(accountId);
        notify();
        return restore();
    }

    async function status(){
        const scope=await getScope();
        const entries=await readSyncQueue();
        const visible=entries.filter((entry)=>sameRepository(entry,scope));
        const waitingCount=entries.length-visible.length;
        const canControl=selectedScope(scope);
        const automaticPaused=canControl && await readAutomaticSyncPaused(scope.accountId,scope.repository.id);
        const rateLimit=accountCooldown(entries,scope.accountId);
        const nextRetryAt=rateLimit>Date.now()?rateLimit:undefined;
        const pending=scope.canProcess && visible.length?await readPendingReferenceUpdate(scope.repository.id):undefined;
        const foreignPending=pending?.accountId!==undefined && pending.accountId!==scope.accountId;
        const projected=visible.map((entry)=>{
            const {id,submission,state,failure,nextAt}=entry;
            const changed=failure==="visibilityChanged";
            const review=changed?reviewDestination(scope.repository):undefined;
            return {id,...(review?{review}:{}),
                label:`${submission.problemTitle} · ${submission.language} · ${submission.status}`,state,
                message:changed && !review?"Refresh repositories to check visibility.":syncQueueFailureMessages[failure],
                nextAt,canRetry:(!changed || !!review) && eligibleDestination(entry,scope) && !foreignPending &&
                    nextRetryAt===undefined && retryableByUser(entry)};
        });
        const waitingMessage=foreignPending?"An earlier GitHub update is waiting for its original account.":
            !scope.accountId && waitingCount?"Waiting for GitHub authentication.":
            waitingCount?"Some submissions are waiting for their original GitHub account and repository.":
            visible.some((entry)=>!eligibleDestination(entry,scope))?"Sample submissions require the unpacked extension and the development test repository.":undefined;
        return {available:true,accountId:scope.accountId,repositoryId:scope.repository?.id,entries:projected,waitingCount,waitingMessage,
            canControl,automaticPaused,running:!!running,nextRetryAt,
            lastResult:sameRepository(lastCompleted?.scope,scope)?lastCompleted.result:undefined};
    }

    async function setPaused(input){
        const result=await control(async()=>{
            const scope=await getScope();
            if(!matchesRequest(scope,input)){
                return {message:scopeWarning(scope)};
            }
            const {accountId,repositoryId,paused}=input;
            if(await readAutomaticSyncPaused(accountId,repositoryId)!==paused){
                await saveAutomaticSyncPaused(accountId,repositoryId,paused);
                if(paused && manualPass && sameRepository(manualPass.scope,scope)){
                    manualPass.stopped=true;
                }
            }
            if(paused && !active){
                await arm().catch(()=>{});
            }
            return {automaticPaused:paused};
        });
        if(result.automaticPaused!==undefined){
            notify();
            if(!result.automaticPaused){
                void wake();
            }
        }
        return result;
    }

    function syncNow(input){
        if(running){
            return Promise.resolve(busy);
        }
        return start(async()=>{
            const startedAt=Date.now();
            const snapshot=snapshotSyncQueue();
            const entries=await snapshot;
            const scope=await getScope();
            if(!matchesRequest(scope,input)){
                return {status:"failed",message:scopeWarning(scope)};
            }
            if(!scope.canProcess){
                return nothing;
            }
            const rateLimit=accountCooldown(entries,scope.accountId);
            if(rateLimit>startedAt){
                return rateWaiting(rateLimit);
            }
            //only work that was eligible when the user clicked belongs to this pass
            const ids=new Set(entries.filter((entry)=>eligibleDestination(entry,scope) && dueAt(entry)<=startedAt).map(({id})=>id));
            return ids.size?drain(undefined,{scope:{accountId:scope.accountId,repository:scope.repository},ids}):nothing;
        });
    }

    async function retryEntry(input){
        const {id}=input;
        const scope=await getScope();
        const entries=await readSyncQueue();
        const entry=entries.find((item)=>item.id===id);
        if(!matchesRequest(scope,input) || !eligibleDestination(entry,scope)){
            return {status:"failed",message:scopeWarning(scope)};
        }
        const rateLimit=accountCooldown(entries,scope.accountId);
        if(rateLimit>Date.now()){
            return {status:"failed",message:"GitHub rate limited synchronization. Wait until the retry deadline.",nextAt:rateLimit};
        }
        if(!retryableByUser(entry)){
            return {status:"failed",message:"This submission is already queued or waiting for its retry deadline."};
        }
        const pending=await readPendingReferenceUpdate(scope.repository.id);
        if((pending?.accountId!==undefined && pending.accountId!==scope.accountId) ||
            (pending?.queueId!==id && entries.some((item)=>item.id===pending?.queueId))){
            return {status:"failed",message:"Verify the earlier GitHub update before retrying this submission."};
        }
        if(entry.failure==="visibilityChanged"){
            if(!input.review || input.review!==reviewDestination(scope.repository) ||
                !await approveQueuedVisibility(id,scope.repository.visibility)){
                return {status:"failed",message:"Refresh repositories and review the destination again."};
            }
        }else{
            await updateSyncEntry(id,{state:"queued",attempts:0,nextAt:undefined,failure:undefined});
        }
        notify();
        return drain(id,{scope:{accountId:scope.accountId,repository:scope.repository},ids:new Set([id])});
    }

    function retry(input){
        return running?Promise.resolve(busy):start(()=>retryEntry(input));
    }

    return {wake,restore,status,setPaused,syncNow,retry,resumeAuthentication};
}
