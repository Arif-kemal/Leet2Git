//chrome injects this function into the activated tab's isolated world
export function observeLeetCodePage(problemSlug,sessionId,attachedPath){
    const previous=globalThis.leet2gitSubmissionObserver;
    if(!sessionId){
        previous?.stop(true);
        return true;
    }
    if(previous?.sessionId===sessionId){
        return true;
    }
    previous?.stop();
    const read=globalThis.leet2gitReadSubmissionPage;
    const prefix=`/problems/${problemSlug}`;
    const initialPath=location.pathname;
    if(!read || location.origin!=="https://leetcode.com" ||
        (initialPath!==prefix && !initialPath.startsWith(`${prefix}/`))){
        return false;
    }
    const controller=new AbortController();
    const {signal}=controller;
    const ignored='#leet2git-page-capture, .monaco-editor, .cm-editor, .ace_editor, textarea, [contenteditable]';
    let frame,signature,busy=false,dirty=false,changedPath=attachedPath!==undefined && attachedPath!==initialPath;
    let badge={active:true,count:0};

    function refresh(state){
        badge=state;
        globalThis.leet2gitCaptureIndicator?.refresh(state);
    }

    function stop(showStopped=false){
        controller.abort();
        observer.disconnect();
        if(frame!==undefined){
            cancelAnimationFrame(frame);
        }
        delete globalThis.leet2gitSubmissionObserver;
        if(showStopped){
            refresh({...badge,active:false,review:false,note:"Capture session stopped.",attention:undefined});
        }
    }

    async function scan(action){
        const path=location.pathname;
        const view=path.slice(prefix.length);
        if(path!==prefix && !path.startsWith(`${prefix}/`)){
            stop();
            await chrome.runtime.sendMessage({type:"capture.liveSession",action:"leave",sessionId}).catch(()=>{});
            return;
        }
        changedPath||=path!==initialPath;
        const submissionId=view.match(/^\/submissions\/([1-9]\d*)\/?$/)?.[1];
        const supported=submissionId || /^\/?(?:description\/?|submissions\/?)?$/.test(view);
        if(!supported && action==="observe"){
            return;
        }
        //after a same-document navigation, the previous result can still be on screen
        const readout=supported?read(path,problemSlug,submissionId,{observe:true,requirePanelId:changedPath}):
            {message:"Open Description or a completed submission to inspect capture details.",diagnostics:{}};
        const current=JSON.stringify([path,readout]);
        if(action==="observe" && signature===current){
            return;
        }
        signature=current;
        const response=await chrome.runtime.sendMessage({type:"capture.liveSession",action,sessionId,readout}).catch(()=>undefined);
        if(signal.aborted || location.pathname!==path){
            return;
        }
        if(response?.active===false){
            stop(true);
        }else if(response?.badge){
            refresh(response.badge);
        }else if(!response){
            signature=undefined;
        }
    }

    function schedule(){
        if(signal.aborted || document.hidden){
            return;
        }
        if(busy){
            dirty=true;
        }else{
            frame??=requestAnimationFrame(async()=>{
                frame=undefined;
                busy=true;
                try{
                    await scan("observe");
                }finally{
                    busy=false;
                    if(dirty){
                        dirty=false;
                        schedule();
                    }
                }
            });
        }
    }

    const observer=new MutationObserver((records)=>{
        if(records.some(({target})=>!(target.nodeType===1?target:target.parentElement)?.closest(ignored))){
            schedule();
        }
    });
    observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,
        attributeFilter:["class","style","hidden","aria-hidden","datetime","href","data-submission-id","data-e2e-locator"]});
    globalThis.navigation?.addEventListener("currententrychange",()=>{
        changedPath||=location.pathname!==initialPath;
        if(location.pathname!==prefix && !location.pathname.startsWith(`${prefix}/`)){
            void scan("observe");
        }else{
            schedule();
        }
    },{signal});
    document.addEventListener("visibilitychange",schedule,{signal});
    globalThis.addEventListener("pagehide",()=>stop(true),{signal});
    globalThis.leet2gitSubmissionObserver={sessionId,stop,details:()=>scan("details")};
    schedule();
    return true;
}
