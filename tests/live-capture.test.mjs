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
        chrome:{runtime:{async sendMessage(message){messages.push(structuredClone(message));return {active:true};}}}
    });
    const read=runInContext(`(${readSubmissionPage})`,world);
    const observe=runInContext(`(${observeLeetCodePage})`,world);
    assert.equal(read(location.pathname,"two-sum",null,{install:true}),true);
    assert.equal(observe("two-sum","session-id"),true);
    async function render(){
        for(const [id,callback] of [...frames]){
            frames.delete(id);
            await callback();
        }
    }
    function update(options,target={nodeType:1,closest:()=>null}){
        Object.assign(document,submissionDetail(options));
        mutate([{target}]);
    }
    function navigate(path){
        location.pathname=path;
        navigation.dispatchEvent(new Event("currententrychange"));
    }
    return {messages,render,update,navigate,document,details:()=>world.leet2gitSubmissionObserver.details(),
        stop:()=>observe("two-sum"),disconnected:()=>disconnected};
}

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
