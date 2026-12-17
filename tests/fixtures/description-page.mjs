export const descriptionUrl="https://leetcode.com/problems/sqrtx/description/";
export const resultUrl="https://leetcode.com/problems/sqrtx/submissions/2219352246/";

const verdict='[data-e2e-locator="submission-result"]';
const detail='[data-e2e-locator="submission-detail"]';
const panelSelector=`.flexlayout__tab, [role="tabpanel"], ${detail}`;
const overlaySelector='[role="dialog"], .z-overlay';
const editorSelector=`.monaco-editor, .cm-editor, .ace_editor, textarea, ${overlaySelector}`;
const codeSelector='[data-e2e-locator="submission-code"], [aria-label="Submitted code"]';
const excludedMetadata=`pre, code, [contenteditable], ${editorSelector}`;

function element({label,hidden=false,id,closest={},queries={},matches=[],...properties}={}){
    return {
        ...properties,
        get textContent(){
            if(label===undefined){
                throw new Error("Only fixture code headings can be read");
            }
            return label;
        },
        get innerText(){throw new Error("Description diagnostics cannot read page text");},
        checkVisibility:()=>!hidden,
        getAttribute:(name)=>name==="data-submission-id"?id??null:null,
        contains(node){return node===this || node.parentElement===this;},
        matches:(selector)=>matches.includes(selector),
        closest:(selector)=>closest[selector]??null,
        querySelector:(selector)=>queries[selector]?.[0]??null,
        querySelectorAll:(selector)=>queries[selector]??[]
    };
}

export function descriptionPage(panels=[]){
    const markers=[];
    const excluded=element();
    for(const {hidden=true,submittedCode=true,markedCode=false,id,links=[],draft=true} of panels){
        const blocks=[];
        const anchors=links.map((href)=>element({href}));
        anchors.push(element({href:"https://leetcode.com/problems/sqrtx/submissions/888/",closest:{[excludedMetadata]:excluded}}));
        const panelScope={};
        const panel=element({hidden,id,closest:panelScope,queries:{[`pre, ${codeSelector}`]:blocks,"a[href]":anchors}});
        panelScope[panelSelector]=panel;
        const codeHeader=element({label:"Code | Python3"});
        if(markedCode){
            const markedScope={};
            const marked=element({parentElement:panel,closest:markedScope});
            markedScope[codeSelector]=marked;
            blocks.push(marked,element({parentElement:marked,closest:markedScope}));
        }else if(submittedCode){
            blocks.push(element({parentElement:panel,previousElementSibling:codeHeader}));
        }
        blocks.push(element({parentElement:panel,previousElementSibling:element({label:"Input"})}));
        if(draft){
            blocks.push(
                element({parentElement:panel,previousElementSibling:codeHeader,closest:{[editorSelector]:excluded}}),
                element({parentElement:panel,previousElementSibling:codeHeader,isContentEditable:true})
            );
        }
        markers.push(panel,element({closest:panelScope}));
    }
    return {
        get cookie(){throw new Error("Unexpected cookie access");},
        querySelectorAll:(selector)=>selector===`${verdict}, ${detail}`?markers:[]
    };
}

export function tabNavigation(urls){
    return {entries:()=>urls.map((url)=>({url,getState(){throw new Error("Unexpected navigation state access");}}))};
}
