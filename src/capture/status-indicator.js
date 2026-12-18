//chrome injects this function by itself on leetcode
export function mountCaptureIndicator(container,{shortcut="Alt+G",page,state}={}){
    const document=container?.ownerDocument??globalThis.document;
    if(page){
        if(location.origin!=="https://leetcode.com" || location.pathname!==page.path || !document.body){
            return false;
        }
        const existing=globalThis.leet2gitCaptureIndicator;
        if(existing?.problemSlug===page.problemSlug){
            return existing.refresh(state);
        }
        existing?.remove();
        container=document.createElement("div");
        container.id="leet2git-page-capture";
        Object.assign(container.style,{position:"fixed",left:"12px",bottom:"12px",zIndex:"2147483647"});
    }
    const badge=document.createElement(page?"button":"span");
    const label=document.createElement("span");
    const tooltip=document.createElement("span");
    badge.className="leet2git-capture-indicator";
    badge.tabIndex=0;
    label.setAttribute("role","status");
    tooltip.className="leet2git-capture-indicator-tip";
    tooltip.id=`leet2git-capture-tip-${crypto.randomUUID()}`;
    tooltip.setAttribute("role","tooltip");
    badge.setAttribute("aria-describedby",tooltip.id);
    badge.append(label,tooltip);
    container.replaceChildren(badge);

    let panel,list,notice,details,localAttempts,panelMessage;
    function showAttempts(){
        notice.textContent=panelMessage;
        notice.hidden=!panelMessage;
        list.replaceChildren(...localAttempts.map(({submissionId,status,submittedAt})=>{
            const item=document.createElement("li");
            item.textContent=`#${submissionId} · ${status} · ${submittedAt}`;
            return item;
        }));
        list.hidden=!localAttempts.length;
    }

    function setExpanded(expanded){
        badge.setAttribute("aria-expanded",String(expanded));
        panel.hidden=!expanded;
        if(expanded){
            showAttempts();
        }else{
            list.replaceChildren();
            notice.textContent="";
        }
    }
    if(page){
        badge.type="button";
        label.id=`${tooltip.id}-label`;
        badge.setAttribute("aria-labelledby",label.id);
        panel=document.createElement("div");
        panel.id=`${tooltip.id}-attempts`;
        panel.className="leet2git-capture-attempts";
        panel.tabIndex=0;
        panel.setAttribute("role","region");
        panel.setAttribute("aria-label","Captured attempts");
        notice=document.createElement("p");
        list=document.createElement("ul");
        details=document.createElement("button");
        details.type="button";
        details.hidden=true;
        details.addEventListener("click",(event)=>{
            if(event.isTrusted){
                void globalThis.leet2gitSubmissionObserver?.details();
            }
        });
        panel.append(notice,list,details);
        container.append(panel);
        badge.setAttribute("aria-controls",panel.id);
        setExpanded(false);
        badge.addEventListener("click",()=>setExpanded(panel.hidden));
        panel.addEventListener("keydown",dismiss);
    }

    function resetTooltip(){
        delete badge.dataset.dismissed;
    }
    badge.addEventListener("focus",resetTooltip);
    badge.addEventListener("pointerenter",resetTooltip);
    badge.addEventListener("keydown",dismiss);

    function dismiss(event){
        if(event.key==="Escape"){
            if(panel && !panel.hidden){
                setExpanded(false);
                badge.focus();
                event.stopPropagation();
            }
            badge.dataset.dismissed="";
        }
    }

    function update({active,attempts=[],count=attempts.length,pendingDetails=false,attention,note,review=false,
        shortcutAction=page && active===undefined?"capture":active?"stop capture":"start capture"}={}){
        const session=page && active!==undefined;
        badge.dataset.state=page?(active===false?"inactive":pendingDetails?"attention":(active || count)?"active":"inactive"):
            attention?"attention":active?"active":"inactive";
        const activity=session?active?"Active · ":"Stopped · ":"";
        label.textContent=page?(count===null?`Leet2Git · ${activity}unavailable`:`Leet2Git · ${activity}${count} captured`):
            attention?"Capture needs attention":active?"Capture active":"Capture inactive";
        const summary=count===null?"Capture count unavailable":`${count} captured ${count===1?"attempt":"attempts"}`;
        tooltip.textContent=`${summary} · ${shortcut} to ${shortcutAction}${attention || note?` · ${attention??note}`:""}`;
        if(page){
            localAttempts=attempts;
            panelMessage=session?attention??note??(count===0?"No captured attempts.":""):
                pendingDetails?"Problem details pending. Press Alt+G on Description.":
                count===null?attention:count===0?"No captured attempts.":"";
            details.hidden=!active;
            details.textContent=review?"Review GitHub destination":"Capture details";
            if(!panel.hidden){
                showAttempts();
            }
        }
    }

    if(!page){
        update(state);
        return update;
    }

    const controller=new AbortController();
    const {signal}=controller;
    const prefix=`/problems/${page.problemSlug}`;
    const submitSelector='[data-e2e-locator="console-submit-button"], [data-cy="submit-code-btn"]';
    let frame;

    function submitRect(button){
        if(button.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})){
            const rect=button.getBoundingClientRect();
            if(rect.width && rect.height && rect.right>0 && rect.left<innerWidth && rect.top>=0 && rect.bottom<=innerHeight){
                return rect;
            }
        }
    }

    function place(){
        const path=location.pathname;
        if(path!==prefix && !path.startsWith(`${prefix}/`)){
            remove();
            return;
        }
        if(!document.body){
            return;
        }
        if(container.parentNode!==document.body){
            document.body.append(container);
        }
        const submit=Array.from(document.querySelectorAll(submitSelector),submitRect).find(Boolean)??
            Array.from(document.querySelectorAll('button, [role="button"]')).filter((button)=>
                /^submit$/i.test((button.getAttribute("aria-label")||button.textContent).trim())).map(submitRect).find(Boolean);
        const margin=12,gap=6;
        const {width,height}=badge.getBoundingClientRect();
        const anchored=submit && submit.bottom+gap+height<=innerHeight-margin;
        const left=anchored?Math.max(margin,Math.min(submit.right-width,innerWidth-width-margin)):margin;
        const top=anchored?submit.bottom+gap:innerHeight-height-margin;
        const above=top-margin,below=innerHeight-top-height-margin;
        const down=anchored && (below>=180 || below>=above);
        const alignEnd=left+width>innerWidth-left;
        container.style.left=`${left}px`;
        container.style.top=anchored?`${top}px`:"auto";
        container.style.bottom=anchored?"auto":`${margin}px`;
        container.dataset.direction=down?"down":"up";
        container.dataset.align=alignEnd?"end":"start";
        container.style.setProperty("--leet2git-panel-width",`${(alignEnd?left+width:innerWidth-left)-margin}px`);
        container.style.setProperty("--leet2git-panel-height",`${Math.max(0,down?below:above)}px`);
    }

    function schedulePlacement(){
        frame??=requestAnimationFrame(()=>{
            frame=undefined;
            place();
        });
    }

    //watch layout only so replacing the toolbar or body can move the same badge
    const observer=new MutationObserver((records)=>{
        if(records.some(({target})=>!container.contains(target))){
            schedulePlacement();
        }
    });
    observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,
        attributeFilter:["class","style","hidden","aria-hidden","aria-label","data-e2e-locator","data-cy"]});
    const resize=new ResizeObserver(schedulePlacement);
    resize.observe(badge);
    globalThis.addEventListener("resize",schedulePlacement,{signal});
    globalThis.addEventListener("scroll",schedulePlacement,{signal,capture:true,passive:true});
    globalThis.navigation?.addEventListener("currententrychange",place,{signal});

    function remove(){
        controller.abort();
        observer.disconnect();
        resize.disconnect();
        if(frame!==undefined){
            cancelAnimationFrame(frame);
        }
        container.remove();
        delete globalThis.leet2gitCaptureIndicator;
    }

    function refresh(state){
        update(state);
        place();
        return getComputedStyle(container).getPropertyValue("--leet2git-capture-styled").trim()!=="1";
    }

    globalThis.leet2gitCaptureIndicator={problemSlug:page.problemSlug,refresh,remove};
    return refresh(state);
}
