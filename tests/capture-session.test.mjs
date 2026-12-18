import assert from "node:assert/strict";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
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
        createElementNS(namespace,tag){return this.createElement(tag);},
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
    assert.equal(badge.dataset.state,"saved");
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

test("the four cat faces share one count and respect reduced motion",context=>{
    const document=fixtureDocument();
    const host=document.createElement("span");
    const update=mountCaptureIndicator(host);
    const [badge]=host.children;
    const faces=badge.children.slice(2,6);
    const counter=badge.children.at(-1);
    assert.deepEqual(faces.map(face=>face.attributes["data-cat"]),["inactive","active","saved","attention"]);
    assert.ok([...faces,counter].every(item=>item.attributes["aria-hidden"]==="true"));
    let reduced=false,bounces=0;
    counter.animate=()=>bounces++;
    const original=globalThis.matchMedia;
    globalThis.matchMedia=query=>({matches:reduced && query==="(prefers-reduced-motion: reduce)"});
    context.after(()=>{
        if(original){globalThis.matchMedia=original;}
        else{delete globalThis.matchMedia;}
    });
    update({active:true,count:0});
    assert.equal(badge.dataset.state,"active");
    update({active:true,count:1});
    update({active:true,count:1});
    assert.equal(counter.textContent,"1");
    assert.equal(bounces,1);
    reduced=true;
    update({active:true,count:2});
    assert.equal(counter.textContent,"2");
    assert.equal(bounces,1);
    assert.equal(badge.dataset.state,"saved");
    update({active:true,count:null});
    assert.equal(counter.textContent,"?");
    assert.equal(badge.dataset.state,"attention");
    assert.equal(badge.children[2],faces[0]);
});

test("the injected badge opens local attempts and survives layout changes on the same problem",()=>{
    const document=fixtureDocument();
    const create=document.createElement.bind(document);
    document.createElement=(tag)=>Object.assign(create(tag),{
        tag,style:{setProperty(name,value){this[name]=value;}},
        append(...children){
            for(const child of children){
                child.remove();
                child.parentNode=this;
                this.children.push(child);
            }
        },
        replaceChildren(...children){
            for(const child of [...this.children]){child.remove();}
            this.append(...children);
        },
        remove(){
            if(this.parentNode){
                this.parentNode.children=this.parentNode.children.filter((child)=>child!==this);
                this.parentNode=undefined;
            }
        },
        contains(child){return this===child || this.children.some((node)=>node.contains(child));},
        focus(){document.activeElement=this;},
        getBoundingClientRect(){return {width:44,height:44};}
    });
    document.documentElement=document.createElement("html");
    document.body=document.createElement("body");
    let controls=[];
    document.elementsFromPoint=()=>controls;
    const navigation=new EventTarget();
    const location={origin:"https://leetcode.com",pathname:"/problems/two-sum/description/"};
    let onMutation,layout,disconnected=false,styled=false;
    const mount=runInNewContext(`(${mountCaptureIndicator})`,{
        document,navigation,location,crypto,AbortController,innerWidth:1000,innerHeight:800,
        MutationObserver:class{
            constructor(callback){onMutation=callback;}
            observe(){}
            disconnect(){disconnected=true;}
        },
        ResizeObserver:class{observe(){} disconnect(){}},
        addEventListener(){},requestAnimationFrame(callback){layout=callback;return 1;},
        getComputedStyle:()=>({getPropertyValue:()=>styled?"1":""})
    });
    const render=(state)=>mount(null,{page:{path:location.pathname,problemSlug:"two-sum"},state});
    assert.equal(render(),true);
    const [host]=document.body.children;
    const [badge,panel]=host.children;
    const [label,tooltip]=badge.children;
    assert.equal(badge.tag,"button");
    assert.equal(badge.type,"button");
    assert.equal(label.textContent,"Leet2Git · 0 captured");
    assert.equal(badge.dataset.state,"inactive");
    assert.equal(host.style.right,"16px");
    assert.equal(host.dataset.align,"end");
    assert.equal(panel.hidden,true);

    styled=true;
    location.pathname="/problems/two-sum/submissions/123456/";
    navigation.dispatchEvent(new Event("currententrychange"));
    const attempts=[{submissionId:"123456",status:"Accepted",submittedAt:"Dec 18, 2026 09:44"},
        {submissionId:"123457",status:"Wrong Answer",submittedAt:"Dec 18, 2026 09:47"}];
    assert.equal(render({attempts,pendingDetails:true}),false);
    assert.deepEqual(document.body.children,[host]);
    assert.equal(host.children[0],badge);
    assert.equal(badge.dataset.state,"attention");
    assert.equal(label.textContent,"Leet2Git · 2 captured");
    const [notice,list]=panel.children;
    assert.deepEqual(list.children,[]);
    badge.dispatchEvent(new Event("click"));
    assert.equal(panel.hidden,false);
    assert.equal(badge.attributes["aria-expanded"],"true");
    assert.equal(badge.attributes["aria-controls"],panel.id);
    assert.match(notice.textContent,/Problem details pending/);
    assert.deepEqual(list.children.map(({textContent})=>textContent),[
        "#123456 · Accepted · Dec 18, 2026 09:44","#123457 · Wrong Answer · Dec 18, 2026 09:47"]);
    panel.dispatchEvent(Object.assign(new Event("keydown"),{key:"Escape"}));
    assert.equal(panel.hidden,true);
    assert.equal(document.activeElement,badge);
    assert.deepEqual(list.children,[]);

    render({attempts});
    assert.equal(badge.dataset.state,"saved");
    badge.dispatchEvent(new Event("click"));
    assert.equal(notice.hidden,true);
    badge.dispatchEvent(new Event("click"));
    assert.match(tooltip.textContent,/2 captured attempts · Alt\+G to capture/);
    assert.doesNotMatch(tooltip.textContent,/capture active|sync/i);
    controls=[{closest:()=>true}];
    onMutation([{target:document.body}]);
    layout();
    assert.equal(host.style.bottom,"16px");
    assert.equal(host.style.left,"16px");
    assert.equal(host.dataset.align,"start");

    controls=[];
    document.body=document.createElement("body");
    onMutation([{target:document.documentElement}]);
    layout();
    assert.deepEqual(document.body.children,[host]);
    assert.equal(host.style.right,"16px");
    assert.equal(label.textContent,"Leet2Git · 2 captured");

    render({active:true,attempts,review:true});
    assert.equal(label.textContent,"Leet2Git · Active · 2 captured");
    assert.equal(badge.dataset.state,"attention");
    assert.equal(panel.children[2].hidden,false);
    assert.equal(panel.children[2].textContent,"Review GitHub destination");
    render({active:false,attempts});
    assert.equal(label.textContent,"Leet2Git · Stopped · 2 captured");
    assert.equal(badge.dataset.state,"inactive");
    assert.equal(panel.children[2].hidden,true);

    location.pathname="/problems/two-sum/submissions/";
    navigation.dispatchEvent(new Event("currententrychange"));
    location.pathname="/problems/two-sum/description/";
    navigation.dispatchEvent(new Event("currententrychange"));
    assert.deepEqual(document.body.children,[host]);
    location.pathname="/contest/weekly-contest-1/problems/two-sum/";
    navigation.dispatchEvent(new Event("currententrychange"));
    assert.equal(document.body.children.length,0);
    assert.equal(disconnected,true);
    assert.equal(mount(null,{page:{path:"/problems/two-sum/description/",problemSlug:"two-sum"}}),false);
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
    assert.equal(badge().dataset.state,"saved");
    assert.match(tooltip(),/^1 captured attempt ·/);
    assert.equal(snapshots()[0].children[1].textContent,otherProblem.code);
    removed(tab.id);
    await settle();
    assert.deepEqual(await storage.get("captureFixtureSessions"),{captureFixtureSessions:undefined});
});
