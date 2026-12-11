import assert from "node:assert/strict";
import {test} from "node:test";
import {accessTokenSafetyMarginMs,createCredentialSession,credentialRefreshPolicy} from "../src/github/credential-session.js";

const start=1700000000000;

function pair(id,expiresAt=start+60000,refreshExpiresAt=start+3600000){
    return {accessToken:`ghu_access_${id}`,refreshToken:`ghr_refresh_${id}`,expiresAt,refreshExpiresAt};
}

function install(session,accountId,credentials){
    session.replace({accountId,credentials});
}

test("distinguishes the lazy refresh states at the expiration and cooldown boundaries",()=>{
    const credentials=pair("first");
    const untilMargin=credentials.expiresAt-accessTokenSafetyMarginMs;
    assert.equal(credentialRefreshPolicy({credentials},untilMargin-1),"accessUsable");
    assert.equal(credentialRefreshPolicy({credentials},untilMargin),"accessExpiring");
    assert.equal(credentialRefreshPolicy({credentials},credentials.expiresAt),"accessExpired");
    assert.equal(credentialRefreshPolicy({credentials},credentials.refreshExpiresAt-1),"accessExpired");
    assert.equal(credentialRefreshPolicy({credentials},credentials.refreshExpiresAt),"refreshExpired");
    assert.equal(credentialRefreshPolicy({credentials,retryAt:untilMargin+1},untilMargin),"cooldown");
    assert.equal(credentialRefreshPolicy({credentials,retryAt:untilMargin},untilMargin),"accessExpiring");
    assert.equal(credentialRefreshPolicy({},start),"missingCredentials");
    assert.equal(credentialRefreshPolicy({credentials:{expiresAt:credentials.expiresAt}},start),"missingCredentials");
    assert.equal(credentialRefreshPolicy({state:"disconnected",credentials},start),"disconnected");
    assert.equal(credentialRefreshPolicy({state:"reauthorizationRequired",credentials},start),"reauthorizationRequired");
});

test("reuses a safely usable token and shares the exact same rotation across pending callers",async(context)=>{
    let now=start;
    const original=pair("first");
    const rotated=pair("second",start+180000);
    const pending=Promise.withResolvers();
    const refresh=context.mock.fn(()=>pending.promise);
    const session=createCredentialSession({refresh,now:()=>now});
    install(session,42,original);
    assert.deepEqual(await session.getCredentials(),{accountId:42,credentials:original});
    assert.equal(refresh.mock.callCount(),0);

    now=original.expiresAt-accessTokenSafetyMarginMs;
    const first=session.getCredentials();
    install(session,42,original);
    assert.throws(()=>install(session,77,original),{message:/fresh GitHub credentials/});
    now--;
    const second=session.getCredentials();
    assert.equal(first,second);
    await Promise.resolve();
    assert.equal(refresh.mock.callCount(),1);
    assert.deepEqual(refresh.mock.calls[0].arguments,[original]);
    pending.resolve(rotated);
    const [firstUnit,secondUnit]=await Promise.all([first,second]);
    assert.equal(firstUnit,secondUnit);
    assert.equal(await session.getCredentials(),firstUnit);
    assert.deepEqual(firstUnit,{accountId:42,credentials:rotated});
    assert.throws(()=>{firstUnit.credentials.refreshToken=original.refreshToken;},TypeError);
    assert.throws(()=>install(session,42,original),{message:/fresh GitHub credentials/});
    assert.equal(refresh.mock.callCount(),1);
});

test("clears a failed flight and honors the latest applicable deadline before a safe retry",async(context)=>{
    let now=start;
    const original=pair("first",now);
    const next=pair("next");
    const retryAt=start+1200;
    const refresh=context.mock.fn(async()=>next);
    refresh.mock.mockImplementationOnce(async()=>{
        throw Object.assign(new Error("internal synthetic failure"),{
            phase:"beforeDispatch",outcomeUnknown:false,retryable:true,retryAt,retryAfterMs:2000
        });
    });
    const session=createCredentialSession({refresh,now:()=>now});
    install(session,8,original);
    const first=session.getCredentials();
    assert.equal(session.getCredentials(),first);
    await assert.rejects(first,{code:"refreshFailed",phase:"beforeDispatch",outcomeUnknown:false,retryAt,retryAfterMs:2000,retryable:true});
    now=start+1999;
    await assert.rejects(session.getCredentials(),{code:"cooldown",retryAt:start+2000});
    assert.equal(refresh.mock.callCount(),1);
    now++;
    assert.deepEqual(await session.getCredentials(),{accountId:8,credentials:next});
    assert.equal(refresh.mock.callCount(),2);
});

test("quarantines both tokens after an ambiguous failure and redacts upstream details",async(context)=>{
    const original=pair("first",start+100);
    const refresh=context.mock.fn(async()=>{
        throw Object.assign(new Error(`${original.accessToken} ${original.refreshToken} secret-verifier`),{
            phase:"afterDispatch",outcomeUnknown:true,retryable:true,retryAfterMs:2000
        });
    });
    const session=createCredentialSession({refresh,now:()=>start});
    install(session,8,original);
    await assert.rejects(session.getCredentials(),(error)=>{
        assert.equal(error.code,"rotationUncertain");
        assert.equal(error.phase,"afterDispatch");
        assert.equal(error.outcomeUnknown,true);
        assert.equal(error.retryAfterMs,2000);
        assert.doesNotMatch(`${error.stack} ${JSON.stringify(error)}`,/gh[ur]_|secret-verifier/);
        assert.equal(error.cause,undefined);
        return true;
    });
    assert.throws(()=>install(session,8,original),{message:/fresh GitHub credentials/});
    await assert.rejects(session.getCredentials(),{code:"reauthorizationRequired",reauthorizationRequired:true});
    assert.equal(refresh.mock.callCount(),1);
});

test("requires a new verified session after expiry or a definitive refresh grant rejection",async(context)=>{
    const refresh=context.mock.fn(async()=>{
        throw Object.assign(new Error("synthetic rejected grant"),{outcomeUnknown:false,reauthorizationRequired:true});
    });
    const session=createCredentialSession({refresh,now:()=>start});
    install(session,7,pair("expired",start-100,start));
    await assert.rejects(session.getCredentials(),{code:"refreshExpired"});
    assert.equal(refresh.mock.callCount(),0);
    install(session,7,pair("first",start));
    await assert.rejects(session.getCredentials(),{code:"reauthorizationRequired"});
    await assert.rejects(session.getCredentials(),{code:"reauthorizationRequired"});
    assert.equal(refresh.mock.callCount(),1);
    const reauthorized=pair("second");
    install(session,7,reauthorized);
    assert.deepEqual(await session.getCredentials(),{accountId:7,credentials:reauthorized});
});

test("checks refresh expiration again immediately before dispatch",async(context)=>{
    let now=start;
    const refresh=context.mock.fn(async()=>pair("next"));
    const session=createCredentialSession({refresh,now:()=>now});
    install(session,7,pair("first",start,start+1));
    const inFlight=session.getCredentials();
    now++;
    await assert.rejects(inFlight,{code:"refreshExpired",phase:"beforeDispatch",outcomeUnknown:false});
    await assert.rejects(session.getCredentials(),{code:"reauthorizationRequired"});
    assert.equal(refresh.mock.callCount(),0);
});

test("blocks further dispatch after a definite non-retryable refresh error",async(context)=>{
    const refresh=context.mock.fn(async()=>{
        throw Object.assign(new Error("synthetic application credential failure"),{
            phase:"afterDispatch",outcomeUnknown:false,retryable:false
        });
    });
    const session=createCredentialSession({refresh,now:()=>start});
    install(session,3,pair("first",start));
    await assert.rejects(session.getCredentials(),{code:"refreshFailed",retryable:false});
    await assert.rejects(session.getCredentials(),{code:"refreshFailed"});
    assert.equal(refresh.mock.callCount(),1);
});

test("does not install incomplete, reused, or expired rotation results",async(context)=>{
    const original=pair("first",start);
    const next=pair("next");
    const unreadable={get accessToken(){throw new Error("unreadable synthetic response");}};
    for(const result of [null,{accessToken:next.accessToken},{...next,refreshToken:original.refreshToken},
        {...next,accessToken:original.accessToken},{...next,expiresAt:start},unreadable]){
        const refresh=context.mock.fn(async()=>result);
        const session=createCredentialSession({refresh,now:()=>start});
        install(session,8,original);
        await assert.rejects(session.getCredentials(),{code:"rotationUncertain",reauthorizationRequired:true});
        await assert.rejects(session.getCredentials(),{code:"reauthorizationRequired"});
        assert.equal(refresh.mock.callCount(),1);
    }
});

test("rejects an otherwise complete rotation containing a token retired in an earlier generation",async(context)=>{
    let now=start;
    const original=pair("first",start);
    const next=pair("next");
    const refresh=context.mock.fn(async()=>({...pair("third",start+180000),refreshToken:original.refreshToken}));
    refresh.mock.mockImplementationOnce(async()=>next);
    const session=createCredentialSession({refresh,now:()=>now});
    install(session,8,original);
    assert.deepEqual(await session.getCredentials(),{accountId:8,credentials:next});
    now=next.expiresAt;
    await assert.rejects(session.getCredentials(),{code:"rotationUncertain",reauthorizationRequired:true});
    await assert.rejects(session.getCredentials(),{code:"reauthorizationRequired"});
    assert.equal(refresh.mock.callCount(),2);
});

test("disconnecting during a refresh prevents the result from restoring a session",async()=>{
    const started=Promise.withResolvers();
    const response=Promise.withResolvers();
    const session=createCredentialSession({refresh:()=>{
        started.resolve();
        return response.promise;
    },now:()=>start});
    await assert.rejects(session.getCredentials(),{code:"missingCredentials"});
    const first=pair("first",start);
    install(session,42,first);
    const refresh=session.getCredentials();
    await started.promise;
    session.disconnect();
    assert.throws(()=>install(session,42,first),{message:/fresh GitHub credentials/});
    assert.throws(()=>install(session,9,{...pair("mixed"),accessToken:first.accessToken}),{message:/fresh GitHub credentials/});
    response.resolve(pair("second"));
    await assert.rejects(refresh,{code:"staleSession"});
    assert.throws(()=>install(session,42,first),{message:/fresh GitHub credentials/});
    await assert.rejects(session.getCredentials(),{code:"disconnected"});
});

for(const accountId of [21,22]){
    test(`keeps newer credentials when a pending refresh settles after replacement by account ${accountId}`,async(context)=>{
        const response=Promise.withResolvers();
        const started=Promise.withResolvers();
        const currentPair=pair("newer",start);
        const rotated=pair("newer_rotated");
        const refresh=context.mock.fn(async()=>rotated);
        refresh.mock.mockImplementationOnce(()=>{
            started.resolve();
            return response.promise;
        });
        const session=createCredentialSession({refresh,now:()=>start});
        install(session,21,pair("old",start));
        const stale=session.getCredentials();
        await started.promise;
        install(session,accountId,currentPair);
        const current=session.getCredentials();
        assert.notEqual(stale,current);
        const result=await current;
        assert.deepEqual(result,{accountId,credentials:rotated});
        response.resolve(pair("old_rotated"));
        await assert.rejects(stale,{code:"staleSession"});
        assert.equal(await session.getCredentials(),result);
        assert.deepEqual(refresh.mock.calls[1].arguments,[currentPair]);
    });
}

test("does not let a stale failure quarantine a replacement or another authentication context",async(context)=>{
    const response=Promise.withResolvers();
    const refresh=context.mock.fn(()=>response.promise);
    const otherRefresh=context.mock.fn(async()=>pair("other_rotated"));
    const first=createCredentialSession({refresh,now:()=>start});
    const other=createCredentialSession({refresh:otherRefresh,now:()=>start});
    install(first,9,pair("first",start));
    install(other,9,pair("other",start));
    const stale=first.getCredentials();
    const independent=other.getCredentials();
    await Promise.resolve();
    install(first,7,pair("replacement"));
    response.reject(new Error("synthetic ambiguous error"));
    await assert.rejects(stale,{code:"staleSession"});
    assert.deepEqual(await independent,{accountId:9,credentials:pair("other_rotated")});
    assert.deepEqual(await first.getCredentials(),{accountId:7,credentials:pair("replacement")});
    assert.equal(refresh.mock.callCount(),1);
    assert.equal(otherRefresh.mock.callCount(),1);
});
