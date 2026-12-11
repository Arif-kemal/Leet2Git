import assert from "node:assert/strict";
import {test} from "node:test";
import {getSampleSubmission} from "../dev/submission-samples.js";
import {enqueueSync,readSyncQueue,removeSyncEntry,resumeQueuedAuthentication,updateSyncEntry} from "../src/storage/sync-queue.js";

const key="githubSyncQueue";
const accountId=42;
const repository={id:73,owner:"Arif-kemal",name:"Leet2Git-Creation-Test",defaultBranch:"feature/solutions"};
const baseSubmission=getSampleSubmission("wrong-answer");
const secret="do-not-store-or-report";

function request(submission={},destination={}){
    return {accountId,repository,submission:{...baseSubmission,...submission},...destination};
}

function mockStorage(context,initial){
    const data=initial===undefined?{}:{[key]:structuredClone(initial)};
    const options={reads:0,writes:0,failRead:false,failWrite:false,beforeWrite:undefined};
    globalThis.chrome={storage:{local:{
        async get(requested){
            assert.equal(requested,key);
            options.reads++;
            if(options.failRead){
                throw new Error(secret);
            }
            return {[key]:structuredClone(data[key])};
        },
        async set(update){
            assert.deepEqual(Object.keys(update),[key]);
            options.writes++;
            await options.beforeWrite?.(options.writes);
            if(options.failWrite){
                throw new Error(secret);
            }
            Object.assign(data,structuredClone(update));
        }
    }}};
    context.after(()=>delete globalThis.chrome);
    return {data,options};
}

test("resumes only the current account's authentication failures with one storage read and write",async(context)=>{
    const {options}=mockStorage(context);
    const first=(await enqueueSync(request({submissionId:"sample-first"}))).entry;
    const isolated=(await enqueueSync(request({},{accountId:88}))).entry;
    const later=(await enqueueSync(request({submissionId:"sample-later"}))).entry;
    for(const entry of [first,isolated,later]){
        await updateSyncEntry(entry.id,{state:"blocked",failure:"authentication",attempts:1});
    }
    const {reads,writes}=options;
    assert.equal(await resumeQueuedAuthentication(accountId),true);
    assert.equal(options.reads,reads+1);
    assert.equal(options.writes,writes+1);
    assert.deepEqual(await readSyncQueue(),[first,{...isolated,state:"blocked",failure:"authentication",attempts:1},later]);
    assert.equal(await resumeQueuedAuthentication(accountId),false);
    assert.equal(options.writes,writes+1);
});

test("persists normalized submission and destination fields without credentials",async(context)=>{
    const {data,options}=mockStorage(context);
    const input=request({language:" python3 ",status:" wrong answer ",accessToken:secret,sessionCookie:secret},
        {repository:{...repository,refreshToken:secret},clientSecret:secret,authorizationCode:secret});
    assert.deepEqual(await readSyncQueue(),[]);
    const before=Date.now();
    const {entry,added}=await enqueueSync(input);
    assert.equal(added,true);
    assert.match(entry.id,/^[a-f0-9-]{36}$/);
    assert.ok(entry.createdAt>=before && entry.createdAt<=Date.now());
    assert.deepEqual(entry,{id:entry.id,accountId,repository:{id:repository.id,owner:repository.owner,name:repository.name},
        submission:baseSubmission,createdAt:entry.createdAt,state:"queued",attempts:0});
    assert.deepEqual(data[key],{version:1,entries:[entry]});
    assert.doesNotMatch(JSON.stringify(data),/do-not-store-or-report|accessToken|refreshToken|sessionCookie|clientSecret|authorizationCode/);
    assert.deepEqual(await readSyncQueue(),[entry]);
    assert.equal(options.writes,1);
});

test("rejects invalid account and repository identities, incomplete submissions, and unsafe generated paths",async(context)=>{
    const {data,options}=mockStorage(context);
    const longSlug="x".repeat(255);
    for(const invalid of [
        request({},{accountId:-7}),request({},{accountId:"42"}),request({},{repository:{...repository,id:0}}),
        request({},{repository:{...repository,owner:"bad/owner"}}),request({},{repository:{...repository,name:".."}}),
        request({},{repository:{...repository,name:"repo\n"}}),request({language:"TypeScript"}),request({status:"Pending"}),
        request({code:""}),request({problemSlug:"../../notes"}),request({problemSlug:longSlug,problemUrl:`https://leetcode.com/problems/${longSlug}/`})
    ]){
        await assert.rejects(enqueueSync(invalid));
    }
    assert.equal(data[key],undefined);
    assert.equal(options.writes,0);
});

test("deduplicates canonical submissions within one account, repository, and language",async(context)=>{
    const {options}=mockStorage(context);
    const original=await enqueueSync(request());
    assert.deepEqual(await enqueueSync(request({language:"python3",status:"WRONG ANSWER"},
        {repository:{...repository,owner:repository.owner.toLowerCase()}})),{entry:original.entry,added:false});
    for(const change of [{status:"Accepted"},{code:"raise RuntimeError()"},{problemTitle:"Different title"}]){
        await assert.rejects(enqueueSync(request(change)),{code:"duplicateConflict"});
    }
    assert.equal(options.writes,1);
    assert.deepEqual(await readSyncQueue(),[original.entry]);

    const java=await enqueueSync(request({language:"Java"}));
    const anotherAccount=await enqueueSync(request({},{accountId:88}));
    const anotherRepository=await enqueueSync(request({},{repository:{...repository,id:77,name:"Other"}}));
    assert.deepEqual(await readSyncQueue(),[original.entry,java.entry,anotherAccount.entry,anotherRepository.entry]);
    assert.ok(java.added && anotherAccount.added && anotherRepository.added);
});

test("serializes concurrent enqueue, update, and removal without losing FIFO order",async(context)=>{
    const {options}=mockStorage(context);
    const first=await enqueueSync(request({submissionId:"sample-first"}));
    const entered=Promise.withResolvers();
    const resume=Promise.withResolvers();
    options.beforeWrite=async(writes)=>{
        if(writes===2){
            entered.resolve();
            await resume.promise;
        }
    };
    const second=enqueueSync(request({submissionId:"sample-second"}));
    await Promise.race([entered.promise,second.then(()=>assert.fail("The second write was not held."))]);
    try{
        const third=enqueueSync(request({submissionId:"sample-third"}));
        const changed=updateSyncEntry(first.entry.id,{state:"processing",attempts:1});
        const current=readSyncQueue();
        resume.resolve();
        assert.deepEqual(await current,[(await changed),(await second).entry,(await third).entry]);
        assert.equal(await removeSyncEntry(first.entry.id),true);
        assert.deepEqual(await readSyncQueue(),[(await second).entry,(await third).entry]);
    }finally{
        resume.resolve();
    }
});

test("safely reports failed storage and resumes subsequent operations",async(context)=>{
    const {data,options}=mockStorage(context);
    options.failRead=true;
    await assert.rejects(enqueueSync(request()),{code:"storage",message:"Leet2Git could not read the synchronization queue."});
    assert.equal(options.writes,0);
    options.failRead=false;
    options.failWrite=true;
    await assert.rejects(enqueueSync(request()),{code:"storage",message:"Leet2Git could not save the synchronization queue."});
    assert.equal(data[key],undefined);
    options.failWrite=false;
    const {entry}=await enqueueSync(request());
    options.failWrite=true;
    await assert.rejects(removeSyncEntry(entry.id),{code:"storage"});
    assert.deepEqual(await readSyncQueue(),[entry]);
    options.failWrite=false;
    assert.equal(await removeSyncEntry(entry.id),true);
    assert.deepEqual(data[key],{version:1,entries:[]});
});

test("permits only status updates and sanitized failure codes, then removes completed code",async(context)=>{
    const {data}=mockStorage(context);
    const {entry}=await enqueueSync(request());
    for(const patch of [{accountId:88},{repository:{...repository,id:3}},{submission:{code:secret}},{failure:secret},
        {attempts:-1},{nextAt:"soon"},{state:"other"}]){
        await assert.rejects(updateSyncEntry(entry.id,patch),{code:"invalid"});
    }
    assert.deepEqual(await readSyncQueue(),[entry]);
    const retry=await updateSyncEntry(entry.id,{state:"retry",attempts:1,nextAt:123456789,failure:"rateLimit"});
    assert.deepEqual(retry,{...entry,state:"retry",attempts:1,nextAt:123456789,failure:"rateLimit"});
    assert.deepEqual(await updateSyncEntry(entry.id,{state:"queued",attempts:0,nextAt:undefined,failure:undefined}),entry);
    assert.equal(await removeSyncEntry(entry.id),true);
    assert.equal(await updateSyncEntry(entry.id,{state:"blocked"}),undefined);
    assert.equal(await removeSyncEntry(entry.id),false);
    assert.deepEqual(data[key],{version:1,entries:[]});
});

test("enforces the entry count limit without evicting stored submissions",async(context)=>{
    const {options}=mockStorage(context);
    const entries=await Promise.all(Array.from({length:50},(_,index)=>enqueueSync(request({submissionId:`sample-limit-${index}`}))));
    await assert.rejects(enqueueSync(request()),{code:"limit"});
    assert.equal(options.writes,50);
    assert.deepEqual(await readSyncQueue(),entries.map(({entry})=>entry));
    assert.equal(new Set(entries.map(({entry})=>entry.id)).size,50);
});

test("enforces the UTF-8 storage limit and leaves room for retry state",async(context)=>{
    const {data,options}=mockStorage(context);
    const maxBytes=2*1024*1024;
    await assert.rejects(enqueueSync(request({code:"é".repeat(maxBytes/2)})),{code:"limit"});
    assert.equal(options.writes,0);

    const {entry}=await enqueueSync(request({code:"a"}));
    const baseline=Buffer.byteLength(JSON.stringify(data[key]));
    await removeSyncEntry(entry.id);
    const large=await enqueueSync(request({code:"a".repeat(maxBytes-baseline-128)}));
    const updated=await updateSyncEntry(large.entry.id,{
        state:"uncertain",attempts:Number.MAX_SAFE_INTEGER,nextAt:Number.MAX_SAFE_INTEGER,failure:"initialCommitRequired"
    });
    assert.equal(updated.state,"uncertain");
    assert.ok(Buffer.byteLength(JSON.stringify(data[key]))<=maxBytes);
    await assert.rejects(enqueueSync(request({submissionId:"sample-no-room"})),{code:"limit"});
    assert.deepEqual(await readSyncQueue(),[updated]);
});

test("preserves entries across module restarts and refuses to replace corrupted storage",async(context)=>{
    const {data,options}=mockStorage(context);
    const {entry}=await enqueueSync(request());
    const processing=await updateSyncEntry(entry.id,{state:"processing",attempts:2});
    const restarted=await import("../src/storage/sync-queue.js?restart-test");
    assert.deepEqual(await restarted.readSyncQueue(),[processing]);
    for(const corrupt of [
        {version:2,entries:[processing]},
        {version:1,entries:[processing,processing]},
        {version:1,entries:[{...processing,failure:secret}]},
        {version:1,entries:[{...processing,accessToken:secret}]}
    ]){
        data[key]=structuredClone(corrupt);
        await assert.rejects(restarted.enqueueSync(request({submissionId:"sample-restart"})),{code:"invalid"});
        assert.deepEqual(data[key],corrupt);
    }
    assert.equal(options.writes,2);
});
