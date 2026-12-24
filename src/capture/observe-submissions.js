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
    let frame,signature,busy=false,dirty=false,lastAttempt,lastBlock,lastVerdict;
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
        const submitted=!!cycle.submitClick && !!routeId(path);
        const uncertain=!observed || (!!unfinished && !submitted);
        const carry=submitted || (!unfinished && !cycle.uncertain && !cycle.submitted);
        cycle={path,uncertain,submitted,previousId,judging:carry && cycle.judging,
            codeChanged:carry && cycle.codeChanged,verdictChanged:carry && cycle.verdictChanged};
    }

    function matches(first,second){
        return first.code===second.code && first.status===second.status && first.language===second.language &&
            first.submittedAt===second.submittedAt && first.dateTime===second.dateTime;
    }

    function checkResult(attempt,block,panelId,diagnostics,verdict){
        const {submissionId,code,status,language,submittedAt}=attempt;
        const known=captured.get(submissionId);
        const codeUpdated=block!==lastBlock || cycle.codeChanged;
        const verdictUpdated=verdict!==lastVerdict || cycle.verdictChanged;
        diagnostics.panelIdentity=panelId?"Matched":"Unavailable";
        diagnostics.codeUpdated=codeUpdated?"Yes":"No";
        diagnostics.verdictUpdated=verdictUpdated?"Yes":"No";
        if(known){
            //the next result may render before its URL arrives
            if(!matches(known,attempt)){
                return "Waiting for the submission ID to match the new result.";
            }
            return;
        }
        const replacedPrevious=cycle.delayed && cycle.delayed.node!==verdict && cycle.delayed.status!==status;
        if(cycle.uncertain && !panelId && !cycle.judging && !replacedPrevious){
            return "Waiting for a matching panel ID after overlapping navigation.";
        }
        if(lastAttempt){
            const sameCode=code===lastAttempt.code;
            const sameVerdict=status===lastAttempt.status && language===lastAttempt.language;
            const sameTime=submittedAt===lastAttempt.submittedAt && attempt.dateTime===lastAttempt.dateTime;
            if(sameCode && (!sameVerdict || !codeUpdated)){
                diagnostics.code="Incomplete (previous submitted code is still visible)";
                return "Waiting for the submitted code to refresh.";
            }
            if(sameVerdict && !verdictUpdated && !sameCode){
                return "Waiting for the verdict to refresh.";
            }
            //a click or a new URL alone cannot establish that both parts were redrawn
            const fresh=codeUpdated && verdictUpdated && (cycle.submitted || (cycle.judging && sameCode));
            if(!panelId && !fresh && ((sameVerdict && sameTime) || [...captured.values()].some(saved=>matches(saved,attempt)))){
                return "Waiting for a distinct result or a matching panel ID.";
            }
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
        const submissionId=routeId(path);
        const supported=submissionId || /^\/?(?:description\/?|submissions\/?)?$/.test(view);
        if(!supported && action==="observe"){
            return;
        }
        changePath(path,false);
        let codeNode,verdictNode;
        function inspect(attempt,block,panelId,diagnostics,verdict){
            codeNode=block;
            verdictNode=verdict;
            return checkResult(attempt,block,panelId,diagnostics,verdict);
        }
        const readout=supported?read(path,problemSlug,submissionId,{observe:true,cycle,checkResult:inspect}):
            {message:"Open Description or a completed submission to inspect capture details.",diagnostics:{}};
        const attempt=readout.attempt;
        if(supported){
            readout.diagnostics.submitObserved=cycle.submitted || cycle.submitClick?"Yes":"No";
            readout.diagnostics.judgingObserved=cycle.judging?"Yes":"No";
            if(readout.attempt && cycle.signals && !cycle.judging && readout.attempt.submissionId===lastAttempt?.submissionId){
                Object.assign(readout.diagnostics,cycle.signals);
            }
        }
        const fresh=attempt && !captured.has(attempt.submissionId);
        //a partial render must not become a permanent entry before the next paint
        if(fresh && (action!=="observe" || !cycle.candidate || cycle.candidate.submissionId!==attempt.submissionId ||
            cycle.viewer!==readout.viewer || !matches(cycle.candidate,attempt))){
            cycle.candidate=attempt;
            cycle.viewer=readout.viewer;
            schedule();
            if(action==="observe"){
                return;
            }
            delete readout.attempt;
            readout.message="Checking the submitted code and verdict.";
        }else if(!attempt){
            cycle.candidate=undefined;
        }
        const current=JSON.stringify([path,readout.attempt?[readout.attempt,readout.problem,readout.viewer]:readout]);
        if(action==="observe" && signature===current){
            if(attempt && !fresh && !cycle.submitClick){
                lastBlock=codeNode;
                lastVerdict=verdictNode;
            }
            return;
        }
        signature=current;
        const observed=cycle;
        const response=await chrome.runtime.sendMessage({type:"capture.liveSession",action,sessionId,readout}).catch(()=>undefined);
        if(signal.aborted || location.pathname!==path || cycle!==observed){
            return;
        }
        if(readout.attempt && response?.active && response.recorded===true){
            if(fresh){
                if(captured.size===32){
                    captured.delete(captured.keys().next().value);
                }
                captured.set(attempt.submissionId,attempt);
                const {panelIdentity,submitObserved,judgingObserved,codeUpdated,verdictUpdated}=readout.diagnostics;
                cycle={path,signals:{panelIdentity,submitObserved,judgingObserved,codeUpdated,verdictUpdated}};
            }
            lastAttempt=attempt;
            lastBlock=codeNode;
            lastVerdict=verdictNode;
        }
        if(response?.recorded===false && readout.attempt){
            signature=undefined;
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
        //a brief judging state may disappear before the scheduled frame
        let changed=false;
        for(const {type,target,removedNodes} of records){
            const element=target.nodeType===1?target:target.parentElement;
            if(element?.closest(ignored)){
                continue;
            }
            changed=true;
            if(type==="attributes"){
                continue;
            }
            if(lastBlock?.contains?.(target)){
                cycle.codeChanged=true;
            }
            const verdict=element===lastVerdict?element:element?.closest?.('[data-e2e-locator="submission-result"]');
            if(!verdict || !verdict.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})){
                continue;
            }
            cycle.verdictChanged=true;
            const pending=/^(judging|pending|running)(\.{3}|…)?$/i;
            if(pending.test(verdict.innerText.trim()) || Array.from(removedNodes??[]).some(node=>
                node.nodeType===3 && pending.test(node.nodeValue.trim()))){
                cycle.judging=true;
            }
        }
        if(changed){
            schedule();
        }
    });
    observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,
        attributeFilter:["class","style","hidden","aria-hidden","datetime","href","id","role","alt","aria-label","aria-labelledby","data-cy","data-submission-id","data-e2e-locator"]});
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
            cycle={path:location.pathname,submitClick:true};
        }
    },{signal,capture:true});
    document.addEventListener("visibilitychange",schedule,{signal});
    globalThis.addEventListener("pagehide",()=>stop(true),{signal});
    globalThis.leet2gitSubmissionObserver={sessionId,stop,details:()=>scan("details")};
    schedule();
    return true;
}
