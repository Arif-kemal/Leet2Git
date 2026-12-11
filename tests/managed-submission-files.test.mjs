import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {test} from "node:test";
import {
    getManagedFiles,hashManagedContent,managedSubmissionPaths,parseManagedMetadata,planManagedSubmission
} from "../src/github/managed-submission-files.js";

const folder="Medium/0012-sample-review";
const metadataPath=`${folder}/.leet2git.json`;
const readmePath=`${folder}/README.md`;

function submission(changes={}){
    return {
        submissionId:"sample-1",submittedAt:"2026-01-01T00:00:00Z",problemId:12,problemTitle:"Sample [Review]",
        problemSlug:"sample-review",difficulty:"Medium",problemUrl:"https://leetcode.com/problems/sample-review/",
        language:"Python",status:"Wrong Answer",code:"# sample\nreturn 'café'\n",isSample:true,...changes
    };
}

function contentFor(plan,path){
    return plan.files.find((file)=>file.path===path)?.content;
}

function checksum(content){
    return createHash("sha256").update(content).digest("hex");
}

async function action(incoming,previous){
    const plan=await planManagedSubmission(incoming,previous);
    const content=contentFor(plan,metadataPath);
    return {plan,content,metadata:content?await parseManagedMetadata(content,incoming):previous};
}

test("derives canonical paths for each supported language and rejects unsafe problems",()=>{
    assert.deepEqual(managedSubmissionPaths(submission()),{
        folder,metadataPath,readmePath,solutionPaths:{
            Python:`${folder}/solution.py`,C:`${folder}/solution.c`,"C++":`${folder}/solution.cpp`,
            Java:`${folder}/solution.java`,JavaScript:`${folder}/solution.js`
        }
    });
    for(const problemSlug of ["../sample-review","sample/review","a".repeat(254)]){
        assert.throws(()=>managedSubmissionPaths(submission({
            problemSlug,problemUrl:`https://leetcode.com/problems/${problemSlug}/`
        })),TypeError);
    }
});

test("generates and verifies readable metadata and a sample README for the initial solution",async()=>{
    const incoming=submission();
    const {plan,content,metadata}=await action(incoming);
    const readme=contentFor(plan,readmePath);
    assert.deepEqual(plan.files.map(({path})=>path),[`${folder}/solution.py`,readmePath,metadataPath]);
    assert.equal(readme,`# 12. Sample \\[Review\\]

- **Difficulty** Medium
- [Original LeetCode problem](https://leetcode.com/problems/sample-review/)

> This problem contains development sample data.

| Language | Retained solution | Latest submission outcome |
| --- | --- | --- |
| [Python](./solution.py) | Wrong Answer | Wrong Answer |
`);
    const outcome={submissionId:"sample-1",submittedAt:"2026-01-01T00:00:00.000Z",status:"Wrong Answer",
        isSample:true,codeHash:checksum(incoming.code)};
    assert.deepEqual(metadata,{
        version:1,problem:{id:12,title:"Sample [Review]",slug:"sample-review",difficulty:"Medium",url:incoming.problemUrl},
        languages:{Python:{retained:outcome,latest:outcome,latestUnsuccessful:outcome}},
        files:{"README.md":checksum(readme),"solution.py":outcome.codeHash}
    });
    assert.equal(content,`${JSON.stringify(metadata,null,2)}\n`);
    assert.ok(!content.includes("café"));
    assert.deepEqual(getManagedFiles(metadata,incoming),[
        {path:readmePath,hash:checksum(readme)},{path:`${folder}/solution.py`,hash:outcome.codeHash}
    ]);
    assert.equal(await hashManagedContent(new TextEncoder().encode(incoming.code)),outcome.codeHash);
});

test("updates only the README and metadata for a failure after an accepted solution",async()=>{
    const accepted=await action(submission({status:"Accepted"}));
    const failure=submission({submissionId:"sample-2",submittedAt:"2026-01-02T00:00:00Z",status:"Runtime Error",code:"raise RuntimeError()\n"});
    const {plan,metadata}=await action(failure,accepted.metadata);
    assert.deepEqual(plan.files.map(({path})=>path),[readmePath,metadataPath]);
    assert.match(contentFor(plan,readmePath),/\[Python\]\(\.\/solution\.py\) \| Accepted \| Runtime Error/);
    assert.equal(metadata.files["solution.py"],accepted.metadata.files["solution.py"]);
    assert.equal(metadata.languages.Python.latestUnsuccessful.status,"Runtime Error");
    assert.deepEqual(await planManagedSubmission(failure,metadata),{changed:false,files:[]});
});

test("links available personal submissions in their matching README columns",async()=>{
    const accepted=submission({submissionId:"123",status:"Accepted",isSample:false,
        submissionUrl:"https://leetcode.com/problems/sample-review/submissions/123/"});
    const first=await action(accepted);
    const failure=submission({submissionId:"456",submittedAt:"2026-01-02T00:00:00Z",isSample:false});
    const {plan}=await action(failure,first.metadata);
    const readme=contentFor(plan,readmePath);
    assert.ok(readme.includes("| [Python](./solution.py) | [Accepted](https://leetcode.com/problems/sample-review/submissions/123/) | Wrong Answer |"));
    assert.doesNotMatch(readme,/development sample data/);
});

test("stores genuinely new identical code and delayed failures without rewriting matching files",async()=>{
    const accepted=await action(submission({submissionId:"sample-3",submittedAt:"2026-01-03T00:00:00Z",status:"Accepted"}));
    const newer=await action(submission({submissionId:"sample-4",submittedAt:"2026-01-04T00:00:00Z",status:"Accepted"}),accepted.metadata);
    assert.deepEqual(newer.plan.files.map(({path})=>path),[metadataPath]);
    assert.equal(newer.metadata.languages.Python.retained.submissionId,"sample-4");
    const delayed=await action(submission({submissionId:"sample-2",submittedAt:"2026-01-02T00:00:00Z"}),newer.metadata);
    assert.deepEqual(delayed.plan.files.map(({path})=>path),[metadataPath]);
    assert.equal(delayed.metadata.languages.Python.latestUnsuccessful.submissionId,"sample-2");
});

test("adds another language while preserving the earlier solution and its managed hash",async()=>{
    const python=await action(submission({status:"Accepted"}));
    const cppInput=submission({submissionId:"sample-2",language:"cpp",status:"Compile Error",code:"#include <vector>\n"});
    const cpp=await action(cppInput,python.metadata);
    assert.deepEqual(cpp.plan.files.map(({path})=>path),[`${folder}/solution.cpp`,readmePath,metadataPath]);
    assert.match(contentFor(cpp.plan,readmePath),/\[C\+\+\]\(\.\/solution\.cpp\) \| Compile Error \| Compile Error/);
    assert.match(contentFor(cpp.plan,readmePath),/\[Python\]\(\.\/solution\.py\) \| Accepted \| Accepted/);
    assert.deepEqual(cpp.metadata.languages.Python,python.metadata.languages.Python);
    assert.equal(cpp.metadata.files["solution.py"],python.metadata.files["solution.py"]);
    await assert.rejects(planManagedSubmission({...cppInput,submissionId:"sample-1"},cpp.metadata),/different language/i);
    await assert.rejects(planManagedSubmission({...cppInput,submissionId:"sample-3",isSample:false},cpp.metadata),/sample submissions/i);
});

test("rejects malformed, inconsistent, or externally reformatted metadata",async()=>{
    const first=await action(submission());
    const second=await action(submission({submissionId:"sample-2",language:"Java"}),first.metadata);
    for(const mutate of [
        (data)=>{data.version=2;},
        (data)=>{data.problem.id=13;},
        (data)=>{data.files["NOTES.md"]=checksum("private note");},
        (data)=>{data.files["README.md"]=checksum("edited README");},
        (data)=>{data.files["solution.py"]=checksum("edited code");},
        (data)=>{delete data.files["solution.java"];},
        (data)=>{
            for(const outcome of Object.values(data.languages.Java)){
                outcome.submissionId="sample-1";
            }
        }
    ]){
        const invalid=structuredClone(second.metadata);
        mutate(invalid);
        await assert.rejects(parseManagedMetadata(`${JSON.stringify(invalid,null,2)}\n`,submission()),/metadata is corrupted/i);
    }
    for(const invalid of ["{",JSON.stringify(second.metadata),second.content.replace('"version": 1','"version": 2,\n  "version": 1')]){
        await assert.rejects(parseManagedMetadata(invalid,submission()),/metadata is corrupted/i);
    }
});
