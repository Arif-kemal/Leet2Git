import {normalizeProblem,normalizeSubmission} from "../github/submission.js";
import {createCaptureSession} from "./capture-session.js";
import {createSessionStorage} from "./session-storage.js";
import {readSubmissionPage} from "./submission-page.js";
import {readSubmissionTime} from "./submission-time.js";

const storageKey="captureLeetCodeSessions";
const storage=createSessionStorage(storageKey,{
    countAttempts:({problems})=>Object.values(problems).reduce((count,problem)=>count+problem.snapshots.length,0)
});
const errors={
    limit:"Capture storage is full. Existing snapshots were kept.",storageError:"Capture storage is unavailable. Try again.",
    conflict:"This submission ID already has different result data.",problemConflict:"The problem details conflict with this tab's snapshots.",
    tabClosed:"The tab closed before capture finished."
};

export const closeLeetCodeSession=storage.close;

function tabProblems(saved){
    //carry forward the earlier single-problem format when writing this tab again
    return saved?.problems??(saved?{[saved.problemSlug]:saved}:{});
}

export async function captureSessionTabs(){
    const {[storageKey]:tabs}=await chrome.storage.session.get(storageKey);
    return Object.keys(tabs??{}).filter((tabId)=>tabs[tabId].activity).map(Number);
}

export async function changeCaptureActivity(tabId,change=(activity)=>activity){
    const {session,outcome}=await storage.update(tabId,(saved)=>{
        const previous=saved?.activity;
        const activity=change(previous);
        if(activity===previous){
            return {session:saved};
        }
        const problems=tabProblems(saved);
        return {session:activity || Object.keys(problems).length?{problems,activity}:undefined};
    });
    if(outcome){
        throw new Error(errors[outcome]);
    }
    return session?.activity;
}

export async function markCapturesQueued({tabId,problemSlug,submissionIds}){
    await storage.update(tabId,(saved)=>{
        const current=problemSession(saved,problemSlug);
        if(!current?.syncById){
            return {session:saved};
        }
        const syncById={...current.syncById};
        for(const id of submissionIds){
            syncById[id]={...syncById[id],queued:true};
        }
        return {session:{...saved,problems:{...tabProblems(saved),[problemSlug]:{...current,syncById}}}};
    });
}

function problemSession(session,problemSlug){
    if(session?.problems && Object.hasOwn(session.problems,problemSlug)){
        return session.problems[problemSlug];
    }
    return session?.problemSlug===problemSlug?session:undefined;
}

function normalizeAttempt({problemSlug,submissionId,language,code,status,submittedAt,dateTime},previous){
    if(typeof code!=="string" || !code.trim() || !code.isWellFormed() || code.includes("\0")){
        throw new TypeError("Expand the full submitted code on LeetCode.");
    }
    let time=readSubmissionTime(submittedAt,dateTime);
    if(time.timeZoneInferred && previous?.timestamp && previous.submittedAt===submittedAt){
        //keep the same instant if the browser's zone changes between captures
        time={timestamp:previous.timestamp,timeZoneInferred:previous.timeZoneInferred??false};
    }
    return {problemSlug,submissionId,language,code,status,submittedAt,...time};
}

function refreshTimestamp(previous,{timestamp,timeZoneInferred,...snapshot}){
    //keep the instant fixed once saved but allow a matching explicit time to confirm it
    const consistent=!previous.timestamp || (previous.timestamp===timestamp &&
        (previous.timeZoneInferred===undefined || !timeZoneInferred));
    return consistent && Object.entries(snapshot).every(([field,value])=>previous[field]===value);
}

function revalidateTime(snapshot,issues){
    if(snapshot.timeZoneInferred!==undefined){
        return snapshot;
    }
    try{
        //older snapshots with a UTC instant already had an explicit zone
        const time=snapshot.timestamp?{timeZoneInferred:false}:readSubmissionTime(snapshot.submittedAt);
        return {...snapshot,...time};
    }catch(error){
        issues.set(snapshot.submissionId,error.message);
        return snapshot;
    }
}

function verifySubmission(current,snapshot,issue){
    if(current.conflicts?.includes(snapshot.submissionId)){
        return {issue:"This submission ID has conflicting captured results."};
    }
    if(issue){
        return {issue};
    }
    try{
        return {submission:normalizeSubmission({...current.problem,...snapshot,submittedAt:snapshot.timestamp,isSample:false})};
    }catch(error){
        return {issue:error.message};
    }
}

//keep the account comparison local to one problem in this tab, even after a reload
async function accountTag(viewer,salt=crypto.randomUUID()){
    const bytes=new TextEncoder().encode(salt+"."+viewer);
    const digest=await crypto.subtle.digest("SHA-256",bytes);
    return {salt,value:btoa(String.fromCharCode(...new Uint8Array(digest)))};
}

export async function saveLeetCodeReadout(tabId,problemSlug,submissionId,readout,{destination,details=false}={}){
    const {attempt,problem,message,diagnostics,viewer}=readout;
    const hasViewer=typeof viewer==="string" && /^[a-zA-Z0-9_-]{1,64}$/.test(viewer);
    let ownershipIssue;
    const invalidProblem=["problemId","problemTitle","difficulty"].some((field)=>diagnostics[field]?.startsWith("Invalid"));
    let incoming,problemIssue;
    if(problem?.problemSlug===problemSlug){
        try{
            incoming=normalizeProblem({...problem,problemUrl:`https://leetcode.com/problems/${problemSlug}/`});
        }catch{
            problemIssue="The problem details could not be verified.";
        }
    }
    const scopedAttempt=!invalidProblem && !problemIssue && attempt?.problemSlug===problemSlug &&
        attempt.submissionId===submissionId?attempt:undefined;
    const timeIssues=new Map();
    let attemptIssue;
    const {session,outcome}=await storage.update(tabId,async(saved,tabs)=>{
        const same=problemSession(saved,problemSlug);
        if(attempt && (!hasViewer || readout.ownerVerified!==true)){
            ownershipIssue="Could not verify the submission owner. Reopen your result.";
        }else if(same?.snapshots.length && !same.owner){
            ownershipIssue="Saved results predate ownership checks. Open your result in a new tab.";
        }else if(same?.owner && !hasViewer){
            ownershipIssue=message??"Could not verify the current LeetCode account in the toolbar. Saved results were kept.";
        }
        if(ownershipIssue){
            return {session:saved};
        }
        const owner=(same?.owner || scopedAttempt)?await accountTag(viewer,same?.owner?.salt):undefined;
        if(same?.owner && same.owner.value!==owner.value){
            ownershipIssue="The LeetCode account changed. Open this problem in a new tab.";
            return {session:saved};
        }
        if(!scopedAttempt && !incoming){
            return {session:saved};
        }
        if(!same && !await chrome.tabs.get(tabId).catch(()=>undefined)){
            return {session:saved,outcome:"tabClosed"};
        }
        const metadata=same?.problem??incoming;
        if(incoming && Object.entries(incoming).some(([field,value])=>metadata[field]!==value)){
            return {session:saved,outcome:"problemConflict"};
        }
        const verifiedProblem=!!incoming || same?.verifiedProblem===true;
        const previous=same?.snapshots.find((snapshot)=>snapshot.submissionId===submissionId);
        const capture=createCaptureSession(same,(input)=>{
            try{
                return normalizeAttempt(input,previous);
            }catch(error){
                attemptIssue=error.message;
                throw error;
            }
        },refreshTimestamp);
        if(!same){
            capture.toggle(problemSlug);
        }
        const outcome=scopedAttempt?capture.observe({problemSlug,resultVisible:true,candidates:[scopedAttempt]}):undefined;
        const conflicts=same?.conflicts??[];
        const newConflict=outcome==="conflict" && !conflicts.includes(submissionId);
        if((errors[outcome] || attemptIssue) && !newConflict){
            return {session:saved,outcome};
        }
        const snapshots=capture.status().snapshots;
        const refreshed=!submissionId && incoming?snapshots.map((snapshot)=>revalidateTime(snapshot,timeIssues)):snapshots;
        const revalidated=refreshed.some((snapshot,index)=>snapshot!==snapshots[index]);
        if(same && verifiedProblem===(same.verifiedProblem===true) && outcome!=="captured" && !newConflict && !revalidated){
            return {session:saved,outcome};
        }
        const problems=tabProblems(saved);
        const syncById={...same?.syncById};
        if(outcome==="captured" && !previous && destination?.accountId){
            //only the first observation can choose a destination, even before Description is available
            const known=Object.values(tabs).some((tab)=>problemSession(tab,problemSlug)?.snapshots
                .some((snapshot)=>snapshot.submissionId===submissionId));
            if(!known){
                syncById[submissionId]={...destination,queued:false};
            }
        }
        const current={problemSlug,problem:metadata,verifiedProblem,snapshots:refreshed,syncById,owner,
            ...(newConflict?{conflicts:[...conflicts,submissionId]}:conflicts.length?{conflicts}:{})};
        return {session:{problems:{...problems,[problemSlug]:current},...(saved?.activity?{activity:saved.activity}:{})},
            outcome:!errors[outcome] && !same?.verifiedProblem && verifiedProblem && same?.snapshots.length?"completed":
                revalidated?"revalidated":outcome};
    });
    const current=problemSession(session,problemSlug);
    if(ownershipIssue){
        return {result:{message:ownershipIssue,diagnostics:{...diagnostics,ownership:"Unverified"}},submissions:[],
            badge:{count:null,attempts:[],attention:ownershipIssue}};
    }
    const snapshots=current?.snapshots??[];
    const count=snapshots.length;
    const saved=errors[outcome] || attemptIssue || message?undefined:submissionId?snapshots.find((snapshot)=>snapshot.submissionId===submissionId):
        outcome==="completed" || outcome==="revalidated"?snapshots.at(-1):undefined;
    const submission=saved && current?.problem?{...current.problem,...saved}:undefined;
    const pendingDetails=count>0 && !current?.verifiedProblem;
    const attention=errors[outcome]??attemptIssue??message??problemIssue??(invalidProblem?"The problem details could not be verified.":
        pendingDetails?"Result saved for this tab. Open Description and press Alt+G to add the problem details.":
        !incoming && !current?.problem?"The problem details are missing.":undefined);
    const note=outcome==="duplicate"?"This submission was already saved.":outcome==="completed"?
        "Problem details were added to the saved results.":outcome==="revalidated"?"Saved submissions were checked again.":submission?"Submission saved locally.":
            incoming?"Problem details saved. Open a completed result and press Alt+G.":"Open a completed submission result to capture it.";
    const checks=attemptIssue?{...diagnostics,submittedAt:`Invalid (${attemptIssue})`}:diagnostics;
    const attempts=snapshots.map(({submissionId,status,submittedAt})=>({submissionId,status,submittedAt}));
    const candidates=!current?.verifiedProblem || !current.owner || message?[]:details || outcome==="completed"?snapshots:
        attention?[]:submissionId?saved && scopedAttempt?[saved]:[]:incoming?snapshots:[];
    const submissions=[],warnings=[];
    for(const snapshot of candidates){
        const {submissionId}=snapshot;
        const {submission,issue}=verifySubmission(current,snapshot,timeIssues.get(submissionId));
        if(submission){
            submissions.push(submission);
        }else{
            warnings.push(`#${submissionId} · ${issue}`);
        }
    }
    const syncMessage=warnings.join(" ") || undefined;
    return {result:{message:attention??note,submission,diagnostics:checks,count,syncMessage},submissions,syncById:current?.syncById,
        badge:{count,attempts,pendingDetails,...(attention?{attention}:{note})}};
}

export async function readVerifiedCaptures({tabId,problemSlug,submissionIds},matchesDestination){
    const {session}=await storage.update(tabId,(session)=>({session}));
    const current=problemSession(session,problemSlug);
    if(!current?.verifiedProblem || !current.owner){
        return [];
    }
    //an earlier preview may still be open after a LeetCode account switch
    const [frame]=await chrome.scripting.executeScript({target:{tabId},func:readSubmissionPage,
        args:[`/problems/${problemSlug}/`,problemSlug,null,{accountOnly:true}]}).catch(()=>[]);
    const viewer=frame?.result?.viewer;
    if(!viewer || current.owner.value!==(await accountTag(viewer,current.owner.salt)).value){
        return [];
    }
    return current.snapshots.filter(({submissionId})=>{
        const sync=current.syncById?.[submissionId];
        return submissionIds.includes(submissionId) && !sync?.queued && matchesDestination(sync);
    }).map((snapshot)=>verifySubmission(current,snapshot).submission).filter(Boolean);
}
