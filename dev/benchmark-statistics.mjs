import {getSampleSubmission} from "./submission-samples.js";
import {readStatistics,recordStatistics,statisticsObservation} from "../src/storage/statistics.js";

function observations(count,accountId){
    const sample=getSampleSubmission("wrong-answer");
    return Array.from({length:count},(_,index)=>{
        const problemId=Math.floor(index/4)+1;
        const problemSlug=`sample-problem-${problemId}`;
        return statisticsObservation(accountId,{...sample,problemId,problemSlug,
            problemUrl:`https://leetcode.com/problems/${problemSlug}/`,problemTitle:`Sample problem ${problemId}`,
            difficulty:["Easy","Medium","Hard"][problemId%3],language:["Python","JavaScript","Java","C++"][index%4],
            submissionId:`benchmark-${index}`,status:index%4===3?"Accepted":"Wrong Answer",
            submittedAt:new Date(Date.UTC(2025,0,1,0,index*60)).toISOString()});
    });
}

export async function benchmarkStatistics(transact){
    const accountId=Date.now()*10;
    await recordStatistics(observations(1,accountId)[0],transact);
    const rows=[];
    for(const count of [100,1000,10000]){
        const events=observations(count,accountId+rows.length+1);
        const durations=[];
        const started=performance.now();
        for(const event of events){
            const before=performance.now();
            if(await recordStatistics(event,transact)!=="recorded"){
                throw new Error("Use a fresh browser profile for the statistics benchmark.");
            }
            durations.push(performance.now()-before);
        }
        const total=performance.now()-started;
        const beforeRead=performance.now();
        const {summary}=await readStatistics(events[0].scope,transact);
        const view=performance.now()-beforeRead;
        if(summary.submissions!==count || summary.solvedProblems!==count/4 || summary.solvedAfterFailure!==count/4){
            throw new Error("The benchmark counters did not match the generated submissions.");
        }
        durations.sort((a,b)=>a-b);
        const round=(number)=>Number(number.toFixed(3));
        rows.push({submissions:count,totalMs:round(total),meanMs:round(total/count),medianMs:round(durations[Math.floor(count/2)]),
            p95Ms:round(durations[Math.ceil(count*0.95)-1]),summaryMs:round(view)});
    }
    return rows;
}

if(import.meta.main){
    const {createMemoryStatistics}=await import("./statistics-memory.mjs");
    const {transact,operations}=createMemoryStatistics();
    console.log("Mocked in-memory transactions in Node.js");
    console.table(await benchmarkStatistics(transact));
    console.log(operations);
}
