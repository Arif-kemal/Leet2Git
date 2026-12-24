import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {inspectDescriptionPage} from "../src/capture/description-diagnostics.js";
import {captureSubmission} from "../src/capture/manual-capture.js";
import {readSubmissionPage} from "../src/capture/submission-page.js";
import {mountCaptureIndicator} from "../src/capture/status-indicator.js";
import {descriptionPage,descriptionUrl,resultUrl,tabNavigation} from "./fixtures/description-page.mjs";
import {acceptedCode,failedCode,submissionDetail,url} from "./fixtures/submission-detail.mjs";

const route=new URL(url);
const args=[route.pathname,"two-sum","123456"];

function readDetail(options,location=route,args=[location.pathname,"two-sum",location.pathname.match(/\d+(?=\/?$)/)?.[0]]){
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
    const {attempt,problem,diagnostics}=structuredClone(readDetail());
    assert.deepEqual({...problem,...attempt},{
        problemId:1,problemTitle:"Two Sum",problemSlug:"two-sum",difficulty:"Easy",language:"Python3",
        code:acceptedCode,status:"Accepted",submissionId:"123456",submittedAt:"2026-12-17 13:42 UTC"
    });
    assert.equal(diagnostics.code,"Detected");
    assert.equal(diagnostics.submittedAt,"Detected");
});

test("reads completed failures and requires a displayed timestamp",()=>{
    for(const status of ["Wrong Answer","Runtime Error","Compile Error","Time Limit Exceeded","Memory Limit Exceeded"]){
        const {attempt}=readDetail({status});
        assert.equal(attempt.status,status);
        assert.equal(attempt.language,"JavaScript");
        assert.equal(attempt.code,failedCode);
    }
    assert.equal(readDetail({status:"Wrong Answer",shownDate:true}).attempt.submittedAt,"Dec 17, 2026 16:42");
    const missing=readDetail({missingTime:true});
    assert.equal(missing.attempt,undefined);
    assert.match(missing.diagnostics.submittedAt,/^Missing/);
});

test("rejects incomplete results even when test cases, sample code, and a draft are present",()=>{
    for(const options of [{hiddenTitle:true},{hiddenDifficulty:true},{folded:true},{noSource:true},{blankCode:true},{noLanguage:true}]){
        const {attempt,problem}=readDetail(options);
        assert.ok(!attempt || !problem);
    }
    for(const options of [{status:"Judging"},{ambiguous:true}]){
        const {message,diagnostics,attempt}=readDetail(options);
        assert.match(message,/completed submission/);
        assert.match(diagnostics.status,/^Invalid/);
        assert.match(diagnostics.code,/^Not checked/);
        assert.equal(attempt,undefined);
    }
});

test("diagnoses a hidden or unmounted Description pane with the Accepted pane visible",()=>{
    for(const [options,titleIssue,difficultyIssue] of [
        [{hiddenDescription:true},"Missing (matching title is in a hidden tab)","Missing (matching difficulty is in a hidden tab)"],
        [{hiddenTitle:true,hiddenDifficulty:true},"Missing (matching title element is hidden)","Missing (matching difficulty element is hidden)"],
        [{noDescription:true},"Missing (no visible numbered title)","Missing (no visible difficulty label)"]
    ]){
        const {diagnostics,attempt,problem}=structuredClone(readDetail(options));
        assert.equal(problem,undefined);
        assert.equal(attempt.code,acceptedCode);
        assert.deepEqual(diagnostics,{
            account:"Detected",author:"Detected",ownership:"Matched",problemId:titleIssue,problemTitle:titleIssue,problemSlug:"Detected from URL",difficulty:difficultyIssue,
            language:"Detected",code:"Detected",status:"Detected",submissionId:"Detected from URL",submittedAt:"Detected"
        });
    }
});

test("distinguishes invalid fields from missing fields without returning raw page text",()=>{
    const {diagnostics,attempt,problem}=readDetail({titleText:"Unnumbered title",difficultyText:"Unexpected level",languageLabel:"Unknown language"});
    assert.equal(attempt,undefined);
    assert.equal(problem,undefined);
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
        const {diagnostics,attempt}=readDetail(options);
        assert.equal(diagnostics.code,expected);
        assert.equal(attempt,undefined);
    }
});

async function renderPreview(result,sendMessage){
    const script=await readFile(new URL("../src/capture/preview.js",import.meta.url),"utf8");
    const key="capture:5e2e962b-294e-40f8-becb-988ade03a19f";
    const rows=[];
    let confirm;
    const nodes={"#message":{},"#capture-count":{hidden:true},"#diagnostics":{hidden:true},
        "#checks":{append:(...cells)=>rows.push(cells.map((cell)=>cell.textContent))},
        "#submission":{hidden:true},"#details":{append(){}},"#code":{},"#sync-status":{hidden:true},
        "#sync-destination":{},"#sync-confirmation":{hidden:true},"#sync-confirm":{addEventListener:(event,listener)=>{confirm=listener;}}};
    const document={querySelector:(selector)=>nodes[selector],createElement:()=>({})};
    const chrome={storage:{session:{get:async()=>({[key]:result}),remove:async()=>{}}},runtime:{sendMessage}};
    await runInNewContext(script,{document,location:{hash:`#${key}`},chrome,window:{addEventListener(){}}});
    return {rows,nodes,confirm,key};
}

test("shows the destination and waits for the confirmation button before requesting synchronization",async()=>{
    const messages=[];
    const {nodes,confirm,key}=await renderPreview({sync:{destination:{repository:{owner:"owner",name:"solutions",visibility:"public"}},
        source:{submissionIds:["123456"]}}},async(message)=>{
        messages.push(structuredClone(message));
        return {status:"queued",message:"Submission queued."};
    });
    assert.equal(nodes["#sync-destination"].textContent,"Sync #123456 to the default branch of owner/solutions (public)?");
    assert.equal(nodes["#sync-confirmation"].hidden,false);
    assert.deepEqual(messages,[]);
    await confirm();
    assert.deepEqual(messages,[{type:"github.confirmCaptureSync",key}]);
    assert.equal(nodes["#sync-confirmation"].hidden,true);
    assert.equal(nodes["#sync-status"].textContent,"Submission queued.");
});

test("opens diagnostics in the existing preview when capture fails",async()=>{
    const result=readDetail({hiddenDescription:true,folded:true});
    const {rows,nodes}=await renderPreview(result);
    assert.equal(nodes["#message"].textContent,result.message);
    assert.deepEqual(nodes["#diagnostics"],{hidden:false,open:true});
    assert.equal(nodes["#submission"].hidden,true);
    assert.equal(nodes["#code"].textContent,undefined);
    assert.equal(rows.length,12);
    assert.deepEqual(Object.fromEntries(rows),{
        "LeetCode account":"Detected","Result author":"Detected",Ownership:"Matched",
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
        assert.match(readDetail({},new URL(redirected),args).message,/page changed/);
    }
    assert.match(inspectDescription([],tabNavigation([]),new URL(resultUrl)).message,/page changed/);
    const mismatched=readDetail({panelId:"123457"});
    assert.equal(mismatched.attempt,undefined);
    assert.match(mismatched.diagnostics.submissionId,/different ID/);
});

test("registers the command with only temporary LeetCode access",async()=>{
    const manifest=JSON.parse(await readFile(new URL("../manifest.json",import.meta.url),"utf8"));
    assert.equal(manifest.commands["capture-submission"].suggested_key.default,"Alt+G");
    assert.deepEqual(manifest.permissions.toSorted(),["activeTab","alarms","identity","scripting","storage"]);
    assert.equal(manifest.optional_permissions,undefined);
    assert.equal(manifest.optional_host_permissions,undefined);
    assert.ok(!manifest.host_permissions.some((permission)=>permission.includes("leetcode")));
    assert.ok(!manifest.permissions.includes("history"));
    assert.equal(manifest.content_scripts,undefined);
});

function mockChrome(context,executeScript){
    const values={};
    const origin="chrome-extension://example/";
    const windows=[],badges=[],styles=[];
    globalThis.chrome={tabs:{get:async(id)=>({id})},scripting:{
        async executeScript(request){
            if(request.func===mountCaptureIndicator){
                badges.push(request);
                return [{result:true}];
            }
            return executeScript(request);
        },
        async insertCSS(request){styles.push(request);}
    },storage:{session:{
        async get(key){return {[key]:structuredClone(values[key])};},
        async set(items){Object.assign(values,structuredClone(items));},
        async remove(key){delete values[key];}
    }},runtime:{getURL:(path)=>origin+path,sendMessage:async()=>{}},windows:{
        async create(window){windows.push(window);}
    }};
    context.after(()=>delete globalThis.chrome);
    return {values,windows,badges,styles,preview:()=>values[windows.at(-1).url.split("#")[1]]};
}

test("stores a completed result on demand and shows its count without exposing the code to the badge",async(context)=>{
    const {preview,windows,badges,styles}=mockChrome(context,async({target,func,args:scriptArgs})=>{
        assert.deepEqual(target,{tabId:42});
        assert.equal(func,readSubmissionPage);
        assert.deepEqual(scriptArgs,args);
        return [{result:readDetail(),documentId:"result-document"}];
    });
    await captureSubmission("capture-submission",{id:42,url:`${url}?envType=daily-question#history`});
    assert.equal(preview().submission.code,acceptedCode);
    assert.equal(windows.length,1);
    assert.equal(windows[0].type,"popup");
    assert.match(windows[0].url,/^chrome-extension:\/\/example\/src\/capture\/preview\.html#capture:/);
    assert.deepEqual(badges[0].target,{tabId:42,documentIds:["result-document"]});
    assert.deepEqual(styles[0].target,badges[0].target);
    assert.equal(badges[0].args[1].state.count,1);
    assert.doesNotMatch(JSON.stringify(badges[0].args),/class Solution/);
    assert.deepEqual((await renderPreview(preview())).nodes["#capture-count"],{hidden:false,textContent:"1 captured attempt"});
});

test("opens diagnostics and reads only problem details on the Description URL",async(context)=>{
    const {preview,windows}=mockChrome(context,async({target,func,args})=>{
        assert.deepEqual(target,{tabId:42});
        assert.deepEqual(args,descriptionArgs);
        if(func===inspectDescriptionPage){
            return [{result:inspectDescription([],tabNavigation([]))}];
        }
        assert.equal(func,readSubmissionPage);
        return [{result:readDetail({hiddenResult:true,noDescription:true},descriptionRoute,args)}];
    });
    await captureSubmission("capture-submission",{id:42,url:`${descriptionUrl}?envType=daily-question#tab`});
    const result=preview();
    assert.equal(result.submission,undefined);
    assert.equal(result.descriptionDiagnostics.matchingHistoryUrls,0);
    assert.deepEqual((await renderPreview(result)).nodes["#capture-count"],{hidden:false,textContent:"0 captured attempts"});
    assert.equal(windows.length,1);
});

test("completes staged attempts on Description and deduplicates across view changes",async(context)=>{
    let options={hiddenDescription:true};
    const {preview,values,badges}=mockChrome(context,async({func,args})=>{
        const [path,slug,id]=args;
        assert.equal(slug,"two-sum");
        if(func===inspectDescriptionPage){
            return [{result:inspectDescription([{submittedCode:false}],tabNavigation([resultUrl]))}];
        }
        const location=new URL(path,route.origin);
        return [{result:readDetail(id?options:{hiddenResult:true},location,args)}];
    });
    const open=(url,id=42)=>captureSubmission("capture-submission",{id,url});
    const description="https://leetcode.com/problems/two-sum/description/";
    const snapshots=()=>values.captureLeetCodeSessions[42].problems["two-sum"].snapshots;
    await open(url);
    assert.equal(preview().submission,undefined);
    assert.match(preview().message,/Result saved .* open Description/i);
    assert.equal(preview().count,1);
    assert.equal(badges.at(-1).args[1].state.count,1);
    assert.equal(badges.at(-1).args[1].state.pendingDetails,true);
    options={hiddenDescription:true,draftCode:"A changed draft"};
    await open(url);
    assert.equal(snapshots().length,1);
    await open(url.replace("123456","123457"));
    options={hiddenDescription:true,status:"Wrong Answer",shownDate:true};
    await open(url.replace("123456","123458"));
    assert.deepEqual(snapshots().map(({code})=>code),[acceptedCode,acceptedCode,failedCode]);

    await open(description,43);
    assert.equal(preview().submission,undefined);
    assert.equal(badges.at(-1).args[1].state.count,0);
    await open(description);
    assert.equal(preview().submission.submissionId,"123458");
    assert.equal(preview().submission.submittedAt,"Dec 17, 2026 16:42");
    assert.equal(badges.at(-1).args[1].state.count,3);
    assert.equal(badges.at(-1).args[1].state.pendingDetails,false);

    options={hiddenDescription:true,draftCode:"Another edited draft"};
    await open(url);
    assert.equal(preview().submission.code,acceptedCode);
    assert.match(preview().message,/already saved/);
    assert.equal(badges.at(-1).args[1].state.count,3);
    options={hiddenDescription:true,sourceCode:"An inconsistent result"};
    await open(url);
    assert.equal(preview().submission,undefined);
    assert.match(preview().message,/different result data/);
    assert.equal(snapshots()[0].code,acceptedCode);
});

test("keeps both observed Accepted IDs with independent code and restores the count after a revisit",async(context)=>{
    const first="2219633259",second="2219635326";
    const secondCode=acceptedCode.replace("[0, 1]","[1, 0]");
    let documentId="initial-document";
    const {preview,values,badges}=mockChrome(context,async({func,args})=>{
        const [path,slug,id]=args;
        const location=new URL(path,route.origin);
        const result=func===inspectDescriptionPage?{descriptionDiagnostics:{resultPanels:0}}:
            readDetail({sourceCode:id===second?secondCode:acceptedCode,timeText:`2026-12-18 09:${id===second?"47":"44"}`,
                titleText:slug==="sqrtx"?"69. Sqrt(x)":"1. Two Sum",hiddenDescription:!!id && id!==first},location,args);
        return [{result,documentId}];
    });
    const open=(page)=>captureSubmission("capture-submission",{id:42,url:page});
    const attemptUrl=(id)=>url.replace("123456",id);
    const sessions=()=>values.captureLeetCodeSessions[42];
    const badge=()=>badges.at(-1).args[1].state;
    await open(attemptUrl(first));
    assert.equal(preview().submission.code,acceptedCode);
    values.captureLeetCodeSessions[42]=sessions().problems["two-sum"];
    await open(attemptUrl(second));
    assert.equal(preview().submission.code,secondCode);
    assert.deepEqual(sessions().problems["two-sum"].snapshots.map(({submissionId,code})=>[submissionId,code]),
        [[first,acceptedCode],[second,secondCode]]);
    assert.deepEqual(badge().attempts,[[first,"09:44"],[second,"09:47"]].map(([submissionId,time])=>
        ({submissionId,status:"Accepted",submittedAt:`2026-12-18 ${time}`})));
    assert.doesNotMatch(JSON.stringify(badge()),/class Solution|return \[/);
    assert.deepEqual((await renderPreview(preview())).nodes["#capture-count"],{hidden:false,textContent:"2 captured attempts"});

    documentId="refreshed-document";
    await open(attemptUrl(second));
    assert.match(preview().message,/already saved/);
    assert.equal(preview().count,2);
    await open(descriptionUrl);
    assert.equal(preview().count,0);
    assert.deepEqual(badge().attempts,[]);

    documentId="revisited-document";
    await open(descriptionUrl.replace("sqrtx","two-sum"));
    assert.equal(preview().count,2);
    assert.deepEqual(badge().attempts.map(({submissionId})=>submissionId),[first,second]);
    assert.deepEqual(Object.keys(sessions().problems),["two-sum","sqrtx"]);
});

test("refuses an unavailable or relative timestamp without adding an attempt",async(context)=>{
    let options={missingTime:true};
    const {preview,values,badges}=mockChrome(context,async()=>[{result:readDetail(options)}]);
    await captureSubmission("capture-submission",{id:42,url});
    assert.match(preview().diagnostics.submittedAt,/^Missing/);
    assert.match(preview().message,/shows its submission date and time/);
    assert.deepEqual(values.captureLeetCodeSessions[42].problems["two-sum"].snapshots,[]);
    options={timeText:"a minute ago"};
    await captureSubmission("capture-submission",{id:42,url});
    assert.match(preview().diagnostics.submittedAt,/^Invalid/);
    assert.match(preview().message,/valid submission date and time/);
    assert.deepEqual(values.captureLeetCodeSessions[42].problems["two-sum"].snapshots,[]);
    assert.equal(badges.at(-1).args[1].state.count,0);
});

test("keeps the original inferred instant when a saved result is captured in another browser time zone",async(context)=>{
    const previousZone=process.env.TZ;
    context.after(()=>{
        if(previousZone===undefined){
            delete process.env.TZ;
        }else{
            process.env.TZ=previousZone;
        }
    });
    const timeText="Dec 18, 2026 14:43";
    const {preview}=mockChrome(context,async()=>[{result:readDetail({timeText})}]);
    const capture=()=>captureSubmission("capture-submission",{id:42,url});
    process.env.TZ="America/New_York";
    await capture();
    assert.equal(preview().submission.timestamp,"2026-12-18T19:43:00.000Z");
    process.env.TZ="Asia/Tokyo";
    await capture();
    assert.match(preview().message,/already saved/i);
    assert.equal(preview().count,1);
    assert.equal(preview().submission.timestamp,"2026-12-18T19:43:00.000Z");
    assert.equal(preview().submission.submittedAt,timeText);
    assert.equal(preview().submission.timeZoneInferred,true);
});

test("shows a simple error without injecting on contests and unsupported URLs",async(context)=>{
    const {values,windows}=mockChrome(context,()=>assert.fail("Unexpected page injection"));
    await captureSubmission("other-command",{id:42,url});
    assert.deepEqual(windows,[]);
    for(const unsupported of [undefined,"https://leetcode.com/u/someone/","https://leetcode.com/problems/two-sum/solutions/123456/",
        "chrome://extensions/","https://leetcode.com/contest/weekly-contest-1/problems/two-sum/",
        "https://leetcode.com/submissions/detail/123456/","https://leetcode.com/problems/two-sum/submissions/",
        `${url}check/`,url.replace("https:","http:"),url.replace("leetcode.com","leetcode.com.example.org"),
        descriptionUrl.replace("/description/","/"),`${descriptionUrl}other/`]){
        await captureSubmission("capture-submission",{id:42,url:unsupported});
    }
    assert.equal(windows.length,12);
    for(const {message} of Object.values(values)){
        assert.match(message,/Open one of your LeetCode practice submission results/);
    }
});

test("reports a blocked injection without showing Chrome's internal error",async(context)=>{
    const {values}=mockChrome(context,async()=>{throw new Error("Internal injection error");});
    await captureSubmission("capture-submission",{id:42,url});
    assert.deepEqual(Object.values(values),[{message:"Leet2Git could not read this submission. Try again."}]);
});

test("checks independent account and author profiles before reading any code",()=>{
    const other="different_user";
    for(const options of [
        {accounts:[]},{authors:[],shownDate:true},{authors:[other]},{accounts:[other,"test_viewer"]},
        {authors:["test_viewer",other]},{accounts:[{name:"test_viewer",hidden:true}]},
        {authors:[{name:"test_viewer",origin:"https://example.org"}]},
        {authors:["test_viewer/extra"]},{accounts:["test_viewer", {name:"test_viewer",origin:"https://example.org"}]}
    ]){
        const document=submissionDetail(options);
        const [result]=document.querySelectorAll('[data-e2e-locator="submission-result"]');
        const panel=result.closest('.flexlayout__tab, [role="tabpanel"], [data-e2e-locator="submission-detail"]');
        panel.querySelectorAll=()=>assert.fail("must not read code on an unverified result");
        const readout=runInNewContext(`(${readSubmissionPage})(...args)`,{document,location:route,args});
        assert.equal(readout.attempt,undefined);
        assert.equal(readout.ownerVerified,undefined);
        assert.match(readout.diagnostics.ownership,/^(Unverified|Mismatch)$/);
        assert.match(readout.diagnostics.code,/^Not checked/);
        assert.doesNotMatch(JSON.stringify([readout.message,readout.diagnostics]),/test_viewer|different_user|class Solution/);
    }
    const verified=readDetail({authors:["test_viewer","test_viewer",{name:other,hidden:true}]});
    assert.equal(verified.ownerVerified,true);
    assert.equal(verified.attempt.code,acceptedCode);
});

test("direct account pictures in the practice toolbar work without a menu, including confirmation",()=>{
    for(const kind of ["avatar","toolbar","navigation"]){
        const options={accounts:[{name:"test_viewer",kind}],hiddenDescription:true};
        const result=readDetail(options);
        assert.equal(result.diagnostics.ownership,"Matched",kind);
        assert.equal(result.attempt.code,acceptedCode);
        assert.equal(result.problem,undefined);
        const confirmation=readDetail(options,route,["/problems/two-sum/","two-sum",null,{accountOnly:true}]);
        assert.deepEqual(structuredClone(confirmation),{viewer:"test_viewer"});
        const mismatch=readDetail({...options,authors:["different_author"]});
        assert.equal(mismatch.diagnostics.ownership,"Mismatch");
        assert.equal(mismatch.attempt,undefined);
    }
});

test("an author picture, a sidebar, an editor or conflicting account links cannot supply the viewer",()=>{
    const direct={kind:"toolbar",name:"test_viewer"};
    for(const accounts of [[],["another_viewer",direct],[direct,{...direct,name:"someone_else"}],
        [{...direct,origin:"https://example.org"}],[{...direct,hidden:true}],
        ...["editor","sidebar","pageRoot","hiddenImage","result","text"].map(kind=>[{...direct,kind}])]){
        const result=readDetail({accounts});
        assert.equal(result.attempt,undefined);
        assert.equal(result.diagnostics.ownership,"Unverified");
        assert.equal(result.diagnostics.author,"Detected");
        assert.doesNotMatch(JSON.stringify(result.diagnostics),/test_viewer|another_viewer|someone_else|https:/);
    }
});

test("the navbar User Menu can identify the viewer without reading its text or opening it",()=>{
    for(const closed of [true,false]){
        const options={userMenus:[{profiles:["test_viewer","test_viewer"],closed}]};
        const result=readDetail(options);
        assert.equal(result.diagnostics.ownership,"Matched");
        assert.equal(result.attempt.code,acceptedCode);
        assert.doesNotMatch(JSON.stringify(result.diagnostics),/test_viewer|https:/);
        const confirmation=readDetail(options,route,["/problems/two-sum/","two-sum",null,{accountOnly:true}]);
        assert.equal(confirmation.viewer,"test_viewer");
        const different=readDetail({...options,authors:["other_author"]});
        assert.equal(different.diagnostics.ownership,"Mismatch");
        assert.equal(different.attempt,undefined);
    }
});

test("an unbound or ambiguous menu never vouches for the author",()=>{
    const current={profiles:["test_viewer"]};
    for(const userMenus of [
        [{}],[{...current,hidden:true}],[{...current,unrelated:true}],[{...current,noAvatar:true}],
        [{...current,textOnly:true}],[current,current],
        [{profiles:["test_viewer","other_user"]}],[{profiles:[{name:"test_viewer",origin:"https://example.org"}]}]
    ]){
        const result=readDetail({userMenus});
        assert.equal(result.attempt,undefined);
        assert.equal(result.diagnostics.ownership,"Unverified");
        assert.match(result.diagnostics.code,/Not checked/);
    }
    const conflicting=readDetail({userMenus:[current],accounts:["other_user"]});
    assert.equal(conflicting.attempt,undefined);
    assert.equal(conflicting.diagnostics.ownership,"Unverified");
});
