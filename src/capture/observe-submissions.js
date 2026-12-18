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
    const captured=new Map();
    let frame,signature,busy=false,dirty=false,lastAttempt,lastBlock;
    let cycle={path:initialPath,uncertain:attachedPath!==undefined && attachedPath!==initialPath};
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

    function routeId(path){
        return path.slice(prefix.length).match(/^\/submissions\/([1-9]\d*)\/?$/)?.[1];
    }

    function changePath(path,observed){
        if(path===cycle.path){
            return;
        }
        //overlapping navigations can deliver the earlier result under the later URL
        const previousId=routeId(cycle.path);
        const unfinished=previousId && !captured.has(previousId);
        const uncertain=!observed || !!unfinished && !cycle.submitted && !cycle.completed;
        cycle={path,uncertain,judging:!unfinished && cycle.judging,codeChanged:!unfinished && cycle.codeChanged};
    }

    function checkResult(attempt,block,panelId,diagnostics){
        const {submissionId,code,status,language,submittedAt}=attempt;
        const known=captured.get(submissionId);
        const matches=(saved)=>saved.code===code && saved.status===status && saved.language===language &&
            saved.submittedAt===submittedAt && saved.dateTime===attempt.dateTime;
        if(known){
            //the next result may render before its URL arrives
            if(!matches(known)){
                return "Waiting for the submission ID to match the new result.";
            }
            lastAttempt=known;
            lastBlock=block;
            return;
        }
        if(cycle.uncertain && !panelId && !cycle.judging){
            return "Waiting for a matching panel ID after overlapping navigation.";
        }
        if(lastAttempt){
            const sameCode=code===lastAttempt.code;
            const sameVerdict=status===lastAttempt.status && language===lastAttempt.language;
            const sameTime=submittedAt===lastAttempt.submittedAt && attempt.dateTime===lastAttempt.dateTime;
            //the verdict and submitted code can update in separate renders
            if(sameCode && (!sameVerdict || (block===lastBlock && !cycle.codeChanged))){
                diagnostics.code="Incomplete (previous submitted code is still visible)";
                return "Waiting for the submitted code to refresh.";
            }
            if(!panelId && !cycle.judging && ((sameVerdict && sameTime) || [...captured.values()].some(matches))){
                return "Waiting for a distinct result or a matching panel ID.";
            }
        }
        if(captured.size===32){
            captured.delete(captured.keys().next().value);
        }
        captured.set(submissionId,attempt);
        lastAttempt=attempt;
        lastBlock=block;
        cycle={path:location.pathname};
    }

    async function scan(action){
        const path=location.pathname;
        const view=path.slice(prefix.length);
        if(path!==prefix && !path.startsWith(`${prefix}/`)){
            stop();
            await chrome.runtime.sendMessage({type:"capture.liveSession",action:"leave",sessionId}).catch(()=>{});
            return;
        }
        const submissionId=routeId(path);
        const supported=submissionId || /^\/?(?:description\/?|submissions\/?)?$/.test(view);
        if(!supported && action==="observe"){
            return;
        }
        changePath(path,false);
        const readout=supported?read(path,problemSlug,submissionId,{observe:true,cycle,checkResult}):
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
        if(lastBlock && records.some(({type,target})=>type!=="attributes" && lastBlock.contains?.(target))){
            cycle.codeChanged=true;
        }
        if(records.some(({target})=>!(target.nodeType===1?target:target.parentElement)?.closest(ignored))){
            schedule();
        }
    });
    observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,
        attributeFilter:["class","style","hidden","aria-hidden","datetime","href","data-submission-id","data-e2e-locator"]});
    globalThis.navigation?.addEventListener("currententrychange",()=>{
        if(location.pathname!==prefix && !location.pathname.startsWith(`${prefix}/`)){
            void scan("observe");
        }else{
            changePath(location.pathname,true);
            schedule();
        }
    },{signal});
    document.addEventListener("click",(event)=>{
        if(event.isTrusted && event.target.closest?.('[data-e2e-locator="console-submit-button"], [data-cy="submit-code-btn"]')){
            cycle={path:location.pathname,submitted:true};
        }
    },{signal,capture:true});
    document.addEventListener("visibilitychange",schedule,{signal});
    globalThis.addEventListener("pagehide",()=>stop(true),{signal});
    globalThis.leet2gitSubmissionObserver={sessionId,stop,details:()=>scan("details")};
    schedule();
    return true;
}
