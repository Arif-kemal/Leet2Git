import assert from "node:assert/strict";
import {test} from "node:test";
import {classifySyncFailure,maxSyncAttempts,retryDeadline} from "../src/background/sync-retry.js";
import {classifyRateLimit,githubRequest} from "../src/github/api.js";
import {GitHubAuthError,getGitHubUser} from "../src/github/auth.js";
import {GitHubSyncError} from "../src/github/synchronization.js";

const now=Date.parse("2025-03-01T12:00:00Z");

async function responseFailure(context,status,headers,message="Request rejected."){
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>Response.json({message},{status,headers}));
    try{
        await githubRequest("/user",{classifyError:classifyRateLimit});
    }catch(error){
        assert.equal(error.status,status);
        assert.equal(fetchMock.mock.callCount(),1);
        return error;
    }
    assert.fail("The request should have failed.");
}

test("backs off for one, two, and four minutes and caps automatic attempts",()=>{
    const failure=classifySyncFailure({code:"network"});
    assert.deepEqual(failure,{state:"retry",failure:"network"});
    assert.equal(maxSyncAttempts,4);
    assert.deepEqual([1,2,3,4,5].map((attempts)=>retryDeadline(failure,attempts,now)),
        [now+60000,now+120000,now+240000,undefined,undefined]);
    assert.equal(retryDeadline(failure,0,now),undefined);
    assert.equal(retryDeadline(failure,1.5,now),undefined);
});

test("uses the later GitHub deadline when a primary limit includes Retry-After and a reset",async(context)=>{
    const reset=now+180000;
    const error=await responseFailure(context,403,{"Retry-After":"90","X-RateLimit-Remaining":"0","X-RateLimit-Reset":String(reset/1000)});
    const failure=classifySyncFailure(error);
    assert.deepEqual(failure,{state:"retry",failure:"rateLimit",retryAfterMs:90000,retryAt:reset});
    assert.equal(retryDeadline(failure,1,now),reset);
    assert.equal(retryDeadline(failure,3,now),now+240000);
});

test("honors a Retry-After HTTP date from a 429 response",async(context)=>{
    const retryAt=now+360000;
    const error=await responseFailure(context,429,{"Retry-After":new Date(retryAt).toUTCString()});
    const failure=classifySyncFailure(error);
    assert.deepEqual(failure,{state:"retry",failure:"rateLimit",retryAt});
    assert.equal(retryDeadline(failure,1,now),retryAt);
});

test("respects an absolute Retry-After when the browser clock is ahead of GitHub's clock",async(context)=>{
    const serverTime=now-360000;
    const retryAt=serverTime+180000;
    const error=await responseFailure(context,429,{"Date":new Date(serverTime).toUTCString(),
        "Retry-After":new Date(retryAt).toUTCString()});
    const failure=classifySyncFailure(error);
    assert.deepEqual(failure,{state:"retry",failure:"rateLimit",retryAfterMs:180000,retryAt});
    assert.equal(retryDeadline(failure,1,now),now+180000);
});

test("uses the server clock for a primary limit reset and honors the absolute deadline too",async(context)=>{
    const serverTime=now-360000;
    const reset=serverTime+180000;
    const error=await responseFailure(context,403,{"Date":new Date(serverTime).toUTCString(),
        "X-RateLimit-Remaining":"0","X-RateLimit-Reset":String(reset/1000)});
    const failure=classifySyncFailure(error);
    assert.deepEqual(failure,{state:"retry",failure:"rateLimit",retryAfterMs:180000,retryAt:reset});
    assert.equal(retryDeadline(failure,1,now),now+180000);
    assert.equal(retryDeadline(failure,1,serverTime-60000),reset);
});

test("observes a reset on a 429 with no remaining-count header",async(context)=>{
    const retryAt=now+240000;
    const error=await responseFailure(context,429,{"X-RateLimit-Reset":String(retryAt/1000)});
    assert.equal(retryDeadline(classifySyncFailure(error),1,now),retryAt);
});

test("waits at least a minute for a secondary limit without an applicable reset",async(context)=>{
    const error=await responseFailure(context,403,{"X-RateLimit-Remaining":"7","X-RateLimit-Reset":String((now+1800000)/1000)},
        "API secondary rate limit exceeded.");
    const failure=classifySyncFailure(error);
    assert.deepEqual(failure,{state:"retry",failure:"rateLimit"});
    assert.equal(retryDeadline(failure,1,now),now+60000);
});

test("does not infer a rate limit from invalid timing headers on a forbidden response",async(context)=>{
    const error=await responseFailure(context,403,{"Retry-After":"2.5","X-RateLimit-Reset":"-99"});
    assert.deepEqual(classifySyncFailure(error),{state:"blocked",failure:"repositoryAccess"});
    const response=new Response(null,{status:403,headers:{"Retry-After":"Invalid Date"}});
    assert.equal(await classifyRateLimit(response,{}),undefined);
});

test("drops malformed and overflowing retry hints",async(context)=>{
    const error=await responseFailure(context,429,{"Retry-After":"9007199254740992","X-RateLimit-Reset":"not a date"});
    const failure=classifySyncFailure(error);
    assert.deepEqual(failure,{state:"retry",failure:"rateLimit"});
    assert.equal(retryDeadline(failure,1,now),now+60000);
});

test("honors valid retry timing on definitive server errors and treats timeouts as temporary",async(context)=>{
    const error=await responseFailure(context,503,{"Retry-After":"300"});
    const failure=classifySyncFailure(error);
    assert.deepEqual(failure,{state:"retry",failure:"temporaryGitHub",retryAfterMs:300000});
    assert.equal(retryDeadline(failure,1,now),now+300000);
    assert.deepEqual(classifySyncFailure({status:408}),{state:"retry",failure:"temporaryGitHub"});
});

test("preserves an unknown GitHub write outcome ahead of any retryable HTTP status",()=>{
    const error=Object.assign(new GitHubSyncError("referenceUpdateUncertain","The response was lost."),{
        outcomeUnknown:true,status:503,retryAfterMs:120000
    });
    const failure=classifySyncFailure(error);
    assert.deepEqual(failure,{state:"uncertain",failure:"uncertain",retryAfterMs:120000});
    assert.equal(retryDeadline(failure,1,now),undefined);
    assert.equal(retryDeadline({...failure,state:"retry"},1,now),now+120000);
});

test("reports retryable network failures without retaining request or response details",async(context)=>{
    const secret="ghu_mock-header-value";
    context.mock.method(globalThis,"fetch",async(request)=>{
        assert.equal(request.headers.get("Authorization"),`Bearer ${secret}`);
        throw new TypeError(secret);
    });
    await assert.rejects(getGitHubUser(secret),(error)=>{
        assert.doesNotMatch(error.message,new RegExp(secret));
        assert.deepEqual(classifySyncFailure(error),{state:"retry",failure:"network"});
        return true;
    });
});

test("blocks authentication, ownership, branch, and data errors with sanitized codes",()=>{
    for(const [error,failure] of [
        [{status:401},"authentication"],
        [new GitHubAuthError("Untrusted text."),"authentication"],
        [{status:404},"repositoryAccess"],
        [new GitHubSyncError("invalidManagedMetadata","Untrusted text."),"fileConflict"],
        [new GitHubSyncError("branchProtected","Untrusted text."),"branchProtected"],
        [new GitHubSyncError("branchChanged","Untrusted text."),"branchChanged"],
        [new GitHubSyncError("initialCommitRequired","Untrusted text."),"initialCommitRequired"],
        [new TypeError("Untrusted text."),"invalidData"],
        [new Error("Untrusted text."),"unknown"]
    ]){
        const classified=classifySyncFailure(error);
        assert.deepEqual(classified,{state:"blocked",failure});
        assert.equal(retryDeadline(classified,1,now),undefined);
    }
});
