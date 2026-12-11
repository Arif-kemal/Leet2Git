import {languageExtensions,normalizeSubmission} from "../github/submission.js";

export const statisticsLimits=Object.freeze({perScope:20000,total:100000});
const results=["Accepted","Wrong Answer","Runtime Error","Time Limit Exceeded","Memory Limit Exceeded","Compile Error"];
const difficulties=["Easy","Medium","Hard"];
let connection;

function database(){
    connection??=new Promise((resolve,reject)=>{
        const request=indexedDB.open("leet2git-statistics",1);
        request.onupgradeneeded=()=>request.result.createObjectStore("records");
        request.onerror=()=>reject(request.error);
        let blocked=false;
        request.onblocked=()=>{
            blocked=true;
            reject(new Error("Local statistics storage is blocked."));
        };
        request.onsuccess=()=>{
            const db=request.result;
            if(blocked){
                db.close();
                return;
            }
            db.onclose=()=>{connection=undefined;};
            db.onversionchange=()=>{
                db.close();
                connection=undefined;
            };
            resolve(db);
        };
    }).catch((error)=>{
        connection=undefined;
        throw error;
    });
    return connection;
}

function requestResult(request){
    return new Promise((resolve,reject)=>{
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
    });
}

function recentActivity(store,prefix,limit){
    return new Promise((resolve,reject)=>{
        //use the ordered primary keys to read only the most recent active buckets
        const range=IDBKeyRange.bound(prefix,[...prefix,[]],false,true);
        const request=store.openCursor(range,"prev");
        const rows=[];
        request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{
            const cursor=request.result;
            if(cursor){
                rows.push({date:cursor.key.at(-1),...cursor.value});
                if(rows.length<limit){
                    cursor.continue();
                    return;
                }
            }
            resolve(rows);
        };
    });
}

async function statisticsTransaction(mode,work){
    const db=await database();
    const transaction=db.transaction("records",mode,mode==="readwrite"?{durability:"strict"}:undefined);
    const store=transaction.objectStore("records");
    const completed=new Promise((resolve,reject)=>{
        transaction.oncomplete=resolve;
        transaction.onabort=()=>reject(transaction.error??new Error("Local statistics transaction aborted."));
    });
    completed.catch(()=>{});
    try{
        const result=await work({get:(key)=>requestResult(store.get(key)),put:(key,value)=>requestResult(store.put(value,key)),
            recent:(prefix,limit)=>recentActivity(store,prefix,limit)});
        await completed;
        return result;
    }catch(error){
        try{
            transaction.abort();
        }catch{
            //an IndexedDB request can abort its transaction before this handler runs
        }
        await completed.catch(()=>{});
        throw error;
    }
}

export function statisticsScope(accountId,isSample){
    if(!Number.isSafeInteger(accountId) || accountId<=0 || typeof isSample!=="boolean"){
        throw new TypeError("Local statistics require a valid account and data source.");
    }
    return `${accountId}/${isSample?"sample":"submission"}`;
}

export function statisticsObservation(accountId,input){
    const {isSample,submissionId,problemId,difficulty,language,status,submittedAt}=normalizeSubmission(input);
    return {scope:statisticsScope(accountId,isSample),submission:{submissionId,problemId,difficulty,language,status,submittedAt}};
}

export function sameStatisticsSubmission(first,second){
    return first.submissionId===second.submissionId && first.problemId===second.problemId && first.difficulty===second.difficulty &&
        first.language===second.language && first.status===second.status && first.submittedAt===second.submittedAt;
}

function emptyActivity(){
    return {submissions:0,accepted:0};
}

function emptySummary(){
    return {...emptyActivity(),attemptedProblems:0,solvedProblems:0,solvedAfterFailure:0,
        results:Object.fromEntries(results.map((result)=>[result,0])),
        languages:Object.fromEntries(Object.keys(languageExtensions).map((language)=>[language,0])),
        difficulties:Object.fromEntries(difficulties.map((difficulty)=>[difficulty,{attemptedProblems:0,solvedProblems:0,submissions:0}]))};
}

function addActivity(activity,accepted){
    return {submissions:activity.submissions+1,accepted:activity.accepted+Number(accepted)};
}

function activityKeys(scope,submittedAt){
    const monday=new Date(submittedAt);
    monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
    return [[scope,"day",submittedAt.slice(0,10)],[scope,"week",monday.toISOString().split("T")[0]]];
}

function solvedAfterFailure({firstAccepted,firstFailure}={}){
    return !!firstAccepted && !!firstFailure && firstFailure<firstAccepted;
}

function addSubmission(summary,submission,previous,accepted){
    const {difficulty,language,status,submittedAt}=submission;
    const field=accepted?"firstAccepted":"firstFailure";
    const problem={difficulty,...previous};
    if(!problem[field] || submittedAt<problem[field]){
        problem[field]=submittedAt;
    }
    const attempted=Number(!previous);
    const solved=Number(accepted && !previous?.firstAccepted);
    Object.assign(summary,addActivity(summary,accepted));
    summary.attemptedProblems+=attempted;
    summary.solvedProblems+=solved;
    //a late submission can reveal that a problem was first solved earlier than we thought
    summary.solvedAfterFailure+=Number(solvedAfterFailure(problem))-Number(solvedAfterFailure(previous));
    summary.results[status]++;
    summary.languages[language]++;
    const group=summary.difficulties[difficulty];
    group.attemptedProblems+=attempted;
    group.solvedProblems+=solved;
    group.submissions++;
    return problem;
}

export function recordStatistics({scope,submission},transact=statisticsTransaction,limits=statisticsLimits){
    const {submissionId,problemId,difficulty,submittedAt,status}=submission;
    const accepted=status==="Accepted";
    const submittedKey=[scope,"submission",submissionId];
    const summaryKey=[scope,"summary"];
    const problemKey=[scope,"problem",problemId];
    const totalKey=["total"];
    const [dayKey,weekKey]=activityKeys(scope,submittedAt);
    return transact("readwrite",async({get,put})=>{
        const existing=await get(submittedKey);
        if(existing){
            return sameStatisticsSubmission(existing,submission)?"duplicate":"conflict";
        }
        const [summary=emptySummary(),total=0,previous,day=emptyActivity(),week=emptyActivity()]=await Promise.all([
            get(summaryKey),get(totalKey),get(problemKey),get(dayKey),get(weekKey)
        ]);
        if(summary.submissions>=limits.perScope || total>=limits.total){
            return "limit";
        }
        if(previous && previous.difficulty!==difficulty){
            return "conflict";
        }
        const problem=addSubmission(summary,submission,previous,accepted);
        await Promise.all([put(submittedKey,submission),put(summaryKey,summary),put(totalKey,total+1),put(problemKey,problem),
            put(dayKey,addActivity(day,accepted)),put(weekKey,addActivity(week,accepted))]);
        return "recorded";
    });
}

export function readStatistics(scope,transact=statisticsTransaction){
    return transact("readonly",async({get,recent})=>{
        const [summary=emptySummary(),daily,weekly]=await Promise.all([
            get([scope,"summary"]),recent([scope,"day"],7),recent([scope,"week"],4)
        ]);
        return {summary,daily,weekly};
    });
}
