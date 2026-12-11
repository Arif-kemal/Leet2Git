import {GitHubAuthError} from "../github/auth.js";

export const maxSyncAttempts=4;
const firstRetryDelay=60000;
const blockedCodes=new Map([
    ["branchProtected","branchProtected"],["branchChanged","branchChanged"],
    ["fileConflict","fileConflict"],["invalidManagedMetadata","fileConflict"],
    ["initialCommitRequired","initialCommitRequired"],["repositoryChanged","repositoryAccess"],
    ["submissionConflict","invalidData"],["invalidResponse","invalidData"],
    ["unsupportedObjectId","invalidData"],["incompleteTree","invalidData"]
]);

export function classifySyncFailure(error){
    const {status,code,retryAfterMs,retryAt}=error??{};
    const timing={...(Number.isSafeInteger(retryAfterMs) && retryAfterMs>=0?{retryAfterMs}:{}),
        ...(Number.isSafeInteger(retryAt) && retryAt>=0?{retryAt}:{})};
    if(error?.outcomeUnknown===true){
        return {state:"uncertain",failure:"uncertain",...timing};
    }
    let failure;
    if(error?.rateLimited===true || status===429){
        failure="rateLimit";
    }else if(code==="network"){
        failure="network";
    }else if(status===408 || (Number.isInteger(status) && status>=500 && status<600)){
        failure="temporaryGitHub";
    }
    if(failure){
        return {state:"retry",failure,...timing};
    }

    failure=blockedCodes.get(code);
    if(!failure){
        if(status===401 || error instanceof GitHubAuthError){
            failure="authentication";
        }else if([403,404,451].includes(status)){
            failure="repositoryAccess";
        }else if(error instanceof TypeError || [400,409,422].includes(status)){
            failure="invalidData";
        }
    }
    return {state:"blocked",failure:failure??"unknown"};
}

export function retryDeadline(classification,attempts,now=Date.now()){
    if(classification.state!=="retry" || !Number.isSafeInteger(attempts) || attempts<1 || attempts>=maxSyncAttempts){
        return;
    }
    const delay=firstRetryDelay*2**(attempts-1);
    const after=now+classification.retryAfterMs;
    const reset=classification.retryAt;
    //wait for both the local backoff and the applicable GitHub deadline
    return Math.max(now+delay,Number.isSafeInteger(after)?after:0,Number.isSafeInteger(reset)?reset:0);
}
