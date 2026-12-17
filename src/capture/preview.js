const message=document.querySelector("#message");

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
    if(result.message){
        message.textContent=result.message;
        return;
    }
    const {problemId,problemTitle,problemSlug,difficulty,language,status,submissionId,submittedAt,code}=result.submission;
    const details=document.querySelector("#details");
    for(const [label,value] of [["Problem",`${problemId}. ${problemTitle}`],["Slug",problemSlug],["Difficulty",difficulty],
        ["Language",language],["Status",status],["Submission ID",submissionId],["Submitted at",submittedAt??"Unavailable"]]){
        const term=document.createElement("dt");
        const description=document.createElement("dd");
        term.textContent=label;
        description.textContent=value;
        details.append(term,description);
    }
    document.querySelector("#code").textContent=code;
    document.querySelector("#submission").hidden=false;
    message.hidden=true;
}

showPreview().catch(()=>{
    message.textContent="Preview unavailable. Open a submission and press Alt+G again.";
});
