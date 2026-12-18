import {normalizeProblem,normalizeSubmission} from "../github/submission.js";
import {createCaptureSession} from "./capture-session.js";
import {createSessionStorage} from "./session-storage.js";
import {readSubmissionTime} from "./submission-time.js";

const storage=createSessionStorage("captureLeetCodeSessions",{
    countAttempts:({problems})=>Object.values(problems).reduce((count,problem)=>count+problem.snapshots.length,0)
});
const errors={
    limit:"Capture storage is full. Existing snapshots were kept.",storageError:"Capture storage is unavailable. Try again.",
    conflict:"This submission ID already has different result data.",problemConflict:"The problem details conflict with this tab's snapshots.",
    incomplete:"The submission needs valid code and a consistent date and time.",tabClosed:"The tab closed before capture finished."
};

export const closeLeetCodeSession=storage.close;

function problemSession(session,problemSlug){
    if(session?.problems && Object.hasOwn(session.problems,problemSlug)){
        return session.problems[problemSlug];
    }
    return session?.problemSlug===problemSlug?session:undefined;
}

function normalizeAttempt({problemSlug,submissionId,language,code,status,submittedAt,dateTime}){
    if(typeof code!=="string" || !code.trim() || !code.isWellFormed() || code.includes("\0")){
        throw new TypeError("The submission requires visible code.");
    }
    const timestamp=readSubmissionTime(submittedAt,dateTime);
    return {problemSlug,submissionId,language,code,status,submittedAt,...(timestamp?{timestamp}:{})};
}

function refreshTimestamp(previous,{timestamp,...snapshot}){
    //a fresh read can verify an older snapshot if its observed result still matches
    return !!timestamp && !previous.timestamp && Object.entries(snapshot).every(([field,value])=>previous[field]===value);
}

function verifiedSubmission(problem,{timestamp,...snapshot}){
    try{
        return normalizeSubmission({...problem,...snapshot,submittedAt:timestamp,isSample:false});
    }catch{
        //local previews can include results the synchronization model cannot represent
    }
}

export async function saveLeetCodeReadout(tabId,problemSlug,submissionId,readout){
    const {attempt,problem,message,diagnostics}=readout;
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
    const {session,outcome}=await storage.update(tabId,async(saved)=>{
        const same=problemSession(saved,problemSlug);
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
        const capture=createCaptureSession(same,normalizeAttempt,refreshTimestamp);
        if(!same){
            capture.toggle(problemSlug);
        }
        const outcome=scopedAttempt?capture.observe({problemSlug,resultVisible:true,candidates:[scopedAttempt]}):undefined;
        const conflicts=same?.conflicts??[];
        const newConflict=outcome==="conflict" && !conflicts.includes(submissionId);
        if(errors[outcome] && !newConflict){
            return {session:saved,outcome};
        }
        if(same && verifiedProblem===(same.verifiedProblem===true) && outcome!=="captured" && !newConflict){
            return {session:saved,outcome};
        }
        //carry forward the earlier single-problem format when writing this tab again
        const problems=saved?.problems??(saved?{[saved.problemSlug]:saved}:{});
        const current={problemSlug,problem:metadata,verifiedProblem,snapshots:capture.status().snapshots,
            ...(newConflict?{conflicts:[...conflicts,submissionId]}:conflicts.length?{conflicts}:{})};
        return {session:{problems:{...problems,[problemSlug]:current}},
            outcome:!errors[outcome] && !same?.verifiedProblem && verifiedProblem && same?.snapshots.length?"completed":outcome};
    });
    const current=problemSession(session,problemSlug);
    const snapshots=current?.snapshots??[];
    const count=snapshots.length;
    const saved=errors[outcome] || message?undefined:submissionId?snapshots.find((snapshot)=>snapshot.submissionId===submissionId):
        outcome==="completed"?snapshots.at(-1):undefined;
    const submission=saved && current?.problem?{...current.problem,...saved}:undefined;
    const pendingDetails=count>0 && !current?.verifiedProblem;
    const attention=errors[outcome]??message??problemIssue??(invalidProblem?"The problem details could not be verified.":
        pendingDetails?"Result saved for this tab. Open Description and press Alt+G to add the problem details.":
        !incoming && !current?.problem?"The problem details are missing.":undefined);
    const note=outcome==="duplicate"?"This submission was already saved.":outcome==="completed"?
        "Problem details were added to the saved results.":submission?"Submission saved locally.":
            incoming?"Problem details saved. Open a completed result and press Alt+G.":"Open a completed submission result to capture it.";
    const details=outcome==="incomplete"?{...diagnostics,submittedAt:"Invalid (the date and time could not be verified)"}:diagnostics;
    const attempts=snapshots.map(({submissionId,status,submittedAt})=>({submissionId,status,submittedAt}));
    const candidates=attention || !current?.verifiedProblem?[]:submissionId?saved && scopedAttempt?[saved]:[]:incoming?snapshots:[];
    const submissions=candidates.filter(({submissionId})=>!current.conflicts?.includes(submissionId))
        .map((snapshot)=>verifiedSubmission(current.problem,snapshot)).filter(Boolean);
    const remaining=candidates.length-submissions.length;
    const syncMessage=remaining?`${remaining} ${remaining===1?"attempt needs":"attempts need"} an explicit time zone, consistent result data, and a supported language and verdict to sync.`:undefined;
    return {result:{message:attention??note,submission,diagnostics:details,count,syncMessage},submissions,
        badge:{count,attempts,pendingDetails,...(attention?{attention}:{note})}};
}

export async function readVerifiedCaptures({tabId,problemSlug,submissionIds}){
    const {session}=await storage.update(tabId,(session)=>({session}));
    const current=problemSession(session,problemSlug);
    if(!current?.verifiedProblem){
        return [];
    }
    return current.snapshots.filter(({submissionId})=>submissionIds.includes(submissionId) && !current.conflicts?.includes(submissionId))
        .map((snapshot)=>verifiedSubmission(current.problem,snapshot)).filter(Boolean);
}
