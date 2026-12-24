import assert from "node:assert/strict";
import {test} from "node:test";
import {createContext,runInContext} from "node:vm";
import {observeLeetCodePage} from "../src/capture/observe-submissions.js";
import {readSubmissionPage} from "../src/capture/submission-page.js";
import {acceptedCode,failedCode,submissionDetail,url} from "./fixtures/submission-detail.mjs";

function page(url,options){
    const location=new URL(url);
    const navigation=new EventTarget();
    const window=new EventTarget();
    const document=Object.assign(new EventTarget(),submissionDetail(options),{documentElement:{},hidden:false});
    const messages=[],frames=new Map();
    let mutate,disconnected=false,nextFrame=0;
    const world=createContext({location,navigation,document,AbortController,addEventListener:window.addEventListener.bind(window),
        MutationObserver:class{
            constructor(callback){mutate=callback;}
            observe(){}
            disconnect(){disconnected=true;}
        },
        requestAnimationFrame(callback){frames.set(++nextFrame,callback);return nextFrame;},
        cancelAnimationFrame(id){frames.delete(id);},
        chrome:{runtime:{async sendMessage(message){messages.push(structuredClone(message));return {active:true,recorded:!!message.readout?.attempt};}}}
    });
    const read=runInContext(`(${readSubmissionPage})`,world);
    const observe=runInContext(`(${observeLeetCodePage})`,world);
    assert.equal(read(location.pathname,"two-sum",null,{install:true}),true);
    assert.equal(observe("two-sum","session-id"),true);
    async function frame(){
        for(const [id,callback] of [...frames]){
            frames.delete(id);
            await callback();
        }
    }
    async function render(){
        await frame();
        await frame();
        assert.equal(frames.size,0,"an idle page should not poll");
    }
    function submit(trusted=true){
        const event=new Event("click");
        Object.defineProperties(event,{isTrusted:{value:trusted},target:{value:{closest:()=>true}}});
        document.dispatchEvent(event);
    }
    function update(options,target={nodeType:1,closest:()=>null}){
        Object.assign(document,submissionDetail(options));
        mutate([{target}]);
    }
    function reuse(status,code,panelId){
        const [result]=document.querySelectorAll('[data-e2e-locator="submission-result"]');
        const panel=result.closest('.flexlayout__tab, [role="tabpanel"], [data-e2e-locator="submission-detail"]');
        const [block]=panel.querySelectorAll("pre");
        Object.defineProperty(result,"innerText",{value:status,configurable:true});
        panel.getAttribute=(name)=>name==="data-submission-id"?panelId??null:null;
        if(code!==undefined){
            block.childNodes=[{nodeType:3,nodeValue:code}];
            block.contains=(node)=>node===block;
            mutate([{type:"childList",target:block}]);
        }
        mutate([{type:"childList",target:result}]);
    }
    function navigate(path,notify=true){
        location.pathname=path;
        if(notify){
            navigation.dispatchEvent(new Event("currententrychange"));
        }
    }
    return {messages,frame,render,submit,update,reuse,navigate,document,details:()=>world.leet2gitSubmissionObserver.details(),
        stop:()=>observe("two-sum"),disconnected:()=>disconnected};
}

const description="https://leetcode.com/problems/two-sum/description/";
const resultPath=(id)=>`/problems/two-sum/submissions/${id}/`;

function attempts(session){
    return session.messages.flatMap(({readout})=>readout?.attempt?[readout.attempt]:[]);
}

test("captures newly mounted accepted and failed results from Description without panel IDs",async()=>{
    const session=page(description,{hiddenResult:true});
    await session.render();
    session.navigate(resultPath(123456));
    session.update({status:"Judging",hiddenDescription:true});
    await session.render();
    assert.deepEqual(attempts(session),[]);
    session.update({hiddenDescription:true});
    await session.render();
    session.update({hiddenDescription:true,draftCode:"another draft"});
    await session.render();
    assert.equal(attempts(session).length,1);
    session.navigate(resultPath(123457));
    await session.render();
    assert.equal(attempts(session).length,1);
    session.update({hiddenDescription:true,status:"Wrong Answer"});
    await session.render();
    assert.deepEqual(attempts(session).map(({submissionId,status,code})=>[submissionId,status,code]),
        [["123456","Accepted",acceptedCode],["123457","Wrong Answer",failedCode]]);
    session.stop();
    session.navigate(resultPath(123458));
    session.update({});
    await session.render();
    assert.equal(attempts(session).length,2);
});

test("rejects a retained panel, a redrawn copy and a mismatched ID after navigation",async()=>{
    const session=page(url,{});
    await session.render();
    session.navigate(resultPath(123457));
    await session.render();
    assert.equal(session.messages.at(-1).readout.attempt,undefined);
    session.update({});
    await session.render();
    assert.equal(session.messages.at(-1).readout.attempt,undefined);
    session.update({panelId:"123456",status:"Wrong Answer"});
    await session.render();
    assert.match(session.messages.at(-1).readout.diagnostics.submissionId,/^Invalid/);
    session.update({ambiguous:true});
    await session.render();
    assert.equal(attempts(session).length,1);
    session.update({timeText:"2026-12-17 13:43 UTC"});
    await session.render();
    assert.deepEqual(attempts(session).map(({submissionId})=>submissionId),["123456","123457"]);
});

test("requires panel evidence after missed or overlapping submission navigations",async()=>{
    for(const missed of [false,true]){
        const session=page(description,{hiddenResult:true});
        await session.render();
        if(!missed){
            session.navigate(resultPath(123456));
        }
        session.navigate(resultPath(123457),!missed);
        session.update({});
        await session.render();
        assert.deepEqual(attempts(session),[]);
        session.update({panelId:"123457",status:"Runtime Error"});
        await session.render();
        assert.equal(attempts(session)[0].submissionId,"123457");
    }
});

test("an updated panel ID cannot relabel the previous submitted code",async()=>{
    const session=page(url,{});
    await session.render();
    const [verdict]=session.document.querySelectorAll('[data-e2e-locator="submission-result"]');
    const panel=verdict.closest('.flexlayout__tab, [role="tabpanel"], [data-e2e-locator="submission-detail"]');
    session.navigate(resultPath(123457));
    panel.getAttribute=(name)=>name==="data-submission-id"?"123457":null;
    await session.render();
    assert.equal(session.messages.at(-1).readout.attempt,undefined);
    session.update({panelId:"123457",status:"Wrong Answer"});
    await session.render();
    assert.deepEqual(attempts(session).map(({code})=>code),[acceptedCode,failedCode]);
});

test("a result mounted while the tab is hidden is captured only on return",async()=>{
    const session=page(description,{hiddenResult:true});
    await session.render();
    session.document.hidden=true;
    session.navigate(resultPath(123456));
    session.update({hiddenDescription:true});
    await session.render();
    assert.deepEqual(attempts(session),[]);
    session.document.hidden=false;
    session.document.dispatchEvent(new Event("visibilitychange"));
    await session.render();
    assert.equal(attempts(session)[0].submissionId,"123456");
});

test("reads a completed result on activation and waits for the new rendered ID after an SPA navigation",async()=>{
    const session=page(url,{});
    await session.render();
    assert.equal(session.messages[0].readout.attempt.code,acceptedCode);
    assert.equal(session.messages[0].readout.attempt.submissionId,"123456");
    session.update({draftCode:"an edited draft"},{nodeType:1,closest:()=>true});
    await session.render();
    assert.equal(session.messages.length,1);

    session.navigate("/problems/two-sum/submissions/123457/");
    await session.render();
    assert.equal(session.messages.at(-1).readout.attempt,undefined);
    assert.match(session.messages.at(-1).readout.diagnostics.submissionId,/^Missing/);
    session.update({status:"Judging",panelId:"123457"});
    await session.render();
    assert.equal(session.messages.at(-1).readout.attempt,undefined);
    session.update({status:"Wrong Answer",panelId:"123457",hiddenDescription:true});
    await session.render();
    assert.equal(session.messages.at(-1).readout.attempt.code,failedCode);
    assert.equal(session.messages.at(-1).readout.attempt.submissionId,"123457");
    const observations=session.messages.length;
    session.update({status:"Wrong Answer",panelId:"123457",hiddenDescription:true});
    await session.render();
    assert.equal(session.messages.length,observations);
    await session.details();
    assert.equal(session.messages.at(-1).action,"details");

    session.navigate("/problems/sqrtx/description/");
    assert.equal(session.disconnected(),true);
    assert.equal(session.messages.at(-1).action,"leave");
    const stopped=session.messages.length;
    session.update({});
    await session.render();
    assert.equal(session.messages.length,stopped);
});

test("remembers visible problem details and waits until a hidden tab becomes visible to read a result",async()=>{
    const session=page("https://leetcode.com/problems/two-sum/description/",{hiddenResult:true});
    await session.render();
    assert.equal(session.messages[0].readout.problem.problemTitle,"Two Sum");
    assert.equal(session.messages[0].readout.attempt,undefined);
    session.document.hidden=true;
    session.update({hiddenDescription:true,panelId:"123456"});
    await session.render();
    assert.equal(session.messages.length,1);
    session.document.hidden=false;
    session.document.dispatchEvent(new Event("visibilitychange"));
    await session.render();
    assert.equal(session.messages.at(-1).readout.attempt.submissionId,"123456");
    assert.equal(session.messages.at(-1).readout.problem,undefined);
    session.update({hiddenDescription:true,panelId:"123457"});
    session.stop();
    await session.render();
    assert.equal(session.disconnected(),true);
    assert.equal(session.messages.length,2);
});

test("captures Accepted, Wrong Answer and Accepted in one reused panel with independent updates",async()=>{
    const session=page(description,{hiddenResult:true});
    await session.render();
    session.update({sourceCode:"first"});
    await session.render();
    assert.deepEqual(attempts(session),[]);
    session.navigate(resultPath(1));
    await session.render();
    session.navigate(resultPath(2));
    session.reuse("Wrong Answer");
    await session.render();
    assert.match(session.messages.at(-1).readout.diagnostics.code,/previous submitted code/);
    session.reuse("Wrong Answer","second");
    await session.render();
    session.reuse("Accepted","third");
    await session.render();
    assert.equal(attempts(session).length,2);
    session.navigate(resultPath(3));
    await session.render();
    assert.deepEqual(attempts(session).map(({submissionId,status,code})=>[submissionId,status,code]),
        [["1","Accepted","first"],["2","Wrong Answer","second"],["3","Accepted","third"]]);
});

test("waits for delayed code even if the panel and verdict already have the new ID",async()=>{
    const session=page(url,{});
    await session.render();
    session.navigate(resultPath(123457));
    session.update({status:"Wrong Answer",panelId:"123457",sourceCode:acceptedCode});
    await session.render();
    assert.equal(attempts(session).length,1);
    session.update({status:"Wrong Answer",panelId:"123457"});
    await session.render();
    assert.equal(attempts(session)[1].code,failedCode);
});

test("counts identical submissions in the same minute after a verified code render",async()=>{
    const session=page(url,{});
    await session.render();
    session.navigate(resultPath(123457));
    session.reuse("Accepted",undefined,"123457");
    await session.render();
    assert.equal(attempts(session).length,1);
    session.reuse("Accepted",acceptedCode,"123457");
    await session.render();
    session.navigate(resultPath(123458));
    session.reuse("Judging");
    await session.render();
    session.reuse("Accepted",acceptedCode);
    await session.render();
    assert.deepEqual(attempts(session).map(({submissionId})=>submissionId),["123456","123457","123458"]);
});

test("a missed submission and a delayed mismatched result do not block later captures",async()=>{
    const session=page(url,{});
    await session.render();
    session.navigate(resultPath(123457));
    session.update({folded:true});
    await session.render();
    session.navigate(resultPath(123458));
    session.update({panelId:"123457",status:"Runtime Error"});
    await session.render();
    assert.equal(attempts(session).length,1);
    session.update({status:"Wrong Answer"});
    await session.render();
    assert.deepEqual(attempts(session).map(({submissionId})=>submissionId),["123456","123458"]);
});

test("a delayed copy of an older result cannot claim the latest URL",async()=>{
    const session=page(url,{});
    await session.render();
    session.navigate(resultPath(123457));
    session.update({status:"Wrong Answer"});
    await session.render();
    session.navigate(resultPath(123458));
    session.update({});
    await session.render();
    assert.equal(attempts(session).length,2);
    session.update({panelId:"123458"});
    await session.render();
    assert.equal(attempts(session)[2].submissionId,"123458");
});

test("a trusted submit and fresh result support two IDs with the same displayed minute",async()=>{
    for(const code of [acceptedCode,"another solution"]){
        const session=page(url,{});
        await session.render();
        session.submit();
        session.navigate(resultPath(123457));
        await session.render();
        assert.equal(attempts(session).length,1);
        session.update({sourceCode:code});
        await session.render();
        assert.deepEqual(attempts(session).map((item)=>item.submissionId),["123456","123457"]);
        assert.equal(attempts(session)[1].code,code);
    }
});

test("a synthetic click and a copied panel cannot authorize an identical result",async()=>{
    const session=page(url,{});
    await session.render();
    session.submit(false);
    session.navigate(resultPath(123457));
    session.update({});
    await session.render();
    assert.equal(attempts(session).length,1);
    const checks=session.messages.at(-1).readout.diagnostics;
    assert.equal(checks.submitObserved,"No");
    assert.equal(checks.panelIdentity,"Unavailable");
    assert.doesNotMatch(JSON.stringify(checks),/123457|class Solution|https:/);
});

test("observes judging between animation frames without requiring a new result panel",async()=>{
    const session=page(url,{});
    await session.render();
    session.navigate(resultPath(123457));
    session.reuse("Judging");
    session.reuse("Accepted",acceptedCode);
    await session.render();
    assert.equal(attempts(session).length,2);
});

test("a new code block and an old verdict must not save a failure as Accepted",async()=>{
    const session=page(url,{});
    await session.render();
    session.submit();
    session.navigate(resultPath(123457));
    session.reuse("Judging");
    await session.render();
    session.update({sourceCode:failedCode});
    await session.frame();
    assert.equal(attempts(session).length,1);
    session.update({status:"Wrong Answer",languageLabel:"Python3"});
    await session.render();
    assert.deepEqual(attempts(session).map(({status,code})=>[status,code]),[["Accepted",acceptedCode],["Wrong Answer",failedCode]]);
});

test("an unchanged verdict without submit evidence cannot claim new code after judging",async()=>{
    const session=page(url,{});
    await session.render();
    session.navigate(resultPath(123457));
    session.reuse("Judging");
    await session.render();
    session.update({sourceCode:failedCode});
    await session.render();
    assert.equal(attempts(session).length,1);
    session.update({status:"Wrong Answer",languageLabel:"Python3"});
    await session.render();
    assert.equal(attempts(session)[1].status,"Wrong Answer");
});

test("late code from an incomplete result cannot claim the next route",async()=>{
    const session=page(url,{});
    await session.render();
    session.navigate(resultPath(123457));
    session.update({folded:true});
    await session.render();
    session.navigate(resultPath(123458));
    session.update({status:"Wrong Answer"});
    await session.render();
    assert.equal(attempts(session).length,1);
    session.update({panelId:"123458",status:"Runtime Error"});
    await session.render();
    assert.deepEqual(attempts(session).map((item)=>item.status),["Accepted","Runtime Error"]);
});

test("a failure with an inline test count uses the submitted code, not the draft",async()=>{
    const session=page(url,{});
    await session.render();
    session.submit();
    session.navigate(resultPath(123457));
    session.update({status:"Wrong Answer\n7 / 12 testcases passed",languageLabel:"Python3",draftCode:"changed"});
    await session.render();
    assert.equal(attempts(session)[1].status,"Wrong Answer");
    assert.equal(attempts(session)[1].code,failedCode);
    session.submit();
    session.navigate(resultPath(123458));
    session.update({status:"Wrong Answer and Accepted"});
    await session.render();
    assert.equal(attempts(session).length,2);
});

test("removing a mismatched panel ID alone does not verify a delayed failure",async()=>{
    const session=page(url,{});
    await session.render();
    session.navigate(resultPath(123457));
    session.update({noSource:true});
    await session.render();
    session.navigate(resultPath(123458));
    session.update({panelId:"123457",status:"Wrong Answer"});
    await session.render();
    session.update({status:"Wrong Answer"});
    await session.render();
    assert.equal(attempts(session).length,1);
    session.update({status:"Wrong Answer",panelId:"123458"});
    await session.render();
    assert.equal(attempts(session)[1].submissionId,"123458");
});

test("abandoning a pending result before the next frame discards the candidate",async()=>{
    const session=page(url,{});
    await session.render();
    session.submit();
    session.navigate(resultPath(123457));
    session.update({status:"Wrong Answer"});
    await session.frame();
    session.stop();
    await session.render();
    assert.equal(attempts(session).length,1);
});

test("a second submit after a missing result can recover without replaying the missing ID",async()=>{
    const session=page(url,{});
    await session.render();
    session.submit();
    session.navigate(resultPath(123457));
    session.update({noSource:true,status:"Wrong Answer"});
    await session.render();
    session.submit();
    session.navigate(resultPath(123458));
    session.update({sourceCode:"another solution"});
    await session.render();
    assert.deepEqual(attempts(session).map((item)=>item.submissionId),["123456","123458"]);
});

test("an unchanged previous verdict cannot claim changed code even across multiple frames",async()=>{
    const session=page(url,{});
    await session.render();
    session.submit();
    session.navigate(resultPath(123457));
    const [result]=session.document.querySelectorAll('[data-e2e-locator="submission-result"]');
    const panel=result.closest('.flexlayout__tab, [role="tabpanel"], [data-e2e-locator="submission-detail"]');
    panel.querySelectorAll("pre")[0].childNodes=[{nodeType:3,nodeValue:failedCode}];
    await session.render();
    assert.equal(attempts(session).length,1);
    session.reuse("Wrong Answer",failedCode);
    await session.render();
    assert.deepEqual(attempts(session).map((item)=>item.status),["Accepted","Wrong Answer"]);
});

test("capture details retain the signals that verified the latest submission",async()=>{
    const session=page(url,{});
    await session.render();
    session.submit();
    session.navigate(resultPath(123457));
    session.reuse("Judging");
    session.reuse("Accepted",acceptedCode);
    await session.render();
    await session.details();
    const checks=session.messages.at(-1).readout.diagnostics;
    assert.equal(checks.submitObserved,"Yes");
    assert.equal(checks.judgingObserved,"Yes");
    assert.equal(checks.codeUpdated,"Yes");
    assert.equal(checks.verdictUpdated,"Yes");
});

test("waits for both profiles and discards a candidate if the visible author changes between frames",async()=>{
    const session=page(url,{accounts:[]});
    await session.render();
    assert.equal(session.messages.at(-1).readout.diagnostics.ownership,"Unverified");
    session.update({});
    await session.frame();
    session.update({authors:["another_author"]});
    await session.render();
    assert.deepEqual(attempts(session),[]);
    assert.equal(session.messages.at(-1).readout.diagnostics.ownership,"Mismatch");
    session.update({});
    await session.render();
    assert.equal(attempts(session).length,1);
    assert.equal(attempts(session)[0].code,acceptedCode);
});

test("a delayed toolbar account unlocks a completed result without another submit or shortcut",async()=>{
    const session=page(url,{accounts:[],hiddenDescription:true});
    await session.render();
    assert.equal(session.messages.at(-1).readout.diagnostics.account,"No visible account link");
    assert.deepEqual(attempts(session),[]);
    const accounts=[{kind:"toolbar",name:"test_viewer"}];
    session.update({accounts,hiddenDescription:true});
    await session.render();
    assert.deepEqual(attempts(session).map(item=>item.submissionId),["123456"]);
    session.update({accounts:[{kind:"toolbar",name:"different_user"}]});
    await session.render();
    assert.equal(session.messages.at(-1).readout.diagnostics.ownership,"Mismatch");
    assert.equal(attempts(session).length,1);
});

test("a late User Menu profile unlocks the result once and changing accounts blocks it again",async()=>{
    const session=page(url,{userMenus:[{}]});
    await session.render();
    assert.equal(session.messages.at(-1).readout.diagnostics.account,"User Menu found without a usable profile link");
    assert.deepEqual(attempts(session),[]);
    session.update({userMenus:[{profiles:["test_viewer"],closed:false}]});
    await session.render();
    session.update({userMenus:[{profiles:["test_viewer"]}]});
    await session.render();
    assert.equal(attempts(session).length,1);
    session.update({userMenus:[{profiles:["other_user"]}]});
    await session.render();
    assert.equal(session.messages.at(-1).readout.diagnostics.ownership,"Mismatch");
    assert.equal(attempts(session).length,1);
});
