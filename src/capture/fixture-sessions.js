import {createCaptureSession} from "./capture-session.js";

const storageKey="captureFixtureSessions";
const encoder=new TextEncoder();
const storageError="storageError";

export function createFixtureSessionStore({getStorage=()=>chrome.storage.session,maxBytes=512*1024,maxAttempts=32,
    tabIsOpen=async(tabId)=>!!await chrome.tabs.get(tabId).catch(()=>undefined)}={}){
    let pending=Promise.resolve();

    function run(work){
        //serialize fixture requests and tab cleanup around the saved state
        const operation=pending.then(async()=>{
            const storage=getStorage();
            const saved=(await storage.get(storageKey))[storageKey]??{};
            return work(storage,saved);
        });
        pending=operation.then(()=>{},()=>{});
        return operation;
    }

    function save(storage,sessions){
        return Object.keys(sessions).length?storage.set({[storageKey]:sessions}):storage.remove(storageKey);
    }

    function update(tabId,action,observation){
        return run(async(storage,sessions)=>{
            const saved=sessions[tabId];
            const session=createCaptureSession(saved);
            const prior={...session.status(),problemSlug:saved?.problemSlug};
            if(action==="restore"){
                return prior;
            }
            const {problemSlug}=observation;
            if(action==="toggle"){
                if(saved?.problemSlug!==problemSlug && !await tabIsOpen(tabId)){
                    return {...prior,outcome:"tabClosed"};
                }
                session.toggle(problemSlug);
            }
            const outcome=session.observe(observation);
            const status=session.status();
            if(action==="toggle" || outcome==="captured" || outcome==="problemChanged"){
                if(status.active){
                    sessions[tabId]={problemSlug,snapshots:status.snapshots};
                    if(status.snapshots.length>maxAttempts || encoder.encode(JSON.stringify(sessions)).length>maxBytes){
                        return {...prior,outcome:"limit"};
                    }
                }else{
                    delete sessions[tabId];
                }
                try{
                    await save(storage,sessions);
                }catch{
                    return {...prior,outcome:storageError};
                }
            }
            return {...status,problemSlug,outcome};
        });
    }

    function close(tabId){
        return run(async(storage,sessions)=>{
            if(Object.hasOwn(sessions,tabId)){
                delete sessions[tabId];
                await save(storage,sessions);
            }
        });
    }

    return {update,close};
}

const sessions=createFixtureSessionStore();
export const closeFixtureSession=sessions.close;

export function handleFixtureSession(message,sender,sendResponse){
    if(message?.type!=="capture.fixtureSession" || sender.id!==chrome.runtime.id ||
        sender.url!==chrome.runtime.getURL("dev/capture-session.html") || sender.frameId>0 ||
        !Number.isInteger(sender.tab?.id) || sender.tab.id<0){
        return false;
    }
    const {action,observation}=message;
    if(action!=="restore" && (!["observe","toggle"].includes(action) || typeof observation?.problemSlug!=="string" ||
        !/^[a-z0-9-]{1,128}$/.test(observation.problemSlug) || typeof observation.resultVisible!=="boolean")){
        return false;
    }
    sessions.update(sender.tab.id,action,observation).then(sendResponse,()=>sendResponse({outcome:storageError}));
    return true;
}
