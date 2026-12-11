import {readStatistics,recordStatistics,sameStatisticsSubmission,statisticsObservation,statisticsScope} from "../storage/statistics.js";

const pendingKey="statisticsPending";
const pendingLimit=128;
const storageWarning="Local statistics could not save this observation.";
const bufferWarning="The local statistics buffer is full. A submission was skipped.";
const limitWarning="Local statistics reached the storage limit. New submissions may be missing.";
const conflictWarning="Local statistics skipped a submission with conflicting metadata.";
const preferenceKey=(scope)=>`statisticsEnabled:${scope}`;
const warningKey=(scope)=>`statisticsWarning:${scope}`;
const identity=({scope,submission})=>`${scope}/${submission.submissionId}`;

export function createStatisticsRecorder({localStorage=()=>chrome.storage.local,record=recordStatistics,read=readStatistics}={}){
    let localWork=Promise.resolve();
    let recovery;
    let recoveryRequested=false;

    function updateLocal(work){
        const operation=localWork.then(work);
        localWork=operation.catch(()=>{});
        return operation;
    }

    async function get(key){
        return (await localStorage().get(key))[key];
    }

    async function pendingObservations(){
        const saved=await get(pendingKey);
        if(saved===undefined){
            return [];
        }
        if(saved?.version!==1 || !Array.isArray(saved.observations) || saved.observations.length>pendingLimit){
            throw new Error("The local statistics buffer is invalid.");
        }
        return saved.observations;
    }

    function savePending(observations,warnings){
        return localStorage().set({[pendingKey]:{version:1,observations},...warnings});
    }

    async function drain(){
        const pending=await pendingObservations();
        const processed=new Set();
        const warnings={};
        for(const observation of pending){
            let result;
            try{
                result=await record(observation);
            }catch{
                //keep this observation and later ones available for a subsequent recovery event
                break;
            }
            if(result==="limit" || result==="conflict"){
                warnings[warningKey(observation.scope)]=result==="limit"?limitWarning:conflictWarning;
            }
            processed.add(identity(observation));
        }
        if(processed.size){
            //remove observations only after IndexedDB confirms the corresponding transaction
            await updateLocal(async()=>{
                const current=await pendingObservations();
                await savePending(current.filter((observation)=>!processed.has(identity(observation))),warnings);
            });
        }
    }

    function recover(){
        recoveryRequested=true;
        recovery??=Promise.resolve().then(async()=>{
            try{
                while(recoveryRequested){
                    recoveryRequested=false;
                    await drain();
                }
            }finally{
                recovery=undefined;
            }
        });
        return recovery;
    }

    async function enabled(accountId,isSample){
        return await get(preferenceKey(statisticsScope(accountId,isSample)))===true;
    }

    function setEnabled(accountId,isSample,value){
        const key=preferenceKey(statisticsScope(accountId,isSample));
        return updateLocal(()=>localStorage().set({[key]:value===true}));
    }

    async function observe(accountId,input){
        try{
            const staged=await updateLocal(async()=>{
                if(!await enabled(accountId,input.isSample)){
                    return;
                }
                const observation=statisticsObservation(accountId,input);
                const pending=await pendingObservations();
                const duplicate=pending.find((item)=>identity(item)===identity(observation));
                if(duplicate && sameStatisticsSubmission(duplicate.submission,observation.submission)){
                    return {};
                }
                const warning=duplicate?conflictWarning:pending.length>=pendingLimit?bufferWarning:undefined;
                if(warning){
                    await localStorage().set({[warningKey(observation.scope)]:warning});
                    return {warning};
                }
                await savePending([...pending,observation]);
                return {};
            });
            if(staged){
                void recover().catch(()=>{});
            }
            return staged?.warning;
        }catch{
            return storageWarning;
        }
    }

    async function snapshot(accountId,isSample){
        const scope=statisticsScope(accountId,isSample);
        await recover().catch(()=>{});
        const [pending,warning,collecting]=await Promise.all([pendingObservations(),get(warningKey(scope)),enabled(accountId,isSample)]);
        const waiting=pending.filter((observation)=>observation.scope===scope).length;
        const data=await read(scope).catch(()=>undefined);
        return {collecting,waiting,warning,data,...(!data?{message:"Local statistics storage is unavailable."}:{})};
    }

    return {enabled,setEnabled,observe,recover,snapshot};
}
