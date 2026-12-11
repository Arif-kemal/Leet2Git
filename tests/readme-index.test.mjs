import assert from "node:assert/strict";
import {test} from "node:test";
import {indexEntryFromMetadata,inspectReadmeIndex,updateReadmeIndex} from "../src/github/readme-index.js";

const start="<!-- LEET2GIT:START -->";
const end="<!-- LEET2GIT:END -->";

function problem(problemId,{difficulty="Easy",problemTitle=`Problem ${problemId}`,isSample=false,languages=["Python"]}={}){
    return {problemId,problemTitle,problemSlug:`problem-${problemId}`,difficulty,languages,isSample,
        problemUrl:`https://leetcode.com/problems/problem-${problemId}/`};
}

test("groups and sorts numeric problem IDs and links each solution language once",async()=>{
    const entries=[problem(100),problem(10,{languages:["Python","C++","JavaScript"]}),problem(9),problem(2),
        problem(101,{difficulty:"Hard"}),problem(3,{difficulty:"Medium"})];
    const content=await updateReadmeIndex(undefined,entries,{allowInitialize:true});
    assert.ok(content.startsWith(`${start}\n`));
    assert.ok(content.endsWith(`${end}\n`));
    const groups=content.split(/^### /m).slice(1);
    assert.deepEqual(groups.map((group)=>group.split("\n",1)[0]),["Easy","Medium","Hard"]);
    assert.deepEqual(groups.map((group)=>Array.from(group.matchAll(/^\| (\d+) \|/gm),([,id])=>Number(id))),[[2,9,10,100],[3],[101]]);
    assert.match(groups[0],/4 problems · 0 development samples/);
    assert.match(groups[1],/1 problem · 0 development samples/);
    assert.ok(content.includes("[C++](./Easy/0010-problem-10/solution.cpp), [JavaScript](./Easy/0010-problem-10/solution.js), [Python](./Easy/0010-problem-10/solution.py)"));
    assert.ok(content.includes("[LeetCode](https://leetcode.com/problems/problem-10/)"));
    const inspection=await inspectReadmeIndex(content);
    assert.equal(inspection.state,"managed");
    assert.deepEqual(inspection.entries.map(({problemId})=>problemId),[2,9,10,100,3,101]);
    assert.equal(await updateReadmeIndex(content,entries.toReversed(),{inspection}),content);
});

test("shows up to three sorted solution links and summarizes additional languages",async()=>{
    const folder="./Easy/0002-problem-2";
    const c=`[C](${folder}/solution.c)`;
    const cpp=`[C++](${folder}/solution.cpp)`;
    const java=`[Java](${folder}/solution.java)`;
    const javascript=`[JavaScript](${folder}/solution.js)`;
    const python=`[Python](${folder}/solution.py)`;
    for(const [languages,expected] of [
        [["Python"],python],
        [["Python","C"],`${c}, ${python}`],
        [["Python","JavaScript","C++"],`${cpp}, ${javascript}, ${python}`],
        [["Python","JavaScript","C++","Java"],`${cpp}, ${java}, ${javascript}, [+1](${folder}/README.md "C++, Java, JavaScript, Python")`],
        [["Python","JavaScript","C","C++","Java"],`${c}, ${cpp}, ${java}, [+2](${folder}/README.md "C, C++, Java, JavaScript, Python")`]
    ]){
        const content=await updateReadmeIndex(undefined,[problem(2,{languages})],{allowInitialize:true});
        const row=content.split("\n").find((line)=>line.startsWith("| 2 |"));
        assert.equal(row,`| 2 | [Problem 2](${folder}/README.md) | ${expected} | [LeetCode](https://leetcode.com/problems/problem-2/) |`);
        const inspection=await inspectReadmeIndex(content);
        assert.deepEqual(inspection.entries[0].languages,languages.toSorted());
        assert.equal(await updateReadmeIndex(undefined,[problem(2,{languages:languages.toReversed()})],{allowInitialize:true}),content);
    }
});

test("verifies a previously sealed full-link index and compacts it when entries change",async()=>{
    const folder="./Easy/0002-problem-2";
    const prefix="# Personal README  \r\n\r\n";
    const suffix="\r\nPersonal notes. \r\n";
    const cache="W1syLCJQcm9ibGVtIDIiLCJwcm9ibGVtLTIiLCJFYXN5IixbIkMiLCJDKysiLCJKYXZhIiwiSmF2YVNjcmlwdCIsIlB5dGhvbiJdLGZhbHNlXV0=";
    const seal="ca81b8b9a01244b764a8cc9a0b621563b4391f0da73373ba3dbbb15c033c2152";
    const full=[
        start,`<!-- leet2git-index-v1 ${seal} ${cache} -->`,"","## Leet2Git problem index","",
        "### Easy","","1 problem · 0 development samples","","| # | Problem | Solutions | Original |","| ---: | --- | --- | --- |",
        `| 2 | [Problem 2](${folder}/README.md) | [C](${folder}/solution.c), [C++](${folder}/solution.cpp), `+
            `[Java](${folder}/solution.java), [JavaScript](${folder}/solution.js), [Python](${folder}/solution.py) | `+
            "[LeetCode](https://leetcode.com/problems/problem-2/) |",
        "","### Medium","","0 problems · 0 development samples","","### Hard","","0 problems · 0 development samples",end
    ].join("\r\n");
    const original=`${prefix}${full}${suffix}`;
    const entries=[problem(2,{languages:["C","C++","Java","JavaScript","Python"]})];
    assert.deepEqual(await inspectReadmeIndex(original),{state:"managed",entries});
    assert.equal(await updateReadmeIndex(original,entries),original);
    await assert.rejects(inspectReadmeIndex(original.replace("[Python]","[Altered]")),{code:"integrity"});

    const updated=await updateReadmeIndex(original,[...entries,problem(9)]);
    assert.ok(updated.startsWith(prefix+start));
    assert.ok(updated.endsWith(end+suffix));
    assert.ok(updated.includes(`[+2](${folder}/README.md "C, C++, Java, JavaScript, Python")`));
    assert.ok(!updated.includes(`[Python](${folder}/solution.py)`));
    assert.deepEqual((await inspectReadmeIndex(updated)).entries,[...entries,problem(9)]);
});

test("counts sample data separately and safely renders Markdown titles",async()=>{
    const content=await updateReadmeIndex(undefined,[
        problem(2,{isSample:true,problemTitle:"`x` | [café](https://example.org) <i>"}),problem(3),
        problem(4,{difficulty:"Medium",isSample:true})
    ],{allowInitialize:true});
    assert.ok(content.includes("1 problem · 1 development sample"));
    assert.ok(content.includes("0 problems · 1 development sample"));
    assert.ok(content.includes("[\\`x\\` \\| \\[café\\]\\(https://example.org\\) \\<i\\>](./Easy/0002-problem-2/README.md) (sample data)"));
    assert.equal((await inspectReadmeIndex(content)).entries[0].problemTitle,"`x` | [café](https://example.org) <i>");
});

test("requires explicit approval for first-time creation or appending to an unmanaged README",async()=>{
    assert.deepEqual(await inspectReadmeIndex(undefined),{state:"missing",entries:[]});
    for(const original of [undefined,"","# Personal README\r\nKeep this trailing whitespace. \r\n"]){
        if(original!==undefined){
            assert.deepEqual(await inspectReadmeIndex(original),{state:"unmanaged",entries:[]});
        }
        await assert.rejects(updateReadmeIndex(original,[problem(2)]),{code:"approvalRequired"});
        await assert.rejects(updateReadmeIndex(original,[problem(2)],{allowInitialize:"true"}),{code:"approvalRequired"});
        const content=await updateReadmeIndex(original,[problem(2)],{allowInitialize:true});
        assert.ok(content.startsWith(original??start));
        assert.equal((await inspectReadmeIndex(content)).state,"managed");
        if(original?.includes("\r\n")){
            assert.ok(content.includes(`${start}\r\n`));
            assert.doesNotMatch(content,/(?<!\r)\n/);
        }
    }
});

test("preserves user-written text, BOM, and mixed line endings outside the managed section",async()=>{
    for(const eol of ["\n","\r\n","\r"]){
        const initial=`\ufeff# Personal README  ${eol}Leave this as written.  ${eol}`;
        const generated=await updateReadmeIndex(initial,[problem(2)],{allowInitialize:true});
        const personalSuffix="\r\n\n### Personal notes  \rKeep this too.  ";
        const original=`${generated}${personalSuffix}`;
        const replacement=await updateReadmeIndex(original,[problem(2),problem(9)]);
        const before=(value)=>value.slice(0,value.indexOf(start)+start.length+eol.length);
        const after=(value)=>value.slice(value.indexOf(end));
        assert.equal(before(replacement),before(original));
        assert.equal(after(replacement),after(original));
        assert.ok(replacement.endsWith(personalSuffix));
        assert.ok(replacement.includes("./Easy/0009-problem-9/README.md"));
        assert.equal((await inspectReadmeIndex(replacement)).entries.length,2);
    }
    const blank=await updateReadmeIndex("\ufeff",[],{allowInitialize:true});
    assert.ok(blank.startsWith(`\ufeff${start}`));
    assert.equal((await inspectReadmeIndex(blank)).state,"managed");
});

test("rejects malformed, duplicate, missing, reversed, nested, and inline ownership markers",async()=>{
    for(const content of [
        start,end,`${end}\n${start}`,`${start}\n${start}\n${end}\n${end}`,
        `${start}\n${end}\n${end}`,`${start}\n${end}\n${start}\n${end}`,
        ` ${start}\n${end}`,`${start} \n${end}`,`${start} ${end}`,
        "<!-- LEET2GIT: START -->","<!--leet2git:end-->","<!-- LEET2GIT START -->",
        "<-- LEET2GIT:START -->","<!- LEET2GIT:END -->","<!-- LEET2GIT-START -->",
        "<!-- LEET2GIT_START -->","<!-- LEET2GIT.START -->","LEET2GIT-END -->",
        "LEET2GIT:START -->","<!-- LEET2GIT:START --> footer"
    ]){
        await assert.rejects(inspectReadmeIndex(content),{code:"markers"});
        await assert.rejects(updateReadmeIndex(content,[problem(2)],{allowInitialize:true}),{code:"markers"});
    }
});

test("refuses externally modified index rows, truncated sections, or a detached cache",async()=>{
    const content=await updateReadmeIndex(undefined,[problem(2)],{allowInitialize:true});
    const inspection=await inspectReadmeIndex(content);
    for(const edited of [
        content.replace("Problem 2","Edited problem 2"),content.replace("problem index","edited index"),
        content.replace("leet2git-index-v1","leet2git-index-v2"),content.replace(/^<!-- leet2git-index-v1.*$/m,""),
        content.replace(/^<!-- leet2git-index-v1 [0-9a-f]{64}/m,`<!-- leet2git-index-v1 ${"0".repeat(64)}`),
        content.replace(start,"").replace(end,"")
    ]){
        await assert.rejects(updateReadmeIndex(edited,[problem(2)],{allowInitialize:true,inspection}),{code:"integrity"});
    }
    const outsideEdit=`# This edit belongs to the user\n\n${content}`;
    assert.equal(await updateReadmeIndex(outsideEdit,[problem(2)]),outsideEdit);
});

test("rejects ambiguous and unsafe problem data and uses managed metadata to obtain languages",async()=>{
    for(const entries of [
        [problem(0)],[problem(2,{difficulty:"../Easy"})],[problem(2,{problemTitle:"Invalid\nrow"})],
        [problem(2,{languages:["python"]})],[problem(2,{languages:["Python","Python"]})],
        [problem(2,{languages:Array(1)})],Array(1),[problem(2),problem(2,{difficulty:"Hard"})],
        [{...problem(2),problemSlug:"../relative"}],[{...problem(2),problemUrl:"https://example.org/problem-2/"}]
    ]){
        await assert.rejects(updateReadmeIndex(undefined,entries,{allowInitialize:true}),{code:"invalidEntries"});
    }
    const metadata={problem:{id:9,title:"Problem 9",slug:"problem-9",difficulty:"Easy",url:problem(9).problemUrl},
        languages:{Python:{retained:{isSample:true}},Java:{retained:{isSample:true}}}};
    assert.deepEqual(indexEntryFromMetadata(metadata),problem(9,{languages:["Java","Python"],isSample:true}));
    metadata.languages.Java.retained.isSample=false;
    assert.throws(()=>indexEntryFromMetadata(metadata),{code:"invalidEntries"});
});
