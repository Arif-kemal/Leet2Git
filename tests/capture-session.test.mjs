import assert from "node:assert/strict";
import {test} from "node:test";
import {getSampleSubmission} from "../dev/submission-samples.js";
import {createCaptureSession} from "../src/capture/capture-session.js";
import {createFixtureSessionStore} from "../src/capture/fixture-sessions.js";
import {captureSubmission} from "../src/capture/manual-capture.js";
import {mountCaptureIndicator} from "../src/capture/status-indicator.js";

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

function memoryStorage(){
    const values={};
    const storage={
        async get(key){
            if(storage.failRead){
                throw new Error("Session storage unavailable");
            }
            return {[key]:structuredClone(values[key])};
        },
        async set(items){
            if(storage.failWrite){
                throw new Error("Session storage quota exceeded");
            }
            Object.assign(values,structuredClone(items));
        },
        async remove(key){delete values[key];}
    };
    return storage;
}

function viewOf(candidate){
    return {problemSlug:candidate.problemSlug,resultVisible:true,candidates:[candidate]};
}

test("restores independent sessions and their snapshots in a restarted worker",async()=>{
    const storage=memoryStorage();
    const options={getStorage:()=>storage,tabIsOpen:async()=>true};
    let sessions=createFixtureSessionStore(options);
    await Promise.all([
        sessions.update(1,"toggle",viewOf(accepted)),sessions.update(2,"toggle",viewOf(otherProblem)),
        sessions.update(1,"observe",viewOf(failure))
    ]);
    sessions=createFixtureSessionStore(options);
    assert.deepEqual(await sessions.update(1,"restore"),{active:true,problemSlug,snapshots:[accepted,failure]});
    assert.deepEqual((await sessions.update(2,"restore")).snapshots,[otherProblem]);
    assert.equal((await sessions.update(1,"observe",viewOf(accepted))).outcome,"duplicate");
    assert.equal((await sessions.update(1,"observe",viewOf(otherProblem))).outcome,"problemChanged");
    assert.equal((await sessions.update(1,"restore")).active,false);
    assert.equal((await sessions.update(2,"restore")).active,true);
    await sessions.update(2,"toggle",viewOf(otherProblem));
    assert.deepEqual(await storage.get("captureFixtureSessions"),{captureFixtureSessions:undefined});
});

test("cleans up a closed tab after queued writes and refuses to start it again",async()=>{
    const storage=memoryStorage();
    let open=true;
    const sessions=createFixtureSessionStore({getStorage:()=>storage,tabIsOpen:async()=>open});
    await sessions.update(1,"toggle",viewOf(accepted));
    const pending=sessions.update(1,"observe",viewOf(failure));
    open=false;
    await Promise.all([pending,sessions.close(1)]);
    assert.deepEqual((await sessions.update(1,"restore")).snapshots,[]);
    assert.equal((await sessions.update(1,"toggle",viewOf(accepted))).outcome,"tabClosed");
    assert.deepEqual(await storage.get("captureFixtureSessions"),{captureFixtureSessions:undefined});
});

test("preserves committed snapshots when capture limits or Chrome quota block a write",async()=>{
    const storage=memoryStorage();
    const options={getStorage:()=>storage,tabIsOpen:async()=>true};
    const limited=createFixtureSessionStore({...options,maxAttempts:1});
    await limited.update(1,"toggle",viewOf(accepted));
    assert.equal((await limited.update(1,"observe",viewOf(accepted))).outcome,"duplicate");
    const overflow=await limited.update(1,"observe",viewOf(failure));
    assert.equal(overflow.outcome,"limit");
    assert.deepEqual(overflow.snapshots,[accepted]);

    const bounded=createFixtureSessionStore({...options,maxBytes:1024});
    const large={...failure,code:"x".repeat(1500)};
    assert.equal((await bounded.update(2,"toggle",viewOf(large))).outcome,"limit");
    assert.equal((await bounded.update(2,"restore")).active,false);

    const restarted=createFixtureSessionStore(options);
    storage.failWrite=true;
    const blocked=await restarted.update(1,"observe",viewOf(failure));
    assert.equal(blocked.outcome,"storageError");
    assert.deepEqual(blocked.snapshots,[accepted]);
    assert.deepEqual((await restarted.update(1,"restore")).snapshots,[accepted]);
    storage.failWrite=false;
    const recovered=await restarted.update(1,"observe",viewOf(failure));
    assert.deepEqual(recovered.snapshots,[accepted,failure]);
});

function element(document){
    return Object.assign(new EventTarget(),{
        append(...children){this.children.push(...children);},
        replaceChildren(...children){this.children=children;},
        setAttribute(name,value){this.attributes[name]=value;},
        attributes:{},children:[],dataset:{},ownerDocument:document
    });
}

function fixtureDocument(){
    const nodes=new Map();
    return Object.assign(new EventTarget(),{
        hidden:false,
        createElement(){return element(this);},
        querySelector(name){
            if(!nodes.has(name)){
                nodes.set(name,this.createElement());
            }
            return nodes.get(name);
        }
    });
}

test("the capture badge exposes state, shortcut, count, and keyboard tooltip dismissal",()=>{
    const document=fixtureDocument();
    const target=document.createElement("span");
    const update=mountCaptureIndicator(target,{shortcut:"Alt+G"});
    const [badge]=target.children;
    const [label,tooltip]=badge.children;
    assert.equal(badge.tabIndex,0);
    assert.equal(badge.attributes["aria-describedby"],tooltip.id);
    assert.equal(tooltip.attributes.role,"tooltip");
    assert.equal(label.attributes.role,"status");
    assert.equal(badge.dataset.state,"inactive");
    assert.match(tooltip.textContent,/0 captured attempts · Alt\+G to start capture/);
    update({active:true,count:2});
    assert.equal(badge.dataset.state,"active");
    assert.match(tooltip.textContent,/2 captured attempts · Alt\+G to stop capture/);
    update({active:true,count:2,attention:"The capture storage limit was reached."});
    assert.equal(badge.dataset.state,"attention");
    assert.equal(label.textContent,"Capture needs attention");
    assert.match(tooltip.textContent,/storage limit/);
    badge.dispatchEvent(Object.assign(new Event("keydown"),{key:"Escape"}));
    assert.equal(badge.dataset.dismissed,"");
    badge.dispatchEvent(new Event("focus"));
    assert.equal(badge.dataset.dismissed,undefined);
});

test("routes Alt+G, restores the selected fixture on reload, and removes it when the tab closes",async(context)=>{
    const id="example-extension";
    const tab={id:42,url:`chrome-extension://${id}/dev/capture-session.html`};
    const storage=memoryStorage();
    let registerWorker=true,worker,fixture,removed;
    const chrome={tabs:{getCurrent:async()=>tab,get:async()=>tab,onRemoved:{addListener:(callback)=>{removed=callback;}}},
        storage:{session:storage},runtime:{
        id,getURL:(path)=>`chrome-extension://${id}/${path}`,
        onMessage:{addListener(callback){
            if(registerWorker){worker=callback;}
            else{fixture=callback;}
        }},
        async sendMessage(message){
            return new Promise((resolve)=>{
                const fromFixture=message.type==="capture.fixtureSession";
                const sender=fromFixture?{id,tab,frameId:0,url:tab.url}:{id};
                const listener=fromFixture?worker:fixture;
                if(!listener(message,sender,resolve)){
                    resolve();
                }
            });
        }
    }};
    globalThis.chrome=chrome;
    context.after(()=>{
        delete globalThis.chrome;
        delete globalThis.document;
    });
    await import("../src/background/service-worker.js?fixture-session-test");
    registerWorker=false;
    let document=fixtureDocument();
    globalThis.document=document;
    await import("../dev/capture-session.js?initial");
    const settle=()=>new Promise((resolve)=>setImmediate(resolve));
    const select=async(selector,value)=>{
        const node=document.querySelector(selector);
        node.value=value;
        node.dispatchEvent(new Event("change"));
        await settle();
    };
    const badge=()=>document.querySelector("#status").children[0];
    const tooltip=()=>badge().children[1].textContent;
    const snapshots=()=>document.querySelector("#snapshots").children;
    const shortcut=(target=tab)=>captureSubmission("capture-submission",target);
    await shortcut({...tab,id:99});
    assert.equal(badge().dataset.state,"inactive");
    await shortcut({id:tab.id});
    assert.equal(badge().dataset.state,"active");
    assert.match(tooltip(),/0 captured attempts/);

    await select("#view",accepted.submissionId);
    document.querySelector("#editor").value="An edited draft";
    await select("#view","description");
    await select("#view",accepted.submissionId);
    assert.match(tooltip(),/^1 captured attempt ·/);
    assert.equal(snapshots()[0].children[1].textContent,accepted.code);
    document.hidden=true;
    await select("#view",failure.submissionId);
    assert.match(tooltip(),/^1 captured attempt ·/);
    document.hidden=false;
    storage.failWrite=true;
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    assert.equal(badge().dataset.state,"attention");
    assert.match(tooltip(),/^1 captured attempt ·/);
    storage.failWrite=false;
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    assert.match(tooltip(),/2 captured attempts/);

    await select("#problem",otherProblem.problemSlug);
    assert.equal(badge().dataset.state,"inactive");
    assert.match(tooltip(),/The problem changed/);
    await shortcut();
    await select("#view",otherProblem.submissionId);
    document=fixtureDocument();
    globalThis.document=document;
    storage.failRead=true;
    await import("../dev/capture-session.js?reloaded");
    assert.equal(badge().dataset.state,"attention");
    assert.match(tooltip(),/Alt\+G to retry loading/);
    storage.failRead=false;
    await shortcut();
    assert.equal(document.querySelector("#problem").value,otherProblem.problemSlug);
    assert.equal(badge().dataset.state,"active");
    assert.match(tooltip(),/^1 captured attempt ·/);
    assert.equal(snapshots()[0].children[1].textContent,otherProblem.code);
    removed(tab.id);
    await settle();
    assert.deepEqual(await storage.get("captureFixtureSessions"),{captureFixtureSessions:undefined});
});
