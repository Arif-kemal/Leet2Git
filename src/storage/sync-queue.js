import {isVisibility} from "../github/repositories.js";
import {normalizeSubmission} from "../github/submission.js";
import {submissionFolder} from "../github/submission-files.js";

const queueKey="githubSyncQueue";
const version=1;
const maxEntries=50;
const maxBytes=2*1024*1024;
const stateReserveBytes=128;
const states=["queued","processing","retry","blocked","uncertain"];
const mutableFields=["state","attempts","nextAt","failure"];
let pendingMutation=Promise.resolve();

export const syncQueueFailureMessages=Object.freeze({
    network:"Waiting for connection.",
    rateLimit:"GitHub rate limited synchronization.",
    temporaryGitHub:"GitHub is temporarily unavailable. A retry is scheduled.",
    authentication:"Waiting for GitHub authentication.",
    destinationChanged:"Select the original repository to continue.",
    visibilityChanged:"Refresh repositories and review the visibility before sending this submission.",
    repositoryAccess:"Repository access required.",
    fileConflict:"Files in GitHub conflict with this submission.",
    branchProtected:"GitHub protects this branch.",
    branchChanged:"The GitHub branch changed. Review it and retry.",
    invalidData:"The submission or repository data could not be verified.",
    initialCommitRequired:"Create an initial commit in the repository before retrying.",
    retryLimit:"The automatic retry limit was reached. Review the submission and retry.",
    notPublished:"The previous commit is absent. A separate retry is scheduled.",
    uncertain:"Leet2Git needs to verify the previous GitHub update.",
    storage:"Leet2Git could not save the synchronization result. Check the queue and retry.",
    unknown:"GitHub rejected synchronization. Review the repository and retry."
});

export class SyncQueueError extends Error{
    constructor(code,message){
        super(message);
        this.code=code;
    }
}

function positiveId(value){
    return Number.isSafeInteger(value) && value>0;
}

function queueId(value){
    return typeof value==="string" && value.length===36 &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

function nonnegativeInteger(value){
    return Number.isSafeInteger(value) && value>=0;
}

function submissionData({accountId,repository,submission}){
    const {id,owner,name,visibility}=repository??{};
    if((visibility!==undefined && !isVisibility(visibility)) || !positiveId(accountId) || !positiveId(id) || typeof owner!=="string" || !owner || owner.length>100 ||
        /[^a-z0-9_-]/i.test(owner) || typeof name!=="string" || !name || name.length>100 ||
        /[^a-z0-9._-]/i.test(name) || name==="." || name===".."){
        throw new SyncQueueError("invalid","A queued submission requires a valid GitHub account and repository.");
    }
    const normalized=normalizeSubmission(submission);
    submissionFolder(normalized);
    //old records stay readable but need a visibility review before upload
    return {accountId,repository:{id,owner,name,...(visibility!==undefined?{visibility}:{})},submission:normalized};
}

function processingData({state,attempts,nextAt,failure}){
    if(!states.includes(state) || !nonnegativeInteger(attempts) ||
        (nextAt!==undefined && !nonnegativeInteger(nextAt)) ||
        (failure!==undefined && (typeof failure!=="string" || !Object.hasOwn(syncQueueFailureMessages,failure)))){
        throw new SyncQueueError("invalid","The synchronization queue status is invalid.");
    }
    const processing={state,attempts};
    if(nextAt!==undefined){
        processing.nextAt=nextAt;
    }
    if(failure!==undefined){
        processing.failure=failure;
    }
    return processing;
}

function matchesFields(stored,valid){
    return Object.keys(stored).length===Object.keys(valid).length &&
        Object.entries(valid).every(([key,value])=>Object.hasOwn(stored,key) && stored[key]===value);
}

function queueScope({accountId,repository,submission}){
    const source=submission.isSample?`sample/${submission.language}`:"submission";
    return `${accountId}/${repository.id}/${source}/${submission.submissionId}`;
}

function validateStoredEntries(entries){
    const ids=new Set();
    const scopes=new Set();
    for(const entry of entries){
        const {id,createdAt,repository,submission}=entry;
        const data=submissionData(entry);
        const processing=processingData(entry);
        const scope=queueScope(data);
        if(!queueId(id) || !nonnegativeInteger(createdAt) || ids.has(id) || scopes.has(scope) ||
            !matchesFields(repository,data.repository) || !matchesFields(submission,data.submission) ||
            !matchesFields(entry,{id,createdAt,accountId:data.accountId,repository,submission,...processing})){
            throw new SyncQueueError("invalid","The synchronization queue entry is invalid.");
        }
        ids.add(id);
        scopes.add(scope);
    }
}

async function readStoredQueue(){
    let stored;
    try{
        stored=(await chrome.storage.local.get(queueKey))[queueKey];
    }catch{
        throw new SyncQueueError("storage","Leet2Git could not read the synchronization queue.");
    }
    if(stored===undefined){
        return [];
    }
    try{
        if(stored?.version===version && Array.isArray(stored.entries) && stored.entries.length<=maxEntries &&
            matchesFields(stored,{version,entries:stored.entries})){
            validateStoredEntries(stored.entries);
            return stored.entries;
        }
    }catch{
        //keep the saved records intact when their format cannot be verified
    }
    throw new SyncQueueError("invalid","The saved synchronization queue is invalid. Existing entries were preserved.");
}

async function saveQueue(entries,reservedBytes=0){
    const record={version,entries};
    const size=new TextEncoder().encode(JSON.stringify(record)).length;
    if(entries.length>maxEntries || size+reservedBytes>maxBytes){
        throw new SyncQueueError("limit","The synchronization queue is full. Existing entries were preserved.");
    }
    try{
        await chrome.storage.local.set({[queueKey]:record});
    }catch{
        throw new SyncQueueError("storage","Leet2Git could not save the synchronization queue.");
    }
}

function modifyQueue(modify,checkDestination){
    const operation=pendingMutation.then(async()=>{
        const entries=await readStoredQueue();
        const {value,changed,reservedBytes}=modify(entries);
        if(checkDestination){
            await checkDestination();
        }
        if(changed){
            await saveQueue(entries,reservedBytes);
        }
        return value;
    });
    //a failed save must not stall later queue operations
    pendingMutation=operation.then(()=>{},()=>{});
    return operation;
}

export function readSyncQueue(){
    return pendingMutation.then(readStoredQueue);
}

export function snapshotSyncQueue(){
    return modifyQueue((entries)=>({value:entries}));
}

export function resumeQueuedAuthentication(accountId){
    if(!positiveId(accountId)){
        return Promise.resolve(false);
    }
    return modifyQueue((entries)=>{
        let changed=false;
        for(const [index,entry] of entries.entries()){
            if(entry.accountId===accountId && entry.failure==="authentication"){
                const {nextAt,failure,...saved}=entry;
                entries[index]={...saved,state:"queued",attempts:0};
                changed=true;
            }
        }
        return {value:changed,changed};
    });
}

export async function enqueueSync(input){
    const [result]=await enqueueSyncBatch({...input,submissions:[input.submission]});
    return result;
}

export async function enqueueSyncBatch({accountId,repository,submissions},checkDestination){
    const inputs=submissions.map((submission)=>submissionData({accountId,repository,submission}));
    return modifyQueue((entries)=>{
        const value=inputs.map((data)=>{
            const scope=queueScope(data);
            const queued=entries.find((candidate)=>queueScope(candidate)===scope);
            if(queued){
                if(!matchesFields(queued.submission,data.submission) || queued.repository.owner.toLowerCase()!==data.repository.owner.toLowerCase() ||
                    queued.repository.name.toLowerCase()!==data.repository.name.toLowerCase()){
                    throw new SyncQueueError("duplicateConflict","This submission conflicts with an existing queue entry.");
                }
                return {entry:queued,added:false};
            }
            //a real submission can outlive its tab in the queue
            if(!data.submission.isSample){
                const original=entries.find(({submission})=>!submission.isSample && submission.submissionId===data.submission.submissionId);
                if(original){
                    return {entry:original,added:false};
                }
            }
            const entry={id:crypto.randomUUID(),...data,createdAt:Date.now(),state:"queued",attempts:0};
            entries.push(entry);
            return {entry,added:true};
        });
        //leave room for every entry to record attempts and failures after it is enqueued
        return {value,changed:value.some(({added})=>added),reservedBytes:entries.length*stateReserveBytes};
    },checkDestination);
}

export async function updateSyncEntry(id,patch){
    if(!queueId(id) || !patch || typeof patch!=="object" || Array.isArray(patch) ||
        Object.keys(patch).some((key)=>!mutableFields.includes(key))){
        throw new SyncQueueError("invalid","The synchronization queue update is invalid.");
    }
    const changes={...patch};
    return modifyQueue((entries)=>{
        const index=entries.findIndex((entry)=>entry.id===id);
        if(index===-1){
            return {};
        }
        const {accountId,repository,submission,createdAt}=entries[index];
        const updated={id,accountId,repository,submission,createdAt,...processingData({...entries[index],...changes})};
        const changed=!matchesFields(entries[index],updated);
        entries[index]=updated;
        return {value:updated,changed};
    });
}

export function approveQueuedVisibility(id,visibility){
    return modifyQueue((entries)=>{
        const entry=entries.find((item)=>item.id===id);
        if(entry?.state!=="blocked" || entry.failure!=="visibilityChanged" || !isVisibility(visibility)){
            return {value:false,changed:false};
        }
        entry.repository={...entry.repository,visibility};
        entry.state="queued";
        entry.attempts=0;
        delete entry.failure;
        delete entry.nextAt;
        return {value:true,changed:true};
    });
}

export async function removeSyncEntry(id){
    if(!queueId(id)){
        throw new SyncQueueError("invalid","The synchronization queue entry ID is invalid.");
    }
    return modifyQueue((entries)=>{
        const index=entries.findIndex((entry)=>entry.id===id);
        if(index===-1){
            return {value:false};
        }
        entries.splice(index,1);
        return {value:true,changed:true};
    });
}
