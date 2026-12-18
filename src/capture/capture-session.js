import {normalizeSubmission} from "../github/submission.js";

function normalizeSample(input){
    const snapshot=normalizeSubmission(input);
    return snapshot.isSample?snapshot:undefined;
}

export function createCaptureSession(saved,normalize=normalizeSample,canRefresh){
    let session=saved?{problemSlug:saved.problemSlug,
        snapshots:new Map(saved.snapshots.map((snapshot)=>[snapshot.submissionId,Object.freeze(snapshot)]))}:undefined;

    function stop(){
        session=undefined;
    }

    function toggle(problemSlug){
        if(session?.problemSlug===problemSlug){
            stop();
        }else{
            session={problemSlug,snapshots:new Map()};
        }
    }

    function observe({problemSlug,resultVisible,candidates=[]}){
        if(!session){
            return "inactive";
        }
        if(session.problemSlug!==problemSlug){
            stop();
            return "problemChanged";
        }
        if(!resultVisible){
            return "hidden";
        }
        if(!Array.isArray(candidates) || !candidates.length){
            return "incomplete";
        }
        if(candidates.length>1){
            return "ambiguous";
        }
        let snapshot;
        try{
            snapshot=normalize(candidates[0]);
        }catch{
            return "incomplete";
        }
        if(!snapshot || snapshot.problemSlug!==problemSlug){
            return "identityMismatch";
        }
        const previous=session.snapshots.get(snapshot.submissionId);
        if(previous){
            if(Object.entries(snapshot).every(([field,value])=>previous[field]===value)){
                return "duplicate";
            }
            if(!canRefresh?.(previous,snapshot)){
                return "conflict";
            }
        }
        session.snapshots.set(snapshot.submissionId,Object.freeze(snapshot));
        return "captured";
    }

    function status(){
        return {active:!!session,snapshots:session?[...session.snapshots.values()]:[]};
    }

    return {toggle,observe,stop,status};
}
