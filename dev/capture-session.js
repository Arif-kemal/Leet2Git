import {createCaptureSession} from "../src/capture/capture-session.js";
import {getSampleSubmission} from "./submission-samples.js";

const accepted=getSampleSubmission("accepted");
const fixtures={
    "palindrome-number":[accepted,
        {...accepted,submissionId:"fixture-palindrome-same-code",submittedAt:"2025-01-03T12:05:00.000Z"},
        getSampleSubmission("wrong-answer")],
    "same-tree":[getSampleSubmission("same-tree")]
};
const session=createCaptureSession();
const problem=document.querySelector("#problem");
const view=document.querySelector("#view");
const editor=document.querySelector("#editor");
const status=document.querySelector("#status");
const description=document.querySelector("#description");
const result=document.querySelector("#result");
const verdict=document.querySelector("#verdict");
const submittedCode=document.querySelector("#submitted-code");
const attempts=document.querySelector("#snapshots");
const messages={
    problemChanged:"The problem changed.",ambiguous:"Multiple results match.",incomplete:"The result is incomplete.",
    identityMismatch:"The result does not match this problem.",conflict:"This submission ID already has a different snapshot."
};

function option(value,label){
    const item=document.createElement("option");
    item.value=value;
    item.textContent=label;
    return item;
}

function currentResult(){
    return fixtures[problem.value].find(({submissionId})=>submissionId===view.value);
}

function renderStatus(message){
    const {active,snapshots}=session.status();
    status.textContent=`Session ${active?"active":"inactive"} · ${snapshots.length} captured ${snapshots.length===1?"attempt":"attempts"}${message?` · ${message}`:""}`;
    attempts.replaceChildren(...snapshots.map(({submissionId,status,code})=>{
        const entry=document.createElement("details");
        const summary=document.createElement("summary");
        const source=document.createElement("pre");
        summary.textContent=`${status} · ${submissionId}`;
        source.textContent=code;
        entry.append(summary,source);
        return entry;
    }));
}

function observeView(){
    const visible=!document.hidden && !result.hidden;
    const fixture=visible?currentResult():undefined;
    const outcome=session.observe({problemSlug:problem.value,resultVisible:visible,candidates:fixture?[fixture]:[]});
    renderStatus(messages[outcome]);
}

function showView(){
    const fixture=currentResult();
    description.hidden=!!fixture;
    result.hidden=!fixture;
    verdict.textContent=fixture?`${fixture.status} · ${fixture.submittedAt}`:"";
    submittedCode.textContent=fixture?.code??"";
    observeView();
}

function showProblem(){
    const results=fixtures[problem.value];
    const [first]=results;
    description.textContent=`${first.problemTitle} · ${first.difficulty}`;
    editor.value=first.code;
    view.replaceChildren(option("description","Description"),...results.map(({submissionId,status})=>option(submissionId,`${status} · ${submissionId}`)));
    view.value="description";
    showView();
}

problem.replaceChildren(...Object.entries(fixtures).map(([slug,[first]])=>option(slug,first.problemTitle)));
problem.value=accepted.problemSlug;
problem.addEventListener("change",showProblem);
view.addEventListener("change",showView);
document.addEventListener("visibilitychange",observeView);
window.addEventListener("pagehide",()=>{session.stop();renderStatus();});
showProblem();

const tab=await chrome.tabs.getCurrent().catch(()=>undefined);
if(Number.isInteger(tab?.id)){
    chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
        if(message?.type==="capture.toggleFixtureSession" && message.tabId===tab.id && sender.id===chrome.runtime.id && !sender.tab){
            session.toggle(problem.value);
            observeView();
            sendResponse(true);
        }
    });
}else{
    status.textContent="Open the fixture in its own extension tab.";
}
