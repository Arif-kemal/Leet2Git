import {mountCaptureIndicator} from "../src/capture/status-indicator.js";
import {getSampleSubmission} from "./submission-samples.js";

const accepted=getSampleSubmission("accepted");
const fixtures={
    "palindrome-number":[accepted,
        {...accepted,submissionId:"fixture-palindrome-same-code",submittedAt:"2025-01-03T12:05:00.000Z"},
        getSampleSubmission("wrong-answer")],
    "same-tree":[getSampleSubmission("same-tree")]
};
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
    ambiguous:"Multiple results match.",incomplete:"The result is incomplete.",identityMismatch:"The result does not match this problem.",
    conflict:"This submission ID already has a different snapshot.",limit:"The capture storage limit was reached.",
    storageError:"Capture storage is unavailable. Try again.",tabClosed:"Open the fixture in its own extension tab."
};
const updateIndicator=mountCaptureIndicator(status);
let current={};
let requestId=0;
let ready=false,restoring;

function option(value,label){
    const item=document.createElement("option");
    item.value=value;
    item.textContent=label;
    return item;
}

function currentResult(){
    return fixtures[problem.value].find(({submissionId})=>submissionId===view.value);
}

function renderStatus(response){
    if(typeof response.active==="boolean"){
        current=response;
    }
    const active=current.active && current.problemSlug===problem.value;
    const snapshots=active?current.snapshots:[];
    updateIndicator({active,count:snapshots.length,attention:messages[response.outcome],
        note:response.outcome==="problemChanged"?"The problem changed.":undefined});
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

async function request(action,observation){
    try{
        return await chrome.runtime.sendMessage({type:"capture.fixtureSession",action,observation})??{outcome:"storageError"};
    }catch{
        return {outcome:"storageError"};
    }
}

async function observeView(action="observe"){
    const id=++requestId;
    const visible=!document.hidden && !result.hidden;
    const fixture=visible?currentResult():undefined;
    const response=await request(action,{problemSlug:problem.value,resultVisible:visible,candidates:fixture?[fixture]:[]});
    if(id===requestId){
        renderStatus(response);
    }
}

function showView(){
    const fixture=currentResult();
    description.hidden=!!fixture;
    result.hidden=!fixture;
    verdict.textContent=fixture?`${fixture.status} · ${fixture.submittedAt}`:"";
    submittedCode.textContent=fixture?.code??"";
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

function restore(){
    restoring??=request("restore").then((response)=>{
        if(typeof response.active!=="boolean"){
            updateIndicator({attention:messages.storageError,shortcutAction:"retry loading"});
            return;
        }
        problem.value=Object.hasOwn(fixtures,response.problemSlug)?response.problemSlug:accepted.problemSlug;
        showProblem();
        renderStatus(response);
        problem.disabled=false;
        view.disabled=false;
        ready=true;
    }).finally(()=>{restoring=undefined;});
    return restoring;
}

problem.replaceChildren(...Object.entries(fixtures).map(([slug,[first]])=>option(slug,first.problemTitle)));
const tab=await chrome.tabs.getCurrent().catch(()=>undefined);
if(Number.isInteger(tab?.id)){
    await restore();
    problem.addEventListener("change",()=>{showProblem();void observeView();});
    view.addEventListener("change",()=>{showView();void observeView();});
    document.addEventListener("visibilitychange",()=>{if(ready){void observeView();}});
    chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
        if(message?.type==="capture.toggleFixtureSession" && message.tabId===tab.id && sender.id===chrome.runtime.id && !sender.tab){
            void (ready?observeView("toggle"):restore()).then(()=>sendResponse(true));
            return true;
        }
    });
}else{
    updateIndicator({attention:messages.tabClosed});
}
