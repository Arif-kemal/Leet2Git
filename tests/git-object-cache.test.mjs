import assert from "node:assert/strict";
import {test} from "node:test";
import {createGitObjectCache,gitObjectCacheStats} from "../src/github/git-object-cache.js";

const oid=(value)=>value.toString(16).padStart(40,"0");

test("isolates object types, accounts, repositories and worker lifetimes",()=>{
    const cache=createGitObjectCache();
    const scope=cache.scope(1,2);
    const sha=oid(3);
    const before=gitObjectCacheStats();
    scope.set("commit",sha,oid(4));
    assert.equal(scope.get("commit",sha),oid(4));
    assert.equal(scope.get("tree",sha),undefined);
    assert.equal(cache.scope(9,2).get("commit",sha),undefined);
    assert.equal(cache.scope(1,9).get("commit",sha),undefined);
    assert.equal(createGitObjectCache().scope(1,2).get("commit",sha),undefined);
    assert.equal(cache.scope(undefined,2),undefined);
    const after=gitObjectCacheStats();
    assert.equal(after.hits-before.hits,1);
    assert.equal(after.misses-before.misses,4);
    cache.clear();
    assert.equal(scope.get("commit",sha),undefined);
});

test("expires entries after five minutes without extending their lifetime on access",(context)=>{
    let now=0;
    context.mock.method(Date,"now",()=>now);
    const cache=createGitObjectCache().scope(1,2);
    const sha=oid(3);
    cache.set("proof",sha,{size:0,hash:"a".repeat(64)});
    now=5*60*1000-1;
    const proof=cache.get("proof",sha);
    proof.size=20;
    assert.equal(cache.get("proof",sha).size,0);
    now++;
    assert.equal(cache.get("proof",sha),undefined);
});

test("evicts least-recently-used objects and bounds UTF-8 payload size",()=>{
    const entries=createGitObjectCache().scope(1,2);
    for(let i=0;i<128;i++){
        entries.set("commit",oid(i),oid(500));
    }
    entries.get("commit",oid(0));
    entries.set("commit",oid(128),oid(500));
    assert.equal(entries.get("commit",oid(1)),undefined);
    assert.equal(entries.get("commit",oid(0)),oid(500));

    const bytes=createGitObjectCache().scope(1,2);
    const payload="é".repeat(32000);
    bytes.set("tree",oid(20),"é".repeat(33000));
    assert.equal(bytes.get("tree",oid(20)),undefined);
    for(let i=0;i<9;i++){
        bytes.set("tree",oid(i),payload);
    }
    assert.equal(bytes.get("tree",oid(0)),undefined);
    assert.equal(bytes.get("tree",oid(1)),payload);
    assert.equal(bytes.get("tree",oid(8)),payload);
});
