import {createCaptureSession} from "./capture-session.js";
import {createSessionStorage} from "./session-storage.js";

export function createFixtureSessionStore({tabIsOpen=async(tabId)=>!!await chrome.tabs.get(tabId).catch(()=>undefined),...options}={}){
    const storage=createSessionStorage("captureFixtureSessions",options);

    async function update(tabId,action,observation){
        const {session,outcome}=await storage.update(tabId,async(saved)=>{
            if(action==="restore"){
                return {session:saved};
            }
            const {problemSlug}=observation;
            const current=createCaptureSession(saved);
            if(action==="toggle"){
                if(saved?.problemSlug!==problemSlug && !await tabIsOpen(tabId)){
                    return {session:saved,outcome:"tabClosed"};
                }
                current.toggle(problemSlug);
            }
            const outcome=current.observe(observation);
            if(action==="toggle" || outcome==="captured" || outcome==="problemChanged"){
                const {active,snapshots}=current.status();
                return {session:active?{problemSlug,snapshots}:undefined,outcome};
            }
            return {session:saved,outcome};
        });
        const status={active:!!session,problemSlug:session?.problemSlug,snapshots:session?.snapshots??[]};
        return action==="restore"?status:{...status,outcome};
    }

    return {update,close:storage.close};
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
    sessions.update(sender.tab.id,action,observation).then(sendResponse,()=>sendResponse({outcome:"storageError"}));
    return true;
}
