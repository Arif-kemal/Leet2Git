import assert from "node:assert/strict";
import {test} from "node:test";
import {
    languageExtensions,normalizeOutcome,normalizeProblem,normalizeSubmission,selectSubmission,submissionOutcome,validateLanguageRecord
} from "../src/github/submission.js";

const problem={
    problemId:12,problemTitle:"Practice Problem",problemSlug:"practice-problem",difficulty:"Easy",
    problemUrl:"https://leetcode.com/problems/practice-problem/"
};
const source={
    ...problem,language:"Python",status:"Accepted",code:"print('sample')\n",submissionId:"sample-b",
    submittedAt:"2026-10-11T14:00:00.000Z",isSample:true
};
const initialHash="1".repeat(64);

function outcome(submissionId,hour,status="Accepted",codeHash=initialHash){
    return submissionOutcome(normalizeSubmission({
        ...source,submissionId,submittedAt:`2026-10-11T${hour}:00:00Z`,status
    }),codeHash);
}

test("normalizes identifiers, UTC dates, status, and the supported languages",()=>{
    assert.deepEqual(languageExtensions,{Python:"py",C:"c","C++":"cpp",Java:"java",JavaScript:"js"});
    for(const [language,expected] of [[" Python3 ","Python"],["c","C"],["CPP","C++"],["JAVA","Java"],["js","JavaScript"]]){
        const normalized=normalizeSubmission({...source,language,status:" wrong answer ",submittedAt:"2026-10-11T14:00:00.5Z"});
        assert.equal(normalized.language,expected);
        assert.equal(normalized.status,"Wrong Answer");
        assert.equal(normalized.submittedAt,"2026-10-11T14:00:00.500Z");
        assert.equal(normalized.code,source.code);
    }
    assert.deepEqual(normalizeProblem({...problem,problemTitle:" Practice Problem ",problemUrl:problem.problemUrl.slice(0,-1)}),problem);
});

test("rejects incomplete outcomes, unsupported languages, unsafe IDs, and invalid dates",()=>{
    for(const invalid of [
        {language:"C#"},{language:"constructor"},{status:"Pending"},{status:"Judging"},{status:""},
        {submissionId:1},{submissionId:""},{submissionId:"../id"},{submissionId:"x\n"},{isSample:undefined},
        {submittedAt:"2026-02-29T12:00:00Z"},{submittedAt:"2026-10-11T24:00:00Z"},{submittedAt:"2026-10-11T12:00:00"},
        {submittedAt:"2026-10-11T12:00:00Z\n"},{code:""},{code:"\ud800"},{code:"x\0"},
        {problemSlug:"../path"},{problemTitle:"Line 1\nLine 2"},{problemId:-1},{difficulty:"unknown"}
    ]){
        assert.throws(()=>normalizeSubmission({...source,...invalid}),TypeError);
    }
    for(const status of ["Accepted","Wrong Answer","Runtime Error","Time Limit Exceeded","Memory Limit Exceeded","Compile Error"]){
        assert.equal(normalizeSubmission({...source,status}).status,status);
    }
    assert.throws(()=>normalizeOutcome({...source,codeHash:"a".repeat(40)}),/SHA-256/);
});

test("includes only canonical personal submission links that match the problem and ID",()=>{
    const personal={...source,isSample:false,submissionId:"123456"};
    const url=`${problem.problemUrl}submissions/${personal.submissionId}/`;
    const normalized=normalizeSubmission({...personal,submissionUrl:url.slice(0,-1)});
    assert.equal(normalized.submissionUrl,url);
    assert.equal(submissionOutcome(normalized,initialHash).submissionUrl,url);
    for(const submissionUrl of [
        `${url}?token=abc`,`${url}#history`,url.replace("https://","http://"),url.replace("leetcode.com","example.com"),
        url.replace("practice-problem","unrelated"),url.replace("123456","654321"),"https://leetcode.com/submissions/detail/123456/"
    ]){
        assert.throws(()=>normalizeSubmission({...personal,submissionUrl}),/personal submission URL/);
    }
    assert.throws(()=>normalizeSubmission({...personal,isSample:true,submissionUrl:url}),/personal submission URL/);
});

test("retains the first solution and records a failure as the latest unsuccessful outcome",()=>{
    for(const status of ["Accepted","Wrong Answer"]){
        const first=outcome("sample-first","09",status);
        const result=selectSubmission(undefined,first);
        assert.equal(result.changed,true);
        assert.equal(result.replaceSolution,true);
        assert.equal(result.record.retained,first);
        assert.equal(result.record.latest,first);
        assert.equal(result.record.latestUnsuccessful,status==="Accepted"?undefined:first);
        validateLanguageRecord(result.record);
    }
});

test("progresses from failures to accepted solutions while recording separate outcomes",()=>{
    const wrong=outcome("sample-wrong","10","Wrong Answer");
    const runtime=outcome("sample-runtime","13","Runtime Error","2".repeat(64));
    const firstAccepted=outcome("sample-accepted","12","Accepted","3".repeat(64));
    const timeout=outcome("sample-timeout","15","Time Limit Exceeded","4".repeat(64));
    const newerAccepted=outcome("sample-newer","16","Accepted","5".repeat(64));
    const initial=selectSubmission(undefined,wrong).record;
    const newerFailure=selectSubmission(initial,runtime);
    assert.deepEqual(newerFailure,{record:{retained:runtime,latest:runtime,latestUnsuccessful:runtime},changed:true,replaceSolution:true});
    assert.deepEqual(selectSubmission(newerFailure.record,wrong),{record:newerFailure.record,changed:false,replaceSolution:false});
    const promoted=selectSubmission(newerFailure.record,firstAccepted);
    assert.deepEqual(promoted,{record:{retained:firstAccepted,latest:runtime,latestUnsuccessful:runtime},changed:true,replaceSolution:true});
    const latestFailure=selectSubmission(promoted.record,timeout);
    assert.deepEqual(latestFailure,{record:{retained:firstAccepted,latest:timeout,latestUnsuccessful:timeout},changed:true,replaceSolution:false});
    const replaced=selectSubmission(latestFailure.record,newerAccepted);
    assert.deepEqual(replaced,{
        record:{retained:newerAccepted,latest:newerAccepted,latestUnsuccessful:timeout},changed:true,replaceSolution:true
    });
    for(const {record} of [newerFailure,promoted,latestFailure,replaced]){
        validateLanguageRecord(record);
    }
    assert.deepEqual(selectSubmission(replaced.record,firstAccepted),{record:replaced.record,changed:false,replaceSolution:false});
    assert.deepEqual(selectSubmission(replaced.record,wrong),{record:replaced.record,changed:false,replaceSolution:false});
});

test("can learn a delayed unsuccessful result without replacing a newer accepted solution",()=>{
    const accepted=outcome("sample-accepted","15");
    const failed=outcome("sample-failed","13","Compile Error");
    const initial=selectSubmission(undefined,accepted).record;
    assert.deepEqual(selectSubmission(initial,failed),{
        record:{retained:accepted,latest:accepted,latestUnsuccessful:failed},changed:true,replaceSolution:false
    });
});

test("uses the lexical ID tie-breaker independently of arrival order",()=>{
    const first=outcome("sample-2","12","Accepted","2".repeat(64));
    const second=outcome("sample-10","12","Accepted","3".repeat(64));
    const firstThenSecond=selectSubmission(selectSubmission(undefined,first).record,second);
    const secondThenFirst=selectSubmission(selectSubmission(undefined,second).record,first);
    assert.deepEqual(firstThenSecond.record,secondThenFirst.record);
    assert.equal(firstThenSecond.record.retained,first);
    assert.equal(firstThenSecond.changed,false);
    assert.equal(secondThenFirst.changed,true);
});

test("ignores matching tracked duplicates and rejects conflicting data for any tracked ID",()=>{
    const retained=outcome("sample-accepted","10");
    const latest=outcome("sample-failed","11","Wrong Answer");
    const record={retained,latest,latestUnsuccessful:latest};
    for(const tracked of [retained,latest]){
        assert.deepEqual(selectSubmission(record,{...tracked}),{record,changed:false,replaceSolution:false});
        for(const conflicting of [{codeHash:"a".repeat(64)},{submittedAt:"2026-10-11T11:10:00.000Z"},{isSample:false}]){
            assert.throws(()=>selectSubmission(record,{...tracked,...conflicting}),/already tracked/);
        }
    }
    const newestAccepted=outcome("sample-newest","12");
    const following=selectSubmission(record,newestAccepted).record;
    assert.throws(()=>selectSubmission(following,{...latest,status:"Runtime Error"}),/already tracked/);
});

test("updates metadata for a genuinely new submission with byte-identical code",()=>{
    const first=outcome("sample-first","10");
    const next=outcome("sample-next","11");
    const {record}=selectSubmission(undefined,first);
    assert.deepEqual(selectSubmission(record,next),{record:{retained:next,latest:next},changed:true,replaceSolution:false});
});

test("rejects malformed or inconsistent retained, latest, and unsuccessful metadata",()=>{
    const accepted=outcome("sample-accepted","12");
    const failed=outcome("sample-failed","13","Wrong Answer");
    const older=outcome("sample-older","11","Accepted");
    for(const record of [
        {},{retained:accepted,latest:failed},{retained:failed,latest:accepted,latestUnsuccessful:failed},
        {retained:accepted,latest:older},{retained:older,latest:accepted},
        {retained:accepted,latest:accepted,latestUnsuccessful:older},
        {retained:accepted,latest:{...accepted,codeHash:"f".repeat(64)}},
        {retained:accepted,latest:{...accepted,submittedAt:"2026-10-11T12:00:00Z"}},
        {retained:accepted,latest:{...accepted,source:source.code}},
        {retained:accepted,latest:accepted,latestUnsuccessful:null}
    ]){
        assert.throws(()=>validateLanguageRecord(record),TypeError);
    }
});
