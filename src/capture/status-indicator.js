export function mountCaptureIndicator(container,{shortcut="Alt+G"}={}){
    const document=container.ownerDocument;
    const badge=document.createElement("span");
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

    function resetTooltip(){
        delete badge.dataset.dismissed;
    }
    badge.addEventListener("focus",resetTooltip);
    badge.addEventListener("pointerenter",resetTooltip);
    badge.addEventListener("keydown",(event)=>{
        if(event.key==="Escape"){
            badge.dataset.dismissed="";
        }
    });

    function update({active=false,count=0,attention,note,shortcutAction=active?"stop capture":"start capture"}={}){
        badge.dataset.state=attention?"attention":active?"active":"inactive";
        label.textContent=attention?"Capture needs attention":active?"Capture active":"Capture inactive";
        tooltip.textContent=`${count} captured ${count===1?"attempt":"attempts"} · ${shortcut} to ${shortcutAction}${attention || note?` · ${attention??note}`:""}`;
    }

    update();
    return update;
}
