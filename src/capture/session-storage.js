const encoder=new TextEncoder();

export function createSessionStorage(storageKey,{getStorage=()=>chrome.storage.session,maxBytes=512*1024,maxAttempts=32,
    countAttempts=(session)=>session.snapshots.length}={}){
    let pending=Promise.resolve();

    function update(tabId,change){
        //serialize snapshot writes and tab cleanup around the saved state
        const operation=pending.then(async()=>{
            const storage=getStorage();
            const sessions=(await storage.get(storageKey))[storageKey]??{};
            const previous=sessions[tabId];
            const {session,outcome}=await change(previous,sessions);
            if(session!==previous){
                if(session){
                    sessions[tabId]=session;
                    if(countAttempts(session)>maxAttempts || encoder.encode(JSON.stringify(sessions)).length>maxBytes){
                        return {session:previous,outcome:"limit"};
                    }
                }else{
                    delete sessions[tabId];
                }
                try{
                    if(Object.keys(sessions).length){
                        await storage.set({[storageKey]:sessions});
                    }else{
                        await storage.remove(storageKey);
                    }
                }catch{
                    return {session:previous,outcome:"storageError"};
                }
            }
            return {session,outcome};
        });
        pending=operation.then(()=>{},()=>{});
        return operation;
    }

    return {update,close:(tabId)=>update(tabId,()=>({}))};
}
