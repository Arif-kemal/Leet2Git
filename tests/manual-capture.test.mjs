import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {captureSubmission} from "../src/capture/manual-capture.js";
import {readSubmissionPage} from "../src/capture/submission-page.js";
import {acceptedCode,failedCode,submissionDetail,url} from "./fixtures/submission-detail.mjs";

const route=new URL(url);
const args=[route.pathname,"two-sum","123456"];

function readDetail(options,location=route){
    return runInNewContext(`(${readSubmissionPage})(...args)`,{document:submissionDetail(options),location,args});
}

test("captures the rendered accepted submission with exact code and displayed timestamp",()=>{
    assert.deepEqual(structuredClone(readDetail()).submission,{
        problemId:1,problemTitle:"Two Sum",problemSlug:"two-sum",difficulty:"Easy",language:"Python3",
        code:acceptedCode,status:"Accepted",submissionId:"123456",submittedAt:"2026-12-17 13:42 UTC"
    });
});

test("captures completed failures with or without a displayed timestamp",()=>{
    for(const status of ["Wrong Answer","Runtime Error","Compile Error","Time Limit Exceeded","Memory Limit Exceeded"]){
        const {submission}=readDetail({status});
        assert.equal(submission.status,status);
        assert.equal(submission.language,"JavaScript");
        assert.equal(submission.code,failedCode);
        assert.equal(submission.submittedAt,undefined);
    }
    assert.equal(readDetail({status:"Wrong Answer",shownDate:true}).submission.submittedAt,"Dec 17, 2026 16:42");
});

test("rejects incomplete results even when test cases, sample code, and a draft are present",()=>{
    for(const options of [{hiddenTitle:true},{hiddenDifficulty:true},{folded:true},{noSource:true},{blankCode:true},{noLanguage:true}]){
        const {message,submission}=readDetail(options);
        assert.match(message,/details are missing/);
        assert.equal(submission,undefined);
    }
    for(const options of [{status:"Judging"},{ambiguous:true}]){
        assert.match(readDetail(options).message,/completed submission/);
    }
});

test("stops the page read when the tab navigated between the command and injection",()=>{
    for(const redirected of [url.replace("123456","123457"),url.replace("leetcode.com","example.com")]){
        assert.match(readDetail({},new URL(redirected)).message,/page changed/);
    }
});

test("registers the command with only temporary LeetCode access",async()=>{
    const manifest=JSON.parse(await readFile(new URL("../manifest.json",import.meta.url),"utf8"));
    assert.equal(manifest.commands["capture-submission"].suggested_key.default,"Alt+G");
    assert.ok(manifest.permissions.includes("activeTab"));
    assert.ok(manifest.permissions.includes("scripting"));
    assert.ok(!manifest.host_permissions.some((permission)=>permission.includes("leetcode")));
    assert.equal(manifest.content_scripts,undefined);
});

function mockChrome(context,executeScript){
    const values={};
    const origin="chrome-extension://example/";
    const windows=[];
    globalThis.chrome={scripting:{executeScript},storage:{session:{
        async set(items){Object.assign(values,items);}
    }},runtime:{getURL:(path)=>origin+path},windows:{
        async create(window){windows.push(window);}
    }};
    context.after(()=>delete globalThis.chrome);
    return {values,windows};
}

test("injects once into the invoking tab and puts the result in a local preview",async(context)=>{
    const {values,windows}=mockChrome(context,async({target,func,args:scriptArgs})=>{
        assert.deepEqual(target,{tabId:42});
        assert.equal(func,readSubmissionPage);
        assert.deepEqual(scriptArgs,args);
        return [{result:readDetail()}];
    });
    await captureSubmission("capture-submission",{id:42,url:`${url}?envType=daily-question#history`});
    const [key]=Object.keys(values);
    assert.equal(values[key].submission.code,acceptedCode);
    assert.equal(windows.length,1);
    assert.equal(windows[0].type,"popup");
    assert.equal(windows[0].url,`chrome-extension://example/src/capture/preview.html#${key}`);
});

test("shows a simple error without injecting on contests and unsupported URLs",async(context)=>{
    const {values,windows}=mockChrome(context,()=>assert.fail("Unexpected page injection"));
    await captureSubmission("other-command",{id:42,url});
    assert.deepEqual(windows,[]);
    for(const unsupported of [undefined,"chrome://extensions/","https://leetcode.com/contest/weekly-contest-1/problems/two-sum/",
        "https://leetcode.com/submissions/detail/123456/","https://leetcode.com/problems/two-sum/submissions/",
        `${url}check/`,url.replace("https:","http:"),url.replace("leetcode.com","leetcode.com.example.org")]){
        await captureSubmission("capture-submission",{id:42,url:unsupported});
    }
    assert.equal(windows.length,8);
    for(const {message} of Object.values(values)){
        assert.match(message,/Open one of your LeetCode practice submission results/);
    }
});

test("reports a blocked injection without showing Chrome's internal error",async(context)=>{
    const {values}=mockChrome(context,async()=>{throw new Error("Internal injection error");});
    await captureSubmission("capture-submission",{id:42,url});
    assert.deepEqual(Object.values(values),[{message:"Leet2Git could not read this submission. Try again."}]);
});
