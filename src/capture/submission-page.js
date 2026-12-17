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

    function inHiddenTab(node){
        const tab=node.closest('.flexlayout__tab, [role="tabpanel"]');
        return !!tab && !visible(tab);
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

    const verdictNodes=Array.from(document.querySelectorAll('[data-e2e-locator="submission-result"]'));
    const results=verdictNodes.filter(visible);
    const result=results.length===1?results[0]:undefined;
    const panel=result?.closest('.flexlayout__tab, [role="tabpanel"], [data-e2e-locator="submission-detail"]');
    const statuses=["Accepted","Wrong Answer","Runtime Error","Time Limit Exceeded","Memory Limit Exceeded","Compile Error",
        "Output Limit Exceeded","Presentation Error","Internal Error"];
    const verdict=shownText(result).toLowerCase();
    const status=statuses.find((value)=>value.toLowerCase()===verdict);
    const detected="Detected";
    const diagnostics={problemSlug:"Detected from URL",submissionId:"Detected from URL",status:detected};
    if(!panel || !status){
        if(result && !status){
            diagnostics.status=verdict?"Invalid (verdict is pending or unrecognized)":"Missing (verdict element is blank)";
        }else if(results.length>1){
            diagnostics.status="Invalid (multiple visible verdicts)";
        }else if(!result){
            diagnostics.status=verdictNodes.length?"Missing (verdict element is hidden)":"Missing (no matching verdict element)";
        }
        const blocked=panel?"Not checked (a completed verdict is required)":"Not checked (no matching submission panel)";
        return {message:"Open a completed submission result and try again.",diagnostics:{...diagnostics,
            problemId:blocked,problemTitle:blocked,difficulty:blocked,language:blocked,code:blocked,submittedAt:blocked}};
    }

    const titles=document.querySelectorAll('.text-title-large, [data-cy="question-title"], h1');
    const problemPath=`/problems/${problemSlug}`;
    let title,problem;
    let hiddenTitle=false,hiddenTitleTab=false,visibleTitleText=false;
    for(const node of titles){
        const link=node.matches("a[href]")?node:node.querySelector("a[href]");
        if(link && (link.origin!==location.origin || ![problemPath,`${problemPath}/`,`${problemPath}/description/`].includes(link.pathname))){
            continue;
        }
        if(!visible(node)){
            hiddenTitle=true;
            hiddenTitleTab||=inHiddenTab(node);
            continue;
        }
        const text=node.innerText.trim();
        visibleTitleText||=!!text;
        problem=text.match(/^([1-9]\d*)\.\s+(.+)$/);
        if(problem){
            title=node;
            break;
        }
    }
    const problemId=Number(problem?.[1]);
    const problemTitle=problem?.[2];
    let titleIssue="Missing (no visible numbered title)";
    if(hiddenTitleTab){
        titleIssue="Missing (matching title is in a hidden tab)";
    }else if(hiddenTitle){
        titleIssue="Missing (matching title element is hidden)";
    }else if(visibleTitleText){
        titleIssue="Invalid (expected a numbered problem title)";
    }
    diagnostics.problemId=Number.isSafeInteger(problemId)?detected:problem?"Invalid (problem number is out of range)":titleIssue;
    diagnostics.problemTitle=problemTitle?detected:titleIssue;
    const problemPanel=title?.closest('.flexlayout__tab, [role="tabpanel"], main')??document;
    const difficultyNodes=Array.from(problemPanel.querySelectorAll('[class*="text-difficulty-"], .text-sd-easy, .text-sd-medium, .text-sd-hard'));
    const difficulties=difficultyNodes.map(shownText);
    const levels=["Easy","Medium","Hard"].filter((level)=>difficulties.includes(level));
    if(levels.length===1){
        diagnostics.difficulty=detected;
    }else if(levels.length>1){
        diagnostics.difficulty="Invalid (conflicting difficulty labels)";
    }else if(difficulties.some(Boolean)){
        diagnostics.difficulty="Invalid (difficulty label is unrecognized)";
    }else{
        const hidden=difficultyNodes.filter((node)=>!visible(node));
        diagnostics.difficulty=hidden.some(inHiddenTab)?"Missing (matching difficulty is in a hidden tab)":
            hidden.length?"Missing (matching difficulty element is hidden)":"Missing (no visible difficulty label)";
    }

    const languages=/^(?:C\+\+|C#|C|Java|Python(?:\s?3)?|JavaScript|TypeScript|PHP|Swift|Kotlin|Dart|Go|Ruby|Scala|Rust|Racket|Erlang|Elixir|OCaml|Bash|SQL|MySQL|MS SQL Server|PostgreSQL|Oracle|Pandas|React|Vanilla JS)$/i;
    const sources=[];
    let hasLanguage=false,missingLanguage=false,invalidLanguage=false,foldedCode=false,unsupportedCode=false;
    const blocks=Array.from(panel.querySelectorAll("pre")).filter((pre)=>
        visible(pre) && !pre.closest('.monaco-editor, .cm-editor, [role="dialog"], .z-overlay'));
    for(const pre of blocks){
        for(let block=pre;block!==panel;block=block.parentElement){
            const header=block.previousElementSibling;
            const label=header && !header.querySelector("pre, code")?shownText(header):"";
            const language=label.match(/^(?:Submitted )?Code(?:\s*[|·:]\s*|\s+)([^\n]+)$/i)?.[1];
            if(!language || !languages.test(language)){
                if(/^(?:Submitted )?Code(?:\s*[|·:])?$/i.test(label)){
                    missingLanguage=true;
                }else if(language){
                    invalidLanguage=true;
                }
                continue;
            }
            hasLanguage=true;
            //a folded preview can contain only part of the submitted source
            const expand=/^(?:view|show)\s+(?:more|full code)$/i;
            const folded=expand.test(shownText(block.nextElementSibling)) ||
                Array.from(block.querySelectorAll('button, [role="button"]')).some((button)=>expand.test(shownText(button)));
            if(folded){
                foldedCode=true;
            }else if(pre.querySelector("div, table")){
                unsupportedCode=true;
            }else{
                sources.push({language,code:codeText(pre)});
            }
            break;
        }
    }
    const source=sources.length===1?sources[0]:undefined;
    const hasCode=!!source?.code.trim();
    const validCode=hasCode && source.code.isWellFormed() && !source.code.includes("\0");
    diagnostics.language=hasLanguage?detected:invalidLanguage?"Invalid (code header language is unrecognized)":missingLanguage?
        "Missing (code header has no language)":"Missing (no matching submitted code header)";
    if(source){
        diagnostics.code=validCode?detected:hasCode?"Invalid (unsupported code characters)":"Incomplete (submitted code block is empty)";
    }else if(sources.length>1){
        diagnostics.code="Invalid (multiple submitted code blocks matched)";
    }else if(foldedCode){
        diagnostics.code="Incomplete (submitted code is folded)";
    }else if(unsupportedCode){
        diagnostics.code="Invalid (unsupported submitted code layout)";
    }else if(missingLanguage || invalidLanguage){
        diagnostics.code="Not checked (code header has no recognized language)";
    }else{
        diagnostics.code=blocks.length?"Missing (no visible block matches the submitted code header)":"Missing (no visible preformatted block in the submission panel)";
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
    diagnostics.submittedAt=submittedAt?detected:"Missing (optional)";
    if(!Number.isSafeInteger(problemId) || levels.length!==1 || !validCode){
        return {message:"Some submission checks failed.",diagnostics};
    }
    return {submission:{problemId,problemTitle,problemSlug,difficulty:levels[0],...source,status,submissionId,submittedAt},diagnostics};
}
