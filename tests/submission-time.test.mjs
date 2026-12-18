import assert from "node:assert/strict";
import {after,before,test} from "node:test";
import {readSubmissionTime} from "../src/capture/submission-time.js";

const originalZone=process.env.TZ;
before(()=>{process.env.TZ="America/New_York";});
after(()=>{
    if(originalZone===undefined){
        delete process.env.TZ;
    }else{
        process.env.TZ=originalZone;
    }
});

test("infers the browser offset at the submission date in winter and summer",()=>{
    assert.deepEqual(readSubmissionTime("Dec 18, 2026 14:43"),{timestamp:"2026-12-18T19:43:00.000Z",timeZoneInferred:true});
    assert.deepEqual(readSubmissionTime("Jul 18, 2026 14:43","2026-07-18T14:43"),
        {timestamp:"2026-07-18T18:43:00.000Z",timeZoneInferred:true});
});

test("prefers an explicit zone in the display or machine-readable time",()=>{
    assert.deepEqual(readSubmissionTime("Dec 18, 2026 14:43 +0300"),{timestamp:"2026-12-18T11:43:00.000Z",timeZoneInferred:false});
    assert.deepEqual(readSubmissionTime("Dec 18, 2026 14:43","2026-12-18T14:43:21+03:00"),
        {timestamp:"2026-12-18T11:43:21.000Z",timeZoneInferred:false});
    assert.deepEqual(readSubmissionTime("Dec 18, 2026 14:43 UTC","2026-12-18T14:43"),
        {timestamp:"2026-12-18T14:43:00.000Z",timeZoneInferred:false});
    assert.throws(()=>readSubmissionTime("Dec 18, 2026 14:43 UTC","2026-12-18T14:43:00+03:00"),/two different times/);
});

test("uses the earlier instant in a repeated hour and identifies a skipped clock time",()=>{
    assert.deepEqual(readSubmissionTime("Nov 1, 2026 01:30"),{timestamp:"2026-11-01T05:30:00.000Z",timeZoneInferred:true});
    assert.throws(()=>readSubmissionTime("Mar 8, 2026 02:30"),/clock change gap/);
    assert.deepEqual(readSubmissionTime("Mar 8, 2026 02:30 -05:00"),{timestamp:"2026-03-08T07:30:00.000Z",timeZoneInferred:false});
});

test("reports invalid displayed and machine-readable times separately",()=>{
    assert.throws(()=>readSubmissionTime("Feb 29, 2026 14:43"),/valid submission date and time/);
    assert.throws(()=>readSubmissionTime("4 minutes ago"),/valid submission date and time/);
    assert.throws(()=>readSubmissionTime("Dec 18, 2026 14:43","2026-12-18T14:43+24:00"),/machine-readable submission time is invalid/);
});
