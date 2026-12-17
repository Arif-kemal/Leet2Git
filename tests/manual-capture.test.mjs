import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {inspectDescriptionPage} from "../src/capture/description-diagnostics.js";
import {captureSubmission} from "../src/capture/manual-capture.js";
import {readSubmissionPage} from "../src/capture/submission-page.js";
import {descriptionPage,descriptionUrl,resultUrl,tabNavigation} from "./fixtures/description-page.mjs";
import {acceptedCode,failedCode,submissionDetail,url} from "./fixtures/submission-detail.mjs";

const route=new URL(url);
const args=[route.pathname,"two-sum","123456"];

function readDetail(options,location=route){
    return runInNewContext(`(${readSubmissionPage})(...args)`,{document:submissionDetail(options),location,args});
}

const descriptionRoute=new URL(descriptionUrl);
const descriptionArgs=[descriptionRoute.pathname,"sqrtx"];

function inspectDescription(panels,navigation,location=descriptionRoute){
    return structuredClone(runInNewContext(`(${inspectDescriptionPage})(...args)`,{
        document:descriptionPage(panels),location,navigation,URL,args:descriptionArgs
    }));
}

test("captures the rendered accepted submission with exact code and displayed timestamp",()=>{
    const {submission,diagnostics}=structuredClone(readDetail());
    assert.deepEqual(submission,{
        problemId:1,problemTitle:"Two Sum",problemSlug:"two-sum",difficulty:"Easy",language:"Python3",
        code:acceptedCode,status:"Accepted",submissionId:"123456",submittedAt:"2026-12-17 13:42 UTC"
    });
    assert.equal(diagnostics.code,"Detected");
    assert.equal(diagnostics.submittedAt,"Detected");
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
        assert.match(message,/submission checks failed/);
        assert.equal(submission,undefined);
    }
    for(const options of [{status:"Judging"},{ambiguous:true}]){
        const {message,diagnostics,submission}=readDetail(options);
        assert.match(message,/completed submission/);
        assert.match(diagnostics.status,/^Invalid/);
        assert.match(diagnostics.code,/^Not checked/);
        assert.equal(submission,undefined);
    }
});

test("diagnoses a hidden or unmounted Description pane with the Accepted pane visible",()=>{
    for(const [options,titleIssue,difficultyIssue] of [
        [{hiddenDescription:true},"Missing (matching title is in a hidden tab)","Missing (matching difficulty is in a hidden tab)"],
        [{hiddenTitle:true,hiddenDifficulty:true},"Missing (matching title element is hidden)","Missing (matching difficulty element is hidden)"],
        [{noDescription:true},"Missing (no visible numbered title)","Missing (no visible difficulty label)"]
    ]){
        const {diagnostics,submission}=structuredClone(readDetail(options));
        assert.equal(submission,undefined);
        assert.deepEqual(diagnostics,{
            problemId:titleIssue,problemTitle:titleIssue,problemSlug:"Detected from URL",difficulty:difficultyIssue,
            language:"Detected",code:"Detected",status:"Detected",submissionId:"Detected from URL",submittedAt:"Detected"
        });
    }
});

test("distinguishes invalid fields from missing fields without returning raw page text",()=>{
    const {diagnostics,submission}=readDetail({titleText:"Unnumbered title",difficultyText:"Unexpected level",languageLabel:"Unknown language"});
    assert.equal(submission,undefined);
    for(const field of ["problemId","problemTitle","difficulty","language"]){
        assert.match(diagnostics[field],/^Invalid/);
    }
    assert.match(diagnostics.code,/^Not checked/);
    const diagnosticText=JSON.stringify(diagnostics);
    assert.doesNotMatch(diagnosticText,/Unnumbered title|Unexpected level|Unknown language/);
});

test("distinguishes missing, folded, empty, and unsupported submitted code",()=>{
    for(const [options,expected] of [
        [{noSource:true},"Missing (no visible block matches the submitted code header)"],
        [{folded:true},"Incomplete (submitted code is folded)"],
        [{blankCode:true},"Incomplete (submitted code block is empty)"],
        [{unsupportedLayout:true},"Invalid (unsupported submitted code layout)"]
    ]){
        const {diagnostics,submission}=readDetail(options);
        assert.equal(diagnostics.code,expected);
        assert.equal(submission,undefined);
    }
});

async function renderPreview(result){
    const script=await readFile(new URL("../src/capture/preview.js",import.meta.url),"utf8");
    const key="capture:5e2e962b-294e-40f8-becb-988ade03a19f";
    const rows=[];
    const nodes={"#message":{},"#diagnostics":{hidden:true},"#checks":{append:(...cells)=>rows.push(cells.map((cell)=>cell.textContent))},
        "#submission":{hidden:true},"#code":{}};
    const document={querySelector:(selector)=>nodes[selector],createElement:()=>({})};
    const chrome={storage:{session:{get:async()=>({[key]:result}),remove:async()=>{}}}};
    await runInNewContext(script,{document,location:{hash:`#${key}`},chrome});
    return {rows,nodes};
}

test("opens diagnostics in the existing preview when capture fails",async()=>{
    const result=readDetail({hiddenDescription:true,folded:true});
    const {rows,nodes}=await renderPreview(result);
    assert.equal(nodes["#message"].textContent,result.message);
    assert.deepEqual(nodes["#diagnostics"],{hidden:false,open:true});
    assert.equal(nodes["#submission"].hidden,true);
    assert.equal(nodes["#code"].textContent,undefined);
    assert.equal(rows.length,9);
    assert.deepEqual(Object.fromEntries(rows),{
        "Problem ID":result.diagnostics.problemId,"Problem title":result.diagnostics.problemTitle,Slug:"Detected from URL",
        Difficulty:result.diagnostics.difficulty,Language:"Detected","Submitted code":"Incomplete (submitted code is folded)",
        Status:"Detected","Submission ID":"Detected from URL","Submitted at":"Detected"
    });
});

test("counts hidden result panels, submitted code candidates, and same-problem history without exposing values",async()=>{
    const navigation=tabNavigation([descriptionUrl,resultUrl,`${resultUrl}?ref=private`,
        resultUrl.replace("sqrtx","another-problem"),resultUrl.replace("leetcode.com","example.com"),`${resultUrl}check/`,null]);
    const result=inspectDescription([{links:[resultUrl,`${resultUrl}#result`]}],navigation);
    assert.equal(result.submission,undefined);
    assert.deepEqual(result.descriptionDiagnostics,{
        resultPanels:1,hiddenPanels:1,codeBlocks:1,idAvailability:"Available from a single result panel",panelIds:1,
        matchingHistoryUrls:2,historyIds:1,panelIdHistoryUrls:2
    });
    assert.doesNotMatch(JSON.stringify(result),/2219352246|https:\/\/|private/);
    const {rows,nodes}=await renderPreview(result);
    assert.deepEqual(nodes["#diagnostics"],{open:true,hidden:false});
    assert.equal(nodes["#submission"].hidden,true);
    assert.equal(nodes["#code"].textContent,undefined);
    assert.deepEqual(Object.fromEntries(rows),{
        "Submission result panels":"1","Hidden result panels":"1","Code block candidates outside the editor":"1",
        "Submission ID availability":"Available from a single result panel","Distinct IDs in result panels":"1",
        "Matching URLs in this tab's history":"2","Distinct matching IDs in history":"1","History matches for the panel ID":"2"
    });
});

test("distinguishes ambiguous panel IDs, history-only IDs, and unavailable history",()=>{
    const otherResult=resultUrl.replace("2219352246","555");
    const multiple=inspectDescription([{links:[resultUrl]},{hidden:false,links:[otherResult],submittedCode:false}],tabNavigation([resultUrl,otherResult]));
    assert.deepEqual(multiple.descriptionDiagnostics,{
        resultPanels:2,hiddenPanels:1,codeBlocks:1,idAvailability:"Ambiguous",panelIds:2,
        matchingHistoryUrls:2,historyIds:2,panelIdHistoryUrls:null
    });
    const draftOnly=inspectDescription([{submittedCode:false}],tabNavigation([resultUrl,resultUrl])).descriptionDiagnostics;
    assert.equal(draftOnly.codeBlocks,0);
    assert.equal(draftOnly.panelIds,0);
    assert.equal(draftOnly.idAvailability,"History candidate only");
    assert.equal(draftOnly.historyIds,1);
    const attributes=inspectDescription([{id:"555",markedCode:true}],tabNavigation([resultUrl])).descriptionDiagnostics;
    assert.equal(attributes.idAvailability,"Available from a single result panel");
    assert.equal(attributes.codeBlocks,1);
    assert.equal(attributes.panelIdHistoryUrls,0);
    for(const navigation of [undefined,{entries(){throw new Error("Navigation is unavailable");}}]){
        const {descriptionDiagnostics}=inspectDescription([],navigation);
        assert.deepEqual(descriptionDiagnostics,{resultPanels:0,hiddenPanels:0,codeBlocks:0,idAvailability:"Unavailable",panelIds:0,
            matchingHistoryUrls:null,historyIds:null,panelIdHistoryUrls:null});
    }
});

test("stops the page read when the tab navigated between the command and injection",()=>{
    for(const redirected of [url.replace("123456","123457"),url.replace("leetcode.com","example.com")]){
        assert.match(readDetail({},new URL(redirected)).message,/page changed/);
    }
    assert.match(inspectDescription([],tabNavigation([]),new URL(resultUrl)).message,/page changed/);
});

test("registers the command with only temporary LeetCode access",async()=>{
    const manifest=JSON.parse(await readFile(new URL("../manifest.json",import.meta.url),"utf8"));
    assert.equal(manifest.commands["capture-submission"].suggested_key.default,"Alt+G");
    assert.ok(manifest.permissions.includes("activeTab"));
    assert.ok(manifest.permissions.includes("scripting"));
    assert.ok(!manifest.host_permissions.some((permission)=>permission.includes("leetcode")));
    assert.ok(!manifest.permissions.includes("history"));
    assert.equal(manifest.content_scripts,undefined);
});

function mockChrome(context,executeScript){
    const values={};
    const origin="chrome-extension://example/";
    const windows=[];
    globalThis.chrome={scripting:{executeScript},storage:{session:{
        async set(items){Object.assign(values,items);}
    }},runtime:{getURL:(path)=>origin+path,sendMessage:async()=>{}},windows:{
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

test("opens a diagnostic-only preview for the Description URL",async(context)=>{
    const {values,windows}=mockChrome(context,async({target,func,args})=>{
        assert.deepEqual(target,{tabId:42});
        assert.equal(func,inspectDescriptionPage);
        assert.deepEqual(args,descriptionArgs);
        return [{result:inspectDescription([],tabNavigation([]))}];
    });
    await captureSubmission("capture-submission",{id:42,url:`${descriptionUrl}?envType=daily-question#tab`});
    const [result]=Object.values(values);
    assert.equal(result.submission,undefined);
    assert.equal(result.descriptionDiagnostics.matchingHistoryUrls,0);
    assert.equal(windows.length,1);
});

test("shows a simple error without injecting on contests and unsupported URLs",async(context)=>{
    const {values,windows}=mockChrome(context,()=>assert.fail("Unexpected page injection"));
    await captureSubmission("other-command",{id:42,url});
    assert.deepEqual(windows,[]);
    for(const unsupported of [undefined,"chrome://extensions/","https://leetcode.com/contest/weekly-contest-1/problems/two-sum/",
        "https://leetcode.com/submissions/detail/123456/","https://leetcode.com/problems/two-sum/submissions/",
        `${url}check/`,url.replace("https:","http:"),url.replace("leetcode.com","leetcode.com.example.org"),
        descriptionUrl.replace("/description/","/"),`${descriptionUrl}other/`]){
        await captureSubmission("capture-submission",{id:42,url:unsupported});
    }
    assert.equal(windows.length,10);
    for(const {message} of Object.values(values)){
        assert.match(message,/Open one of your LeetCode practice submission results/);
    }
});

test("reports a blocked injection without showing Chrome's internal error",async(context)=>{
    const {values}=mockChrome(context,async()=>{throw new Error("Internal injection error");});
    await captureSubmission("capture-submission",{id:42,url});
    assert.deepEqual(Object.values(values),[{message:"Leet2Git could not read this submission. Try again."}]);
});
