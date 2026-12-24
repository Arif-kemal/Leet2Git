const message=document.querySelector("#message");
const submissionFields=[
    ["Problem ID","problemId"],["Problem title","problemTitle"],["Slug","problemSlug"],["Difficulty","difficulty"],
    ["Language","language"],["Submitted code","code"],["Status","status"],["Submission ID","submissionId"],["Submitted at","submittedAt"]
];
const sessionFields=[
    ["LeetCode account","account"],["Result author","author"],["Ownership","ownership"],
    ["Submit observed","submitObserved"],["Judging observed","judgingObserved"],["Panel ID","panelIdentity"],
    ["Code refreshed","codeUpdated"],["Verdict refreshed","verdictUpdated"]
];
const descriptionFields=[
    ["Submission result panels","resultPanels"],["Hidden result panels","hiddenPanels"],
    ["Code block candidates outside the editor","codeBlocks"],["Submission ID availability","idAvailability"],
    ["Distinct IDs in result panels","panelIds"],["Matching URLs in this tab's history","matchingHistoryUrls"],
    ["Distinct matching IDs in history","historyIds"],["History matches for the panel ID","panelIdHistoryUrls"]
];

function renderDetails(list,rows){
    for(const [label,value] of rows){
        const term=document.createElement("dt");
        const description=document.createElement("dd");
        term.textContent=label;
        description.textContent=value;
        list.append(term,description);
    }
}

function showSynchronization(key,result){
    const status=document.querySelector("#sync-status");
    if(result.syncMessage){
        status.textContent=result.syncMessage;
        status.hidden=false;
    }
    if(!result.sync){
        return;
    }
    const {destination:{repository:{owner,name,visibility}},source:{submissionIds}}=result.sync;
    const confirmation=document.querySelector("#sync-confirmation");
    const button=document.querySelector("#sync-confirm");
    const ids=submissionIds.map((submissionId)=>`#${submissionId}`).join(", ");
    document.querySelector("#sync-destination").textContent=`Sync ${ids} to the default branch of ${owner}/${name}${visibility?` (${visibility})`:""}?`;
    confirmation.hidden=false;
    button.addEventListener("click",async()=>{
        button.disabled=true;
        status.hidden=false;
        status.textContent="Saving to the synchronization queue…";
        const response=await chrome.runtime.sendMessage({type:"github.confirmCaptureSync",key}).catch(()=>undefined);
        status.textContent=response?.message??"Leet2Git could not confirm synchronization. Check the queue or try again.";
        confirmation.hidden=response?.status==="queued";
        button.disabled=confirmation.hidden;
    });
    window.addEventListener("pagehide",()=>{void chrome.storage.session.remove(key).catch(()=>{});},{once:true});
}

async function showPreview(){
    const key=location.hash.slice(1);
    if(!/^capture:[0-9a-f-]{36}$/.test(key)){
        throw new Error("Missing preview key.");
    }
    const {[key]:result}=await chrome.storage.session.get(key);
    if(!result?.sync){
        await chrome.storage.session.remove(key);
    }
    if(!result){
        throw new Error("Preview expired.");
    }
    const report=result.descriptionDiagnostics??result.diagnostics;
    if(report){
        const diagnostics=document.querySelector("#diagnostics");
        const fields=result.descriptionDiagnostics?descriptionFields:submissionFields;
        const checks=document.querySelector("#checks");
        renderDetails(checks,fields.map(([label,key])=>[label,String(report[key]??"Unavailable")]));
        if(result.descriptionDiagnostics && result.diagnostics){
            renderDetails(checks,submissionFields.filter(([,key])=>Object.hasOwn(result.diagnostics,key))
                .map(([label,key])=>[label,result.diagnostics[key]]));
        }
        renderDetails(checks,sessionFields.filter(([,key])=>result.diagnostics?.[key])
            .map(([label,key])=>[label,result.diagnostics[key]]));
        diagnostics.open=!!result.message && !result.submission;
        diagnostics.hidden=false;
    }
    if(result.message){
        message.textContent=result.message;
    }
    if(Number.isInteger(result.count)){
        const count=document.querySelector("#capture-count");
        count.textContent=`${result.count} captured ${result.count===1?"attempt":"attempts"}`;
        count.hidden=false;
    }
    showSynchronization(key,result);
    if(!result.submission){
        return;
    }
    const {problemId,problemTitle,problemSlug,difficulty,language,status,submissionId,submittedAt,timeZoneInferred,code}=result.submission;
    renderDetails(document.querySelector("#details"),[["Problem",`${problemId}. ${problemTitle}`],["Slug",problemSlug],["Difficulty",difficulty],
        ["Language",language],["Status",status],["Submission ID",submissionId],["Submitted at",submittedAt??"Unavailable"],
        ...(timeZoneInferred?[["Time zone","Inferred from your browser for the submission date"]]:[])]);
    document.querySelector("#code").textContent=code;
    document.querySelector("#submission").hidden=false;
    message.hidden=!result.message;
}

showPreview().catch(()=>{
    message.textContent="Preview unavailable. Open a submission and press Alt+G again.";
});
