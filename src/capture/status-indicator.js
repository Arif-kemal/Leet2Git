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
        Object.assign(container.style,{position:"fixed",right:"16px",bottom:"16px",zIndex:"2147483647"});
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
    const counter=document.createElement("span");
    counter.className="leet2git-capture-count";
    counter.setAttribute("aria-hidden","true");
    label.className="leet2git-capture-label";
    const ink="#302844";
    function svg(tag,attributes){
        const node=document.createElementNS("http://www.w3.org/2000/svg",tag);
        for(const [name,value] of Object.entries(attributes)){
            node.setAttribute(name,value);
        }
        return node;
    }

    //keep all four faces mounted so the old expression can fade into the next one
    function cat(mood,fur,markings){
        const face=svg("svg",{viewBox:"0 0 64 64","aria-hidden":"true",width:0,height:0,
            "stroke-linecap":"round","stroke-linejoin":"round","data-cat":mood});
        function shape(d,fill=ink,stroke="none",width=0){
            face.append(svg("path",{d,fill,stroke,"stroke-width":width}));
        }
        function line(d,width=2.8){
            shape(d,"none",ink,width);
        }
        function spot(cx,cy,rx,ry,fill){
            face.append(svg("ellipse",{cx,cy,rx,ry,fill}));
        }
        shape("M6 30 Q4 19 8 9 Q10 4 24 15 Q32 13 40 15 Q54 4 56 9 Q60 19 58 30 C69 55 47 59 32 59 C17 59 -5 55 6 30Z",fur,ink,3);
        shape("M10 23 12 13 20 19 Q14 20 10 23 M54 23 52 13 44 19 Q50 20 54 23","#ff9b9c");
        shape(markings,"#3529512b");
        spot(32,47,15,10,"#fff8ea");
        for(const x of [13,51]){
            spot(x,42,4.8,2.8,"#ff949b");
        }
        if(mood==="inactive"){
            line("M13 34 Q18 40 23 35 M41 35 Q46 40 51 34");
            line("M26 45 Q32 49 38 45",2.3);
            line("M42 23 H48 L42 29 H48",2);
        }else if(mood==="saved"){
            line("M13 36 Q18 26 23 36 M41 36 Q46 26 51 36",3.4);
            shape("M26 44 Q32 46 38 44 Q32 59 26 44Z","#ff889a",ink,2.3);
            shape("M32 28 C17 19 28 15 32 20 C36 15 47 19 32 28Z","#fb6381",ink,1.5);
        }else{
            for(const x of [19,45]){
                spot(x,35,4.6,5.7,ink);
                spot(x-1,33,1.7,1.8,"white");
            }
            if(mood==="attention"){
                line("M14 26 Q18 26 21 23 M43 23 Q46 26 50 26",2.5);
                spot(32,47,3,3.4,ink);
            }else{
                line("M25 44 Q28 49 32 44 Q36 49 39 44",2.4);
            }
        }
        shape("M29 40 Q32 39 35 40 Q32 46 29 40Z");
        return face;
    }
    badge.append(label,tooltip,
        cat("inactive","#c3c4d7","M17 20 Q24 31 30 16 Q24 16 17 20"),
        cat("active","#84ceff","M22 18 Q26 30 28 17 M30 16 Q32 31 34 16 M36 17 Q38 30 42 18"),
        cat("saved","#70e3b2","M6 27 Q18 22 21 17 Q13 19 9 22 M58 27 Q46 22 43 17 Q51 19 55 22"),
        cat("attention","#ffb55f","M24 17 Q32 37 40 17 Q32 15 24 17"),counter);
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

    let previousCount;
    function update({active,attempts=[],count=attempts.length,pendingDetails=false,attention,note,review=false,
        shortcutAction=page && active===undefined?"capture":active?"stop capture":"start capture"}={}){
        const session=page && active!==undefined;
        const stopped=active===false && page;
        const needsHelp=pendingDetails || attention || review || count===null;
        const mood=stopped?"inactive":needsHelp?"attention":count?"saved":active?"active":"inactive";
        badge.dataset.state=mood;
        counter.textContent=count===null?"?":String(count);
        if(count>previousCount && mood==="saved" && counter.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches){
            counter.animate([{transform:"scale(1)"},{transform:"scale(1.23)"},{transform:"scale(1)"}],320);
        }
        previousCount=count;
        const activity=session?active?"Active · ":"Stopped · ":"";
        label.textContent=page?(count===null?`Leet2Git · ${activity}unavailable`:`Leet2Git · ${activity}${count} captured`):
            mood==="attention"?"Capture needs attention":active?"Capture active":"Capture inactive";
        const summary=count===null?"Capture count unavailable":`${count} captured ${count===1?"attempt":"attempts"}`;
        const hint={inactive:"Idle",active:"Watching",saved:"Saved locally",attention:"Check capture"}[mood];
        tooltip.textContent=`${summary} · ${shortcut} to ${shortcutAction} · ${hint}${attention || note?` · ${attention??note}`:""}`;
        if(page){
            localAttempts=attempts;
            panelMessage=session?attention??note??(count===0?"No captured attempts.":""):
                pendingDetails?"Problem details pending. Press Alt+G on Description.":
                attention??(count===0?"No captured attempts.":"");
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
    let frame;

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
        //stay clear of the editor tabs and move across if a control occupies the corner
        const margin=16;
        const {width,height}=badge.getBoundingClientRect();
        const crowded=document.elementsFromPoint(innerWidth-margin-width/2,innerHeight-margin-height/2)
            .some(node=>!container.contains(node) && node.closest('button, a, input, textarea, [role="button"], [role="tab"]'));
        container.style.left=crowded?`${margin}px`:"auto";
        container.style.right=crowded?"auto":`${margin}px`;
        container.dataset.align=crowded?"start":"end";
        container.style.setProperty("--leet2git-panel-height",`${Math.max(0,innerHeight-height-margin*2)}px`);
    }

    function schedulePlacement(){
        frame??=requestAnimationFrame(()=>{
            frame=undefined;
            place();
        });
    }

    //keep the same badge when LeetCode replaces the page layout
    const observer=new MutationObserver((records)=>{
        if(records.some(({target})=>!container.contains(target))){
            schedulePlacement();
        }
    });
    observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,
        attributeFilter:["class","style","hidden","aria-hidden"]});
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
