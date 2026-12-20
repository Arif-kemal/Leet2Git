import {GitHubAuthError,getGitHubUser} from "../github/auth.js";
import {isVisibility,listWritableRepositories} from "../github/repositories.js";
import {synchronizeManagedSubmission,verifyReferenceUpdate} from "../github/synchronization.js";
import {clearPendingReferenceUpdate,readReadmeIndexSetting,savePendingReferenceUpdate,saveReadmeIndexSetting} from "../storage/storage.js";

function repositoryName(repository){
    const {owner,name}=repository??{};
    if(typeof owner==="string" && owner && typeof name==="string" && name){
        return `${owner}/${name}`.toLowerCase();
    }
}

export function sameQueueDestination(entry,scope){
    return sameRepository(entry,scope) && isVisibility(entry.repository.visibility) &&
        entry.repository.visibility===scope.repository.visibility;
}

export function sameRepository(entry,scope){
    const {accountId,repository}=entry??{};
    const name=repositoryName(repository);
    return !!name && Number.isSafeInteger(accountId) && accountId>0 && Number.isSafeInteger(repository.id) && repository.id>0 &&
        !!scope?.repository && accountId===scope.accountId && repository.id===scope.repository.id &&
        name===repositoryName(scope.repository);
}

function syncError(code,message){
    return Object.assign(new Error(message),{code});
}

function storageError(){
    return syncError("storage","Leet2Git could not save or check the synchronization state.");
}

function indexApprovalId(setting){
    const id=setting?.approvalId;
    return typeof id==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)?id:undefined;
}

export async function settleIndexState(repositoryId,{branch,commitSha,indexState}){
    if(!indexState){
        return;
    }
    const {accountId,approvalId,verified}=indexState;
    try{
        const setting=await readReadmeIndexSetting(accountId,repositoryId);
        //a recovered write must not use up a newer approval or re-enable indexing
        if(setting && indexApprovalId(setting)===approvalId && (verified || approvalId)){
            const verifiedHead=verified?{branch,sha:commitSha}:setting.verifiedHead;
            await saveReadmeIndexSetting(accountId,repositoryId,verifiedHead?{enabled:true,verifiedHead}:{enabled:true});
        }
    }catch{
        throw storageError();
    }
}

function commitResult(commitSha,{indexUpdated,indexWarning},verifiedPrevious=false){
    return {status:"synced",commitSha,...(verifiedPrevious?{verifiedPrevious:true}:{}),
        ...(indexUpdated?{indexUpdated:true}:{}),...(indexWarning?{indexWarning}:{})};
}

export async function synchronizeQueuedSubmission({entry,pending,session,objectCache,checkDestination,onUnauthorized}){
    const {accountId,repository:{id:repositoryId},submission}=entry;
    let recorded;
    async function checkScope(){
        try{
            await checkDestination();
        }catch(error){
            if(error instanceof GitHubAuthError || ["authentication","destinationChanged","repositoryAccess","visibilityChanged","storage"].includes(error?.code)){
                throw error;
            }
            throw storageError();
        }
    }
    try{
        if(session?.user?.id!==accountId){
            throw syncError("authentication","Connect the original GitHub account before synchronizing this entry.");
        }
        const {accessToken}=session;
        const user=await getGitHubUser(accessToken);
        if(user.id!==accountId){
            throw Object.assign(syncError("authentication","The authenticated GitHub account changed before synchronization."),{status:401});
        }
        const repositories=await listWritableRepositories(accessToken);
        const repository=repositories.find(({id})=>id===repositoryId);
        await checkScope();
        if(!sameRepository(entry,{accountId,repository})){
            throw syncError("repositoryAccess","GitHub App write access to the original repository is required.");
        }
        if(pending!==undefined){
            const previous=await verifyReferenceUpdate({accessToken,repository,pending});
            await checkScope();
            return previous.state==="synced"?commitResult(previous.commitSha,pending,true):{status:"notPublished"};
        }

        //a pending reference check only reads GitHub, a new upload needs the approved audience
        if(!sameQueueDestination(entry,{accountId,repository})){
            throw syncError("visibilityChanged","Review the repository visibility before syncing.");
        }
        let indexSetting;
        try{
            indexSetting=await readReadmeIndexSetting(accountId,repositoryId);
        }catch{
            throw storageError();
        }
        const approvalId=indexApprovalId(indexSetting);
        const result=await synchronizeManagedSubmission({
            accessToken,repository,submission,objectCache:objectCache?.scope(accountId,repositoryId),
            commitMessage:`Sync ${submission.isSample?"sample ":""}${submission.problemTitle} (${submission.language}, ${submission.status})`,
            readmeIndex:indexSetting?{allowInitialize:!!approvalId,verifiedHead:indexSetting.verifiedHead}:undefined,
            beforeWrite:checkScope,
            recordReferenceUpdate:async(update)=>{
                //save the expected commit before the branch update can leave this browser
                const indexState=update.indexReady && indexSetting?{accountId,approvalId,verified:update.indexVerified===true}:undefined;
                const marker={...update,queueId:entry.id,accountId,indexState};
                try{
                    await savePendingReferenceUpdate(repositoryId,marker);
                }catch{
                    throw storageError();
                }
                recorded=marker;
            }
        });
        return result.state==="synced"?{...commitResult(result.commitSha,result),pending:recorded}:{status:"unchanged"};
    }catch(error){
        if(error.status===401){
            try{
                await onUnauthorized?.(error);
            }catch{
                //keep the authentication failure even if the local session could not be cleared
            }
        }
        if(recorded && !error.outcomeUnknown){
            try{
                await clearPendingReferenceUpdate(repositoryId);
            }catch{
                throw Object.assign(storageError(),{outcomeUnknown:true});
            }
        }
        throw error;
    }
}
