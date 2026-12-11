import assert from "node:assert/strict";
import {test} from "node:test";
import {getSampleSubmission,sampleOptions} from "../dev/submission-samples.js";
import {parseManagedMetadata,planManagedSubmission} from "../src/github/managed-submission-files.js";
import {normalizeSubmission} from "../src/github/submission.js";

test("offers only explicit sample submissions and preserves the existing demonstration",()=>{
    assert.deepEqual(sampleOptions.map(({key})=>key),[
        "wrong-answer","runtime-error","accepted","time-limit","newer-accepted","javascript","duplicate","delayed",
        "same-tree","add-two-numbers","regular-expression-matching","c","cpp","java"
    ]);
    const submissions=sampleOptions.map(({key})=>normalizeSubmission(getSampleSubmission(key)));
    for(const submission of submissions){
        assert.match(submission.submissionId,/^sample-/);
        assert.equal(submission.isSample,true);
        assert.equal(submission.submissionUrl,undefined);
    }
    assert.deepEqual(getSampleSubmission("duplicate"),getSampleSubmission("newer-accepted"));
    assert.equal(getSampleSubmission("accepted").problemId,9);
    assert.equal(getSampleSubmission("javascript").problemId,9);
    assert.equal(getSampleSubmission("javascript").language,"JavaScript");
});

test("extends Palindrome Number from two to five languages using the development options",async()=>{
    const folder="Easy/0009-palindrome-number";
    let metadata;
    const languages=[];
    for(const [key,language,extension] of [
        ["accepted","Python","py"],["javascript","JavaScript","js"],["c","C","c"],["cpp","C++","cpp"],["java","Java","java"]
    ]){
        const submission=getSampleSubmission(key);
        const {files}=await planManagedSubmission(submission,metadata);
        assert.deepEqual(files.map(({path})=>path),[`${folder}/solution.${extension}`,`${folder}/README.md`,`${folder}/.leet2git.json`]);
        metadata=await parseManagedMetadata(files.at(-1).content,submission);
        languages.push(language);
        assert.deepEqual(Object.keys(metadata.languages),[...languages].sort());
        assert.equal(metadata.languages[language].retained.isSample,true);
        for(const previousLanguage of languages){
            assert.ok(files[1].content.includes(`[${previousLanguage}](./solution.`),files[1].content);
        }
    }
});

test("generates sample metadata in all three difficulties and plans no duplicate writes",async()=>{
    for(const [key,id,folder,solution,status] of [
        ["same-tree",100,"Easy/0100-same-tree","solution.js","Accepted"],
        ["add-two-numbers",2,"Medium/0002-add-two-numbers","solution.py","Accepted"],
        ["regular-expression-matching",10,"Hard/0010-regular-expression-matching","solution.py","Wrong Answer"]
    ]){
        const submission=getSampleSubmission(key);
        const plan=await planManagedSubmission(submission);
        const [generated,readme,manifest]=plan.files;
        assert.deepEqual(plan.files.map(({path})=>path),[`${folder}/${solution}`,`${folder}/README.md`,`${folder}/.leet2git.json`]);
        assert.equal(generated.content,submission.code);
        assert.match(readme.content,/development sample data/);
        const metadata=await parseManagedMetadata(manifest.content,submission);
        assert.equal(metadata.problem.id,id);
        assert.equal(metadata.languages[submission.language].retained.status,status);
        assert.equal(metadata.languages[submission.language].retained.isSample,true);
        assert.deepEqual(await planManagedSubmission(submission,metadata),{changed:false,files:[]});
    }
});
