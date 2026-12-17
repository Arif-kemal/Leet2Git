const message=document.querySelector("#message");
const submissionFields=[
    ["Problem ID","problemId"],["Problem title","problemTitle"],["Slug","problemSlug"],["Difficulty","difficulty"],
    ["Language","language"],["Submitted code","code"],["Status","status"],["Submission ID","submissionId"],["Submitted at","submittedAt"]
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

async function showPreview(){
    const key=location.hash.slice(1);
    if(!/^capture:[0-9a-f-]{36}$/.test(key)){
        throw new Error("Missing preview key.");
    }
    const {[key]:result}=await chrome.storage.session.get(key);
    await chrome.storage.session.remove(key);
    if(!result){
        throw new Error("Preview expired.");
    }
    const report=result.descriptionDiagnostics??result.diagnostics;
    if(report){
        const diagnostics=document.querySelector("#diagnostics");
        const fields=result.descriptionDiagnostics?descriptionFields:submissionFields;
        renderDetails(document.querySelector("#checks"),fields.map(([label,key])=>[label,String(report[key]??"Unavailable")]));
        diagnostics.open=!!result.message;
        diagnostics.hidden=false;
    }
    if(result.message){
        message.textContent=result.message;
        return;
    }
    const {problemId,problemTitle,problemSlug,difficulty,language,status,submissionId,submittedAt,code}=result.submission;
    renderDetails(document.querySelector("#details"),[["Problem",`${problemId}. ${problemTitle}`],["Slug",problemSlug],["Difficulty",difficulty],
        ["Language",language],["Status",status],["Submission ID",submissionId],["Submitted at",submittedAt??"Unavailable"]]);
    document.querySelector("#code").textContent=code;
    document.querySelector("#submission").hidden=false;
    message.hidden=true;
}

showPreview().catch(()=>{
    message.textContent="Preview unavailable. Open a submission and press Alt+G again.";
});
