//chrome injects this function by itself, so keep its page helpers inside it
export function readSubmissionPage(path,problemSlug,submissionId){
    if(location.origin!=="https://leetcode.com" || location.pathname!==path){
        return {message:"The page changed. Open the submission and try again."};
    }

    function visible(node){
        return node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
    }

    function shownText(node){
        return node && visible(node)?node.innerText.trim():"";
    }

    function codeText(node){
        if(node.nodeType===3){
            return node.nodeValue;
        }
        if(node.nodeType!==1 || node.matches(".react-syntax-highlighter-line-number, .linenumber, .line-number, button") || !visible(node)){
            return "";
        }
        return node.tagName==="BR"?"\n":Array.from(node.childNodes,codeText).join("");
    }

    const incomplete={message:"Some submission details are missing. Show the problem details and full submitted code, then try again."};
    const results=Array.from(document.querySelectorAll('[data-e2e-locator="submission-result"]')).filter(visible);
    const result=results.length===1?results[0]:undefined;
    const panel=result?.closest('.flexlayout__tab, [role="tabpanel"], [data-e2e-locator="submission-detail"]');
    const statuses=["Accepted","Wrong Answer","Runtime Error","Time Limit Exceeded","Memory Limit Exceeded","Compile Error",
        "Output Limit Exceeded","Presentation Error","Internal Error"];
    const verdict=shownText(result).toLowerCase();
    const status=statuses.find((value)=>value.toLowerCase()===verdict);
    if(!panel || !status){
        return {message:"Open a completed submission result and try again."};
    }

    const titles=document.querySelectorAll('.text-title-large, [data-cy="question-title"], h1');
    const problemPath=`/problems/${problemSlug}`;
    let title,problem;
    for(const node of titles){
        const link=node.matches("a[href]")?node:node.querySelector("a[href]");
        if(link && (link.origin!==location.origin || ![problemPath,`${problemPath}/`,`${problemPath}/description/`].includes(link.pathname))){
            continue;
        }
        problem=shownText(node).match(/^([1-9]\d*)\.\s+(.+)$/);
        if(problem){
            title=node;
            break;
        }
    }
    const problemId=Number(problem?.[1]);
    const problemTitle=problem?.[2];
    const problemPanel=title?.closest('.flexlayout__tab, [role="tabpanel"], main')??document;
    const difficulties=Array.from(problemPanel.querySelectorAll('[class*="text-difficulty-"], .text-sd-easy, .text-sd-medium, .text-sd-hard'),shownText);
    const levels=["Easy","Medium","Hard"].filter((level)=>difficulties.includes(level));
    if(!Number.isSafeInteger(problemId) || levels.length!==1){
        return incomplete;
    }

    const languages=/^(?:C\+\+|C#|C|Java|Python(?:\s?3)?|JavaScript|TypeScript|PHP|Swift|Kotlin|Dart|Go|Ruby|Scala|Rust|Racket|Erlang|Elixir|OCaml|Bash|SQL|MySQL|MS SQL Server|PostgreSQL|Oracle|Pandas|React|Vanilla JS)$/i;
    const sources=[];
    for(const pre of panel.querySelectorAll("pre")){
        if(!visible(pre) || pre.closest('.monaco-editor, .cm-editor, [role="dialog"], .z-overlay')){
            continue;
        }
        for(let block=pre;block!==panel;block=block.parentElement){
            const header=block.previousElementSibling;
            const label=header && !header.querySelector("pre, code")?shownText(header):"";
            const language=label.match(/^(?:Submitted )?Code(?:\s*[|·:]\s*|\s+)([^\n]+)$/i)?.[1];
            if(!language || !languages.test(language)){
                continue;
            }
            //a folded preview can contain only part of the submitted source
            const expand=/^(?:view|show)\s+(?:more|full code)$/i;
            const folded=expand.test(shownText(block.nextElementSibling)) ||
                Array.from(block.querySelectorAll('button, [role="button"]')).some((button)=>expand.test(shownText(button)));
            if(!folded && !pre.querySelector("div, table")){
                sources.push({language,code:codeText(pre)});
            }
            break;
        }
    }
    const source=sources.length===1?sources[0]:undefined;
    if(!source?.code.trim() || !source.code.isWellFormed() || source.code.includes("\0")){
        return incomplete;
    }

    const resultHeader=result.parentElement===panel?panel:result.parentElement.parentElement;
    let submittedAt=Array.from(resultHeader.querySelectorAll("time"),shownText).find(Boolean);
    if(!submittedAt){
        for(const label of resultHeader.querySelectorAll("span")){
            submittedAt=shownText(label).match(/\bsubmitted at\s+(.+)$/i)?.[1];
            if(submittedAt){
                break;
            }
        }
    }
    return {submission:{problemId,problemTitle,problemSlug,difficulty:levels[0],...source,status,submissionId,submittedAt}};
}
