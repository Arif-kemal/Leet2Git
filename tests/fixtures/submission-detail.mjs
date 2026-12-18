export const url="https://leetcode.com/problems/two-sum/submissions/123456/";
export const acceptedCode="\nclass Solution:\n\tdef twoSum(self, nums, target):  \n\n\t\treturn [0, 1]\n";
export const failedCode='  const result = "<script>";\n\tthrow Error(result);\n';

function element(innerText="",{tagName="DIV",hidden=false,children=[],matches=[],queries={},closest={},id,dateTime,editable=false}={}){
    const node={
        get innerText(){
            if(hidden){
                throw new Error("Hidden fixture text is outside capture scope");
            }
            return innerText;
        },
        tagName,nodeType:1,childNodes:children,isContentEditable:editable,
        getAttribute:(name)=>name==="data-submission-id"?id??null:name==="datetime"?dateTime??null:null,
        checkVisibility:()=>!hidden,
        matches:(selector)=>matches.includes(selector),
        querySelector:(selector)=>queries[selector]?.[0]??null,
        querySelectorAll:(selector)=>queries[selector]??[],
        closest:(selector)=>closest[selector]??null
    };
    children.forEach((child)=>{child.parentElement=node;});
    return node;
}

function text(nodeValue){
    return {nodeType:3,nodeValue};
}

export function submissionDetail({status="Accepted",hiddenTitle=false,hiddenDifficulty=false,folded=false,noSource=false,
    ambiguous=false,blankCode=false,noLanguage=false,shownDate=false,noDescription=false,hiddenDescription=false,titleText="1. Two Sum",
    difficultyText="Easy",languageLabel,unsupportedLayout=false,missingTime=false,timeText="2026-12-17 13:42 UTC",
    panelId,hiddenResult=false,draftCode="editor draft",sourceCode,dateTime,extraTime,extraTitle}={}){
    const panel=element("",{id:panelId,hidden:hiddenResult});
    const result=element(status,{hidden:hiddenResult,closest:{'.flexlayout__tab, [role="tabpanel"], [data-e2e-locator="submission-detail"]':panel}});
    const difficultySelector='[class*="text-difficulty-"], .text-sd-easy, .text-sd-medium, .text-sd-hard';
    const descriptionQueries={};
    const description=element("",{hidden:hiddenDescription,queries:descriptionQueries});
    const descriptionScope={'.flexlayout__tab, [role="tabpanel"], main':description,'.flexlayout__tab, [role="tabpanel"]':description};
    const difficulty=element(difficultyText,{hidden:hiddenDifficulty||hiddenDescription,closest:descriptionScope});
    descriptionQueries[difficultySelector]=[difficulty];
    const title=element(titleText,{hidden:hiddenTitle||hiddenDescription,closest:descriptionScope});
    const accepted=status==="Accepted";
    const time=!missingTime && !shownDate?[element(timeText,{dateTime})]:[];
    if(extraTime){
        time.push(element(extraTime));
    }
    const dateLabels=shownDate?[element("user submitted at Dec 17, 2026 16:42")]:[];
    const header=element("",{children:[element("",{children:[result]})],queries:{time,span:dateLabels}});
    const language=languageLabel??(accepted?"Python3":"JavaScript");
    const code=sourceCode!==undefined?[text(sourceCode)]:blankCode?[text(" \n ")]:accepted?[
        text("\n"),element("",{children:[text("class Solution:")]}),text("\n\tdef twoSum(self, nums, target):  \n\n\t\treturn [0, 1]\n")
    ]:[text('  const result = "<script>";'),element("",{tagName:"BR"}),text("\tthrow Error(result);\n")];
    const codeHeader=element(noLanguage?"Code":`Code | ${language}`);
    const lineNumber=element("1",{matches:[".react-syntax-highlighter-line-number, .linenumber, .line-number, button"],children:[text("1")]});
    const hiddenCode=element("",{hidden:true,children:[text("hidden")]});
    const ownPre=element("",{tagName:"PRE",children:[lineNumber,element("",{tagName:"CODE",children:[...code,hiddenCode]})],
        queries:{"div, table":unsupportedLayout?[element()]:[]}});
    const testCase=element("",{tagName:"PRE",children:[text("example input")]});
    const excluded={'.monaco-editor, .cm-editor, .ace_editor, textarea, [role="dialog"], .z-overlay':element()};
    const sample=element("",{tagName:"PRE",closest:excluded,
        children:[text("someone else's sample")]});
    const draft=element("",{tagName:"PRE",editable:true,children:[text(draftCode)]});
    ownPre.previousElementSibling=codeHeader;
    ownPre.nextElementSibling=folded?element("View more"):null;
    sample.previousElementSibling=draft.previousElementSibling=codeHeader;
    testCase.previousElementSibling=element("Input");
    const sources=noSource?[testCase,sample,draft]:[ownPre,testCase,sample,draft];
    panel.querySelectorAll=(selector)=>selector==="pre"?sources:[];
    for(const node of [header,testCase,sample,ownPre,draft]){
        node.parentElement=panel;
    }
    return element("",{queries:{
        '[data-e2e-locator="submission-result"]':ambiguous?[result,result]:[result],
        '.text-title-large, [data-cy="question-title"], h1':noDescription?[]:extraTitle?[title,element(extraTitle)]:[title],
        [difficultySelector]:noDescription?[]:[difficulty]
    }});
}
