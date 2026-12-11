import assert from "node:assert/strict";
import {test} from "node:test";
import {getSampleSubmission,sampleOptions} from "../dev/submission-samples.js";
import {createMemoryStatistics} from "../dev/statistics-memory.mjs";
import {createStatisticsRecorder} from "../src/background/statistics-recorder.js";
import {readStatistics,recordStatistics,statisticsObservation,statisticsScope} from "../src/storage/statistics.js";

const account=42;
const sampleScope=statisticsScope(account,true);
const observation=(key,accountId=account)=>statisticsObservation(accountId,getSampleSubmission(key));

function memoryRecorder(memory=createMemoryStatistics()){
    const state={};
    const faults={};
    const localStorage=()=>({
        async get(key){return {[key]:structuredClone(state[key])};},
        async set(items){
            if(faults.set?.(items)){
                throw new Error("Simulated local storage failure.");
            }
            Object.assign(state,structuredClone(items));
        }
    });
    const restart=()=>createStatisticsRecorder({localStorage,record:(event)=>recordStatistics(event,memory.transact),
        read:(scope)=>readStatistics(scope,memory.transact)});
    return {state,faults,restart,memory};
}

test("counts unique problems, submissions, outcomes, languages, and UTC activity with concurrent observations",async()=>{
    const {transact,operations,records}=createMemoryStatistics();
    const recorded=await Promise.all(sampleOptions.map(({key})=>recordStatistics(observation(key),transact)));
    assert.equal(recorded.filter((result)=>result==="duplicate").length,1);
    assert.equal(operations.reads,13*6+1);
    assert.equal(operations.writes,13*6);
    assert.ok([...records.values()].every((value)=>!Object.hasOwn(value,"code")));
    const {summary,daily,weekly}=await readStatistics(sampleScope,transact);
    assert.equal(summary.attemptedProblems,4);
    assert.equal(summary.solvedProblems,3);
    assert.equal(summary.solvedAfterFailure,1);
    assert.equal(summary.submissions,13);
    assert.equal(summary.accepted,8);
    assert.deepEqual(summary.difficulties,{
        Easy:{attemptedProblems:2,solvedProblems:2,submissions:11},
        Medium:{attemptedProblems:1,solvedProblems:1,submissions:1},
        Hard:{attemptedProblems:1,solvedProblems:0,submissions:1}
    });
    assert.deepEqual(summary.results,{Accepted:8,"Wrong Answer":3,"Runtime Error":1,"Time Limit Exceeded":1,
        "Memory Limit Exceeded":0,"Compile Error":0});
    assert.deepEqual(summary.languages,{Python:8,C:1,"C++":1,Java:1,JavaScript:2});
    assert.equal(daily.length,7);
    assert.deepEqual(daily[0],{date:"2025-02-06",submissions:1,accepted:1});
    assert.deepEqual(weekly,[{date:"2025-02-03",submissions:4,accepted:3},{date:"2025-01-27",submissions:2,accepted:2},
        {date:"2025-01-06",submissions:1,accepted:1},{date:"2024-12-30",submissions:6,accepted:2}]);
});

test("delayed failures and accepted submissions revise first-solve learning progress by timestamp",async()=>{
    const {transact}=createMemoryStatistics();
    const accepted=observation("accepted");
    await recordStatistics(accepted,transact);
    const progress=async()=>(await readStatistics(sampleScope,transact)).summary.solvedAfterFailure;
    assert.equal(await progress(),0);
    await recordStatistics(observation("time-limit"),transact);
    assert.equal(await progress(),0);
    await recordStatistics(observation("delayed"),transact);
    assert.equal(await progress(),1);
    const delayedAccepted={...accepted,submission:{...accepted.submission,submissionId:"older-accepted",submittedAt:"2024-12-31T12:00:00.000Z"}};
    await recordStatistics(delayedAccepted,transact);
    assert.equal(await progress(),0);
    const {summary,weekly}=await readStatistics(sampleScope,transact);
    assert.equal(summary.solvedProblems,1);
    assert.equal(summary.accepted,2);
    assert.deepEqual(weekly,[{date:"2024-12-30",submissions:4,accepted:2}]);
});

test("deduplicates stable IDs per account and source and rejects conflicting metadata",async()=>{
    const {transact}=createMemoryStatistics();
    const sample=observation("accepted");
    assert.equal(await recordStatistics(sample,transact),"recorded");
    assert.equal(await recordStatistics(sample,transact),"duplicate");
    assert.equal(await recordStatistics({...sample,submission:{...sample.submission,language:"Java"}},transact),"conflict");
    assert.equal(await recordStatistics({...sample,scope:statisticsScope(account,false)},transact),"recorded");
    assert.equal(await recordStatistics(observation("accepted",99),transact),"recorded");
    assert.equal(await recordStatistics(observation("wrong-answer",99),transact),"recorded");
    assert.equal((await readStatistics(sampleScope,transact)).summary.submissions,1);
    assert.equal((await readStatistics(statisticsScope(account,false),transact)).summary.submissions,1);
    assert.equal((await readStatistics(statisticsScope(99,true),transact)).summary.submissions,2);
});

test("caps unique statistics records per scope and across scopes without evicting observations",async()=>{
    const {transact}=createMemoryStatistics();
    const limits={perScope:1,total:2};
    const record=(key,accountId)=>recordStatistics(observation(key,accountId),transact,limits);
    assert.equal(await record("accepted"),"recorded");
    assert.equal(await record("wrong-answer"),"limit");
    assert.equal(await record("accepted"),"duplicate");
    assert.equal(await record("same-tree",99),"recorded");
    assert.equal(await record("same-tree",100),"limit");
    assert.equal((await readStatistics(sampleScope,transact)).summary.submissions,1);
    assert.equal((await readStatistics(statisticsScope(100,true),transact)).summary.submissions,0);
});

test("disabled collection stores no observations and turning it off preserves data across restarts",async()=>{
    const {state,restart,memory}=memoryRecorder();
    const recorder=restart();
    await recorder.observe(account,getSampleSubmission("accepted"));
    assert.deepEqual(state,{});
    assert.equal(memory.operations.transactions,0);
    await recorder.setEnabled(account,true,true);
    await recorder.observe(99,getSampleSubmission("accepted"));
    await recorder.observe(account,{...getSampleSubmission("accepted"),isSample:false});
    const reopened=restart();
    assert.equal(await reopened.enabled(account,true),true);
    await reopened.observe(account,getSampleSubmission("wrong-answer"));
    await reopened.setEnabled(account,true,false);
    await reopened.observe(account,getSampleSubmission("accepted"));
    const {collecting,data}=await restart().snapshot(account,true);
    assert.equal(collecting,false);
    assert.equal(data.summary.submissions,1);
    assert.equal(data.summary.accepted,0);
});

test("recovers aborted transactions and replay after commit without counting an observation twice",async()=>{
    const {state,faults,restart,memory}=memoryRecorder();
    const recorder=restart();
    await recorder.setEnabled(account,true,true);
    memory.faults.write=(key)=>key[1]==="week";
    assert.equal(await recorder.observe(account,getSampleSubmission("accepted")),undefined);
    const afterAbort=await recorder.snapshot(account,true);
    assert.equal(afterAbort.data.summary.submissions,0);
    assert.equal(afterAbort.waiting,1);
    assert.deepEqual(afterAbort.data.daily,[]);
    assert.equal(memory.records.size,0);
    assert.deepEqual(Object.keys(state.statisticsPending.observations[0].submission).sort(),
        ["difficulty","language","problemId","status","submissionId","submittedAt"]);

    memory.faults.write=undefined;
    faults.set=(items)=>items.statisticsPending?.observations.length===0;
    const afterCommit=await restart().snapshot(account,true);
    assert.equal(afterCommit.data.summary.submissions,1);
    assert.equal(afterCommit.waiting,1);
    faults.set=undefined;
    const recovered=await restart().snapshot(account,true);
    assert.equal(recovered.data.summary.submissions,1);
    assert.equal(recovered.waiting,0);
});

test("reports failed staging and a full buffer while retaining previously staged observations",async()=>{
    const {state,faults,restart,memory}=memoryRecorder();
    const recorder=restart();
    await recorder.setEnabled(account,true,true);
    faults.set=(items)=>Object.hasOwn(items,"statisticsPending");
    assert.match(await recorder.observe(account,getSampleSubmission("accepted")),/could not save/i);
    assert.equal(state.statisticsPending,undefined);

    faults.set=undefined;
    memory.faults.write=()=>true;
    for(let index=0;index<128;index++){
        const submission={...getSampleSubmission("accepted"),submissionId:`fixture-${index}`};
        assert.equal(await recorder.observe(account,submission),undefined);
    }
    assert.match(await recorder.observe(account,getSampleSubmission("wrong-answer")),/buffer is full/i);
    const {waiting,warning}=await restart().snapshot(account,true);
    assert.equal(waiting,128);
    assert.match(warning,/submission was skipped/i);
});
