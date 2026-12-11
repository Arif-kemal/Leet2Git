import assert from "node:assert/strict";
import {test} from "node:test";
import {sampleSubmission} from "../dev/sample-submission.js";
import {generateSubmissionFiles,isSafeSubmissionPath} from "../src/github/submission-files.js";

test("defines Two Sum as an explicitly marked Python sample",()=>{
    const {code,...metadata}=sampleSubmission;
    assert.deepEqual(metadata,{
        problemId:1,problemTitle:"Two Sum",problemSlug:"two-sum",difficulty:"Easy",language:"Python",
        status:"Accepted",problemUrl:"https://leetcode.com/problems/two-sum/",isSample:true
    });
    assert.match(code,/class Solution:\n    def twoSum\(/);
    assert.match(code,/\n$/);
});

test("generates exactly the solution and problem README with sample status and links",()=>{
    assert.deepEqual(generateSubmissionFiles(sampleSubmission),[
        {path:"Easy/0001-two-sum/solution.py",content:sampleSubmission.code},
        {path:"Easy/0001-two-sum/README.md",content:`# 1. Two Sum

- **Difficulty** Easy
- **Language** Python
- **Submission status** Accepted (sample data)

- [Solution](./solution.py)
- [Original LeetCode problem](https://leetcode.com/problems/two-sum/)

This development sample demonstrates Leet2Git synchronization.
`}
    ]);
});

test("pads short problem IDs, keeps long IDs, and escapes Markdown metadata",()=>{
    const [,readme]=generateSubmissionFiles({
        ...sampleSubmission,problemId:54321,problemTitle:"A [title] #",status:"*Accepted*",isSample:false
    });
    assert.equal(readme.path,"Easy/54321-two-sum/README.md");
    assert.ok(readme.content.startsWith("# 54321. A \\[title\\] \\#\n"));
    assert.match(readme.content,/Submission status\*\* \\\*Accepted\\\*/);
    assert.doesNotMatch(readme.content,/sample/i);
});

test("rejects invalid metadata in generated paths and unsafe README destinations",()=>{
    for(const invalid of [
        {problemId:0},{problemId:"1"},{problemId:Infinity},{problemSlug:"../other"},{problemSlug:"two%2fsum"},
        {problemSlug:"two-sum\n"},{difficulty:"../Easy"},{language:"py/README"},{status:"Accepted\n# Spoof"},
        {code:"\ud800"},{isSample:"true"},{problemUrl:"https://example.com/problems/two-sum/"},
        {problemUrl:"https://leetcode.com/problems/wrong-problem/"}
    ]){
        assert.throws(()=>generateSubmissionFiles({...sampleSubmission,...invalid}),TypeError);
    }
    const problemSlug="a".repeat(251);
    assert.throws(()=>generateSubmissionFiles({
        ...sampleSubmission,problemSlug,problemUrl:`https://leetcode.com/problems/${problemSlug}/`
    }),/paths are unsafe/);
});

test("allows normal paths and rejects traversal and unsafe path components",()=>{
    assert.equal(isSafeSubmissionPath("Easy/0001-two-sum/solution.py"),true);
    assert.equal(isSafeSubmissionPath("Easy/0001-two-sum/README.md"),true);
    for(const path of [
        "","/absolute","bad/../path","./relative","parent//child","parent/child/","C:/absolute","folder\\file",
        "folder/README.md\n","folder/file\0","folder/file%2e","folder/README.md.","folder/README.md ",".GiT/config",
        "folder/aux.txt","folder/COM1","folder/LPT9.txt","folder/CON","folder/NUL","folder/PRN"
    ]){
        assert.equal(isSafeSubmissionPath(path),false,JSON.stringify(path));
    }
});
