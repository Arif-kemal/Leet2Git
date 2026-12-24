//chrome injects this function by itself, so keep its page helpers inside it
export function readSubmissionPage(path,problemSlug,submissionId,{install=false,accountOnly=false,observe=false,cycle,checkResult}={}){
    if(install && location.origin==="https://leetcode.com" && location.pathname===path){
        globalThis.leet2gitReadSubmissionPage=readSubmissionPage;
        return true;
    }
    const samePage=accountOnly?location.pathname.startsWith(`/problems/${problemSlug}/`):location.pathname===path;
    if(location.origin!=="https://leetcode.com" || !samePage){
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

    const detected="Detected";

    function readProblem(diagnostics){
        const titles=document.querySelectorAll('.text-title-large, [data-cy="question-title"], h1');
        const problemPath=`/problems/${problemSlug}`;
        let title;
        const matches=new Map();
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
            const problem=text.match(/^([1-9]\d*)\.\s+(.+)$/);
            if(problem){
                matches.set(text,problem);
                title??=node;
            }
        }
        const [problem]=matches.values();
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
        if(matches.size>1){
            diagnostics.problemId=diagnostics.problemTitle="Invalid (conflicting problem titles)";
        }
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
        if(matches.size===1 && Number.isSafeInteger(problemId) && levels.length===1){
            return {problemId,problemTitle,problemSlug,difficulty:levels[0]};
        }
    }

    //use profile paths from two separate parts of the page, never display names or avatar URLs
    function profile(links,closedMenu){
        const handles=new Set();
        for(const link of links){
            //only the attached account dropdown may contribute a collapsed profile path
            const collapsed=closedMenu && closedMenu.contains(link) && link.closest('[aria-hidden="true"], [hidden]')===closedMenu;
            if(!collapsed && (!visible(link) || link.closest('[aria-hidden="true"], [hidden]'))){
                continue;
            }
            if(link.closest('pre, code, [contenteditable], .monaco-editor, .cm-editor, .ace_editor, [role="dialog"]')){
                continue;
            }
            const handle=link.origin===location.origin && link.pathname.match(/^\/u\/([a-zA-Z0-9_-]{1,64})\/?$/)?.[1];
            if(!handle){
                return;
            }
            handles.add(handle);
        }
        return handles.size===1?[...handles][0]:undefined;
    }

    //the practice toolbar can be a plain div with a direct link around the account picture
    const outsideAccount='article, .flexlayout__tab, [role="tabpanel"], [data-e2e-locator="submission-detail"], '+
        'pre, code, [contenteditable], .monaco-editor, .cm-editor, .ace_editor, [role="dialog"], [aria-hidden="true"], [hidden]';
    const avatar='#navbar_user_avatar, [data-e2e-locator="user-avatar"]';
    const menu='[aria-labelledby="navbar_user_avatar"], [data-e2e-locator="user-menu"]';
    const submit='[data-e2e-locator="console-submit-button"], [data-cy="submit-code-btn"]';
    function inPracticeToolbar(link){
        //stop before the common page root so a result, comment or sidebar cannot identify the viewer
        for(let bar=link.parentElement;bar && bar!==document.body && bar!==document.documentElement;bar=bar.parentElement){
            if(bar.matches('main, [role="main"]') || bar.querySelector('[data-e2e-locator="submission-result"], .flexlayout__tab, [role="tabpanel"], .monaco-editor')){
                break;
            }
            const button=bar.querySelector(submit);
            if(button && visible(button) && !button.closest(outsideAccount)){
                return true;
            }
            if(bar.matches('nav, header, [role="navigation"], [role="banner"], [role="toolbar"], #navbar')){
                const buttons=bar.querySelectorAll('button, [role="button"]');
                if(Array.from(buttons).some(node=>!node.closest(outsideAccount) && shownText(node)==="Submit")){
                    return true;
                }
            }
        }
        return false;
    }

    const accountLinks=[];
    let outsideLinks=0,hasPicture=false;
    for(const link of document.querySelectorAll('a[href*="/u/"]')){
        if(link.closest(outsideAccount) || !visible(link)){
            continue;
        }
        outsideLinks++;
        if(link.closest(menu) || link.closest(avatar) || link.querySelector(avatar)){
            accountLinks.push(link);
            continue;
        }
        if(Array.from(link.querySelectorAll("img")).some(visible)){
            hasPicture=true;
            if(inPracticeToolbar(link)){
                accountLinks.push(link);
            }
        }
    }
    const triggers=Array.from(document.querySelectorAll('nav button[aria-label="User Menu"]'))
        .filter(button=>visible(button) && !button.closest(outsideAccount));
    const trigger=triggers.length===1?triggers[0]:null;
    const dropdown=trigger?.querySelector("#navbar_user_avatar")?trigger.nextElementSibling:null;
    const content=dropdown?.querySelector("#web-user-menu #web-user-dropdown-content");
    const closed=content && dropdown.getAttribute("aria-hidden")==="true";
    //the account link wraps the menu avatar even while the dropdown is collapsed
    if(content && (closed || visible(content))){
        const candidates=Array.from(content.querySelectorAll('a[href*="/u/"]')).filter(link=>
            !link.closest('article, .flexlayout__tab, [role="tabpanel"], [data-e2e-locator="submission-detail"]'));
        const hasAvatar=candidates.some(link=>link.querySelector('img[alt="Avatar" i]') &&
            (closed?link.closest('[aria-hidden="true"], [hidden]')===dropdown:visible(link)));
        if(hasAvatar){
            accountLinks.push(...candidates);
        }
    }
    const viewer=triggers.length>1?undefined:profile(accountLinks,closed?dropdown:null);
    if(accountOnly){
        return {viewer};
    }
    const account=viewer?detected:triggers.length>1?"Multiple User Menu buttons":
        accountLinks.length?"Invalid or conflicting profile links":
        content?"User Menu found without a usable profile link":triggers.length?"User Menu dropdown not mounted":
        hasPicture?"Profile picture found outside the recognized toolbar":outsideLinks?"No recognized account picture":"No visible account link";
    const diagnostics={problemSlug:"Detected from URL",account};
    const observedProblem=observe?readProblem(diagnostics):undefined;
    if(!observe && submissionId===undefined){
        return {problem:readProblem(diagnostics),viewer,diagnostics};
    }

    const excluded='.monaco-editor, .cm-editor, .ace_editor, textarea, [role="dialog"], .z-overlay';
    const verdictNodes=Array.from(document.querySelectorAll('[data-e2e-locator="submission-result"]'));
    const results=verdictNodes.filter((node)=>visible(node) && (!observe || !node.closest(excluded)));
    const result=results.length===1?results[0]:undefined;
    const panel=result?.closest('.flexlayout__tab, [role="tabpanel"], [data-e2e-locator="submission-detail"]');
    const statuses=["Accepted","Wrong Answer","Runtime Error","Time Limit Exceeded","Memory Limit Exceeded","Compile Error",
        "Output Limit Exceeded","Presentation Error","Internal Error"];
    const verdict=shownText(result).toLowerCase().replace(/\s+/g," ").replace(/ \d+\s*\/\s*\d+ test\s?cases? passed$/,"");
    const status=statuses.find((value)=>value.toLowerCase()===verdict);
    if(observe && !submissionId && !results.length){
        return {problem:observedProblem,viewer,diagnostics};
    }
    diagnostics.submissionId=submissionId?"Detected from URL":"Not checked (a completed result is required)";
    diagnostics.status=detected;
    if(cycle && panel && /^(judging|pending|running)(\.{3}|…)?$/.test(verdict)){
        cycle.judging=true;
    }
    if(!panel || !status){
        if(result && !status){
            diagnostics.status=verdict?"Invalid (verdict is pending or unrecognized)":"Missing (verdict element is blank)";
        }else if(results.length>1){
            diagnostics.status="Invalid (multiple visible verdicts)";
        }else if(!result){
            diagnostics.status=verdictNodes.length?"Missing (verdict element is hidden)":"Missing (no matching verdict element)";
        }
        const blocked=panel?"Not checked (a completed verdict is required)":"Not checked (no matching submission panel)";
        const problemChecks=observe?{}:{problemId:blocked,problemTitle:blocked,difficulty:blocked};
        const message=observe?"Waiting for a single completed submission result.":"Open a completed submission result and try again.";
        return {...(observe?{problem:observedProblem}:{}),viewer,message,diagnostics:{...diagnostics,
            ...problemChecks,language:blocked,code:blocked,submittedAt:blocked}};
    }

    const problem=observe?observedProblem:readProblem(diagnostics);
    const ids=new Set([result,panel].map((node)=>node.getAttribute("data-submission-id")).filter((id)=>id!==null));
    if(observe){
        const prefix=`/problems/${problemSlug}/submissions/`;
        for(const link of panel.querySelectorAll("a[href]")){
            if(visible(link) && !link.closest(`pre, code, [contenteditable], ${excluded}`) &&
                link.origin===location.origin && link.pathname.startsWith(prefix)){
                const id=link.pathname.slice(prefix.length).match(/^([1-9]\d*)\/?$/)?.[1];
                if(id){
                    ids.add(id);
                }
            }
        }
    }
    const [panelId]=ids;
    const mismatch=ids.size>1 || (panelId!==undefined && (!/^[1-9]\d*$/.test(panelId) || (submissionId && panelId!==submissionId)));
    if(mismatch || (!panelId && !submissionId)){
        if(cycle && ids.size===1 && panelId===cycle.previousId){
            cycle.delayed={node:result,status};
        }
        diagnostics.submissionId=mismatch?"Invalid (the result panel has a different ID)":"Missing (no verified ID in the visible result panel)";
        const blocked="Not checked (a verified submission ID is required)";
        const message=mismatch?"The result panel does not match this submission URL.":
            "Open or reload the submission detail page to verify its ID.";
        return {problem,viewer,message,diagnostics:{...diagnostics,language:blocked,code:blocked,submittedAt:blocked}};
    }
    submissionId??=panelId;
    if(observe && panelId){
        diagnostics.submissionId="Detected in the result panel";
    }

    const resultHeader=result.parentElement===panel?panel:result.parentElement.parentElement;
    //a profile elsewhere in the result panel could belong to a commenter
    const author=resultHeader!==panel && resultHeader.closest('.flexlayout__tab, [role="tabpanel"], [data-e2e-locator="submission-detail"]')===panel &&
        !resultHeader.querySelector("pre") && profile(resultHeader.querySelectorAll('a[href*="/u/"]'));
    diagnostics.author=author?detected:"Missing or ambiguous";
    if(!viewer || !author || viewer!==author){
        const blocked="Not checked (submission ownership is unverified)";
        const message=!viewer && triggers.length===1 && !accountLinks.length?
            "LeetCode has not shown your profile link. Hover over the account picture without leaving this result.":
            !viewer?"Could not identify a unique account in the LeetCode toolbar. Check the LeetCode account diagnostic.":
            !author?"Cannot verify the author of this result. No code was captured.":
                "This result belongs to another LeetCode account. No code was captured.";
        return {message,viewer,diagnostics:{...diagnostics,ownership:viewer && author?"Mismatch":"Unverified",
            language:blocked,code:blocked,submittedAt:blocked}};
    }
    diagnostics.ownership="Matched";

    const languages=/^(?:C\+\+|C#|C|Java|Python(?:\s?3)?|JavaScript|TypeScript|PHP|Swift|Kotlin|Dart|Go|Ruby|Scala|Rust|Racket|Erlang|Elixir|OCaml|Bash|SQL|MySQL|MS SQL Server|PostgreSQL|Oracle|Pandas|React|Vanilla JS)$/i;
    const sources=[];
    let candidates=0,hasLanguage=false,missingLanguage=false,invalidLanguage=false,foldedCode=false,unsupportedCode=false;
    let codeBlock;
    const blocks=Array.from(panel.querySelectorAll("pre")).filter((pre)=>
        visible(pre) && !pre.isContentEditable && !pre.closest(excluded));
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
                }else{
                    continue;
                }
                candidates++;
                break;
            }
            candidates++;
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
                codeBlock=pre;
                sources.push({language,code:codeText(pre)});
            }
            break;
        }
    }
    const source=candidates===1?sources[0]:undefined;
    const hasCode=!!source?.code.trim();
    const validCode=hasCode && source.code.isWellFormed() && !source.code.includes("\0");
    diagnostics.language=hasLanguage?detected:invalidLanguage?"Invalid (code header language is unrecognized)":missingLanguage?
        "Missing (code header has no language)":"Missing (no matching submitted code header)";
    if(source){
        diagnostics.code=validCode?detected:hasCode?"Invalid (unsupported code characters)":"Incomplete (submitted code block is empty)";
    }else if(candidates>1){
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

    const times=Array.from(resultHeader.querySelectorAll("time")).flatMap((node)=>{
        const text=shownText(node);
        return text?[[text,node.getAttribute("datetime")]]:[];
    });
    const labels=times.length?[]:Array.from(resultHeader.querySelectorAll("span"),(node)=>shownText(node)
        .match(/\bsubmitted at\s+(.+)$/i)?.[1]).filter(Boolean).map((text)=>[text,null]);
    const timestamps=new Map([...times,...labels].map((time)=>[JSON.stringify(time),time]));
    const [submittedAt,dateTime]=timestamps.size===1?timestamps.values().next().value:[];
    diagnostics.submittedAt=submittedAt?detected:timestamps.size>1?"Invalid (conflicting submission timestamps)":
        "Missing (a displayed date and time is required)";
    if(!submittedAt){
        const message=timestamps.size>1?"LeetCode shows more than one submission time. Reopen the result.":
            "Open a result that shows its submission date and time.";
        return {problem,viewer,message,diagnostics};
    }
    if(!validCode){
        const message=candidates>1?"Leet2Git found more than one submitted code block. Open a single result.":
            foldedCode?"Expand the full submitted code.":"Leet2Git could not read the full submitted code. Open the result with its code visible.";
        return {problem,viewer,message,diagnostics};
    }
    const attempt={problemSlug,...source,status,submissionId,submittedAt,...(dateTime!==null?{dateTime}:{})};
    const message=checkResult?.(attempt,codeBlock,panelId,diagnostics,result);
    if(message){
        diagnostics.submissionId="Missing (result identity is unverified)";
        return {problem,viewer,message,diagnostics};
    }
    return {problem,attempt,viewer,ownerVerified:true,diagnostics};
}
