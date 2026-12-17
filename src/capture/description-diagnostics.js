export function inspectDescriptionPage(path,problemSlug){
    if(location.origin!=="https://leetcode.com" || location.pathname!==path){
        return {message:"The page changed. Open the problem description and try again."};
    }

    const submissionPath=`/problems/${problemSlug}/submissions/`;
    function submissionId(url){
        if(!url){
            return;
        }
        try{
            const page=new URL(url);
            if(page.origin===location.origin && page.pathname.startsWith(submissionPath) && !page.username && !page.password){
                return page.pathname.slice(submissionPath.length).match(/^([1-9]\d*)\/?$/)?.[1];
            }
        }catch{
            //a history entry may have no readable URL
        }
    }

    const verdictSelector='[data-e2e-locator="submission-result"]';
    const detailSelector='[data-e2e-locator="submission-detail"]';
    const panelSelector=`.flexlayout__tab, [role="tabpanel"], ${detailSelector}`;
    const overlaySelector='[role="dialog"], .z-overlay';
    const editorSelector=`.monaco-editor, .cm-editor, .ace_editor, textarea, ${overlaySelector}`;
    const codeSelector='[data-e2e-locator="submission-code"], [aria-label="Submitted code"]';
    const excludedMetadata=`pre, code, [contenteditable], ${editorSelector}`;
    const codeHeading=/^(?:Submitted )?Code(?:\s*[|·:]|$)/i;
    const panels=new Set();
    const panelIds=new Set();
    for(const marker of document.querySelectorAll(`${verdictSelector}, ${detailSelector}`)){
        const panel=marker.closest(panelSelector);
        if(!panel || marker.closest(overlaySelector)){
            continue;
        }
        panels.add(panel);
        for(const element of [panel,marker]){
            const id=element.getAttribute("data-submission-id");
            if(id && /^[1-9]\d*$/.test(id)){
                panelIds.add(id);
            }
        }
    }

    const codeBlocks=new Set();
    let hiddenPanels=0;
    for(const panel of panels){
        if(!panel.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})){
            hiddenPanels++;
        }
        for(const link of panel.querySelectorAll("a[href]")){
            const id=!link.closest(excludedMetadata) && submissionId(link.href);
            if(id){
                panelIds.add(id);
            }
        }
        //count mounted code containers without reading the source
        for(const block of panel.querySelectorAll(`pre, ${codeSelector}`)){
            if(block.isContentEditable || block.closest(editorSelector)){
                continue;
            }
            const marked=block.closest(codeSelector);
            if(marked && panel.contains(marked)){
                if(!marked.querySelector(editorSelector)){
                    codeBlocks.add(marked);
                }
                continue;
            }
            for(let section=block;section!==panel;section=section.parentElement){
                const header=section.previousElementSibling;
                if(header && !header.matches(excludedMetadata) && !header.querySelector(excludedMetadata) &&
                    (codeHeading.test(header.textContent?.trim()) || codeHeading.test(header.firstElementChild?.textContent?.trim()))){
                    codeBlocks.add(block);
                    break;
                }
            }
        }
    }

    //use only URLs exposed by the current tab's navigation API
    const historyIds=new Map();
    let matchingHistoryUrls=null;
    try{
        if(typeof globalThis.navigation?.entries==="function"){
            matchingHistoryUrls=0;
            for(const entry of globalThis.navigation.entries()){
                const id=submissionId(entry.url);
                if(id){
                    historyIds.set(id,(historyIds.get(id)??0)+1);
                    matchingHistoryUrls++;
                }
            }
        }
    }catch{
        historyIds.clear();
        matchingHistoryUrls=null;
    }

    const reliableId=panels.size===1 && panelIds.size===1;
    let idAvailability="Unavailable";
    if(reliableId){
        idAvailability="Available from a single result panel";
    }else if(panelIds.size || historyIds.size>1){
        idAvailability="Ambiguous";
    }else if(historyIds.size===1){
        idAvailability="History candidate only";
    }
    return {message:"Description view diagnostics. Open a submission result to capture it.",descriptionDiagnostics:{
        resultPanels:panels.size,hiddenPanels,codeBlocks:codeBlocks.size,idAvailability,panelIds:panelIds.size,
        matchingHistoryUrls,historyIds:matchingHistoryUrls===null?null:historyIds.size,
        panelIdHistoryUrls:reliableId && matchingHistoryUrls!==null?(historyIds.get(panelIds.values().next().value)??0):null
    }};
}
