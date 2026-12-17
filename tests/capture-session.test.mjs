import assert from "node:assert/strict";
import {test} from "node:test";
import {getSampleSubmission} from "../dev/submission-samples.js";
import {createCaptureSession} from "../src/capture/capture-session.js";
import {captureSubmission} from "../src/capture/manual-capture.js";

const accepted=getSampleSubmission("accepted");
const failure=getSampleSubmission("wrong-answer");
const otherProblem=getSampleSubmission("same-tree");
const problemSlug=accepted.problemSlug;

function observe(session,...candidates){
    return session.observe({problemSlug,resultVisible:true,candidates});
}

test("counts stable IDs once and keeps accepted and failed snapshots with exact submitted code",()=>{
    const session=createCaptureSession();
    assert.equal(observe(session,accepted),"inactive");
    session.toggle(problemSlug);
    const result={...accepted};
    assert.equal(observe(session,result),"captured");
    assert.equal(observe(session,result),"duplicate");
    result.code="Edited after submission";
    assert.equal(observe(session,result),"conflict");
    assert.equal(observe(session,{...accepted,submissionId:"fixture-same-code"}),"captured");
    assert.equal(observe(session,failure),"captured");

    const {active,snapshots}=session.status();
    assert.equal(active,true);
    assert.deepEqual(snapshots.map(({status,code})=>[status,code]),[
        ["Accepted",accepted.code],["Accepted",accepted.code],["Wrong Answer",failure.code]
    ]);
    assert.ok(snapshots.every(Object.isFrozen));
    session.toggle(problemSlug);
    assert.deepEqual(session.status(),{active:false,snapshots:[]});
});

test("rejects ambiguous, mismatched, and incomplete result events without counting them",()=>{
    const session=createCaptureSession();
    session.toggle(problemSlug);
    assert.equal(observe(session),"incomplete");
    assert.equal(observe(session,accepted,failure),"ambiguous");
    assert.equal(observe(session,otherProblem),"identityMismatch");
    assert.equal(observe(session,{...accepted,isSample:false}),"identityMismatch");
    for(const fields of [{submissionId:undefined},{submittedAt:undefined},{submittedAt:"Today"},{status:"Judging"},{code:""}]){
        assert.equal(observe(session,{...accepted,...fields}),"incomplete");
    }
    assert.deepEqual(session.status(),{active:true,snapshots:[]});
});

test("preserves snapshots across views, skips hidden results, and stops at a problem change",()=>{
    const session=createCaptureSession();
    const otherTab=createCaptureSession();
    session.toggle(problemSlug);
    assert.equal(observe(session,accepted),"captured");
    const hidden={...failure,get code(){assert.fail("A hidden result was read");}};
    assert.equal(session.observe({problemSlug,resultVisible:false,candidates:[hidden]}),"hidden");
    assert.deepEqual(session.status().snapshots,[accepted]);
    assert.equal(observe(otherTab,accepted),"inactive");
    assert.equal(session.observe({problemSlug:otherProblem.problemSlug,resultVisible:false}),"problemChanged");
    assert.deepEqual(session.status(),{active:false,snapshots:[]});
    assert.equal(observe(session,accepted),"inactive");
});

function element(){
    return Object.assign(new EventTarget(),{
        append(...children){this.children.push(...children);},
        replaceChildren(...children){this.children=children;},
        children:[]
    });
}

test("routes Alt+G to the fixture tab and clears the fixture session when the document leaves",async(context)=>{
    const nodes=new Map();
    const document=Object.assign(new EventTarget(),{
        hidden:false,
        createElement:element,
        querySelector(name){
            if(!nodes.has(name)){
                nodes.set(name,element());
            }
            return nodes.get(name);
        }
    });
    const window=new EventTarget();
    const id="example-extension";
    const tab={id:42,url:`chrome-extension://${id}/dev/capture-session.html`};
    let listener;
    const chrome={tabs:{getCurrent:async()=>tab},runtime:{
        id,getURL:(path)=>`chrome-extension://${id}/${path}`,
        onMessage:{addListener:(callback)=>{listener=callback;}},
        async sendMessage(message){
            let response;
            listener(message,{id},(value)=>{response=value;});
            return response;
        }
    }};
    Object.assign(globalThis,{chrome,document,window});
    context.after(()=>{
        delete globalThis.chrome;
        delete globalThis.document;
        delete globalThis.window;
    });
    await import("../dev/capture-session.js");
    const select=(selector,value)=>{
        const node=nodes.get(selector);
        node.value=value;
        node.dispatchEvent(new Event("change"));
    };
    const status=()=>nodes.get("#status").textContent;
    const shortcut=(target=tab)=>captureSubmission("capture-submission",target);
    await shortcut({...tab,id:99});
    assert.match(status(),/Session inactive/);
    await shortcut({id:tab.id});
    assert.match(status(),/Session active · 0 captured attempts/);

    select("#view",accepted.submissionId);
    nodes.get("#editor").value="An edited draft";
    select("#view","description");
    select("#view",accepted.submissionId);
    assert.match(status(),/1 captured attempt$/);
    assert.equal(nodes.get("#snapshots").children[0].children[1].textContent,accepted.code);
    document.hidden=true;
    select("#view",failure.submissionId);
    assert.match(status(),/1 captured attempt$/);
    document.hidden=false;
    document.dispatchEvent(new Event("visibilitychange"));
    assert.match(status(),/2 captured attempts/);

    select("#problem",otherProblem.problemSlug);
    assert.match(status(),/Session inactive · 0 captured attempts · The problem changed/);
    await shortcut();
    select("#view",otherProblem.submissionId);
    assert.match(status(),/Session active · 1 captured attempt/);
    await shortcut();
    assert.match(status(),/Session inactive · 0 captured attempts/);
    await shortcut();
    assert.match(status(),/Session active · 1 captured attempt/);
    window.dispatchEvent(new Event("pagehide"));
    assert.match(status(),/Session inactive · 0 captured attempts/);
    assert.deepEqual(nodes.get("#snapshots").children,[]);
});
