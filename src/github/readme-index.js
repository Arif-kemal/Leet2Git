import {hashManagedContent} from "./managed-submission-files.js";
import {languageExtensions,normalizeProblem} from "./submission.js";
import {markdownText,submissionFolder} from "./submission-files.js";

const startMarker="<!-- LEET2GIT:START -->";
const endMarker="<!-- LEET2GIT:END -->";
const cacheMarker="<!-- leet2git-index-v1";
const difficulties=["Easy","Medium","Hard"];
const visibleLanguageCount=3;
const maxEntries=4000;
const maxCacheBytes=256*1024;
const inspectedReadmes=new WeakMap();

export class IndexConflictError extends Error{
    constructor(code,message){
        super(message);
        this.code=code;
    }
}

function invalidEntries(){
    return new IndexConflictError("invalidEntries","The verified problem data could not form a valid README index.");
}

function sealConflict(){
    return new IndexConflictError("integrity","The managed README index is modified or incomplete.");
}

function normalizeEntry(entry){
    const problem=normalizeProblem(entry);
    submissionFolder(problem);
    const {languages,isSample}=entry;
    if(typeof isSample!=="boolean" || !Array.isArray(languages) || !languages.length ||
        Array.from(languages).some((language)=>typeof language!=="string" || !Object.hasOwn(languageExtensions,language)) ||
        new Set(languages).size!==languages.length){
        throw invalidEntries();
    }
    return {...problem,languages:[...languages].sort(),isSample};
}

function normalizeEntries(entries){
    if(!Array.isArray(entries) || entries.length>maxEntries){
        throw invalidEntries();
    }
    let verified;
    try{
        verified=Array.from(entries,normalizeEntry);
    }catch{
        throw invalidEntries();
    }
    if(new Set(verified.map(({problemId})=>problemId)).size!==verified.length){
        throw invalidEntries();
    }
    return verified.sort((first,second)=>difficulties.indexOf(first.difficulty)-difficulties.indexOf(second.difficulty) ||
        first.problemId-second.problemId);
}

export function indexEntryFromMetadata({problem,languages}){
    const {id:problemId,title:problemTitle,slug:problemSlug,difficulty,url:problemUrl}=problem;
    const markers=Object.values(languages).map(({retained})=>retained.isSample);
    if(new Set(markers).size!==1){
        throw invalidEntries();
    }
    return normalizeEntry({problemId,problemTitle,problemSlug,difficulty,problemUrl,languages:Object.keys(languages),isSample:markers[0]});
}

function encodeEntries(entries){
    const compact=entries.map(({problemId,problemTitle,problemSlug,difficulty,languages,isSample})=>
        [problemId,problemTitle,problemSlug,difficulty,languages,isSample]);
    const bytes=new TextEncoder().encode(JSON.stringify(compact));
    if(bytes.length>maxCacheBytes){
        throw invalidEntries();
    }
    return btoa(Array.from(bytes,(byte)=>String.fromCharCode(byte)).join(""));
}

function decodeEntries(cache){
    if(cache.length>Math.ceil(maxCacheBytes/3)*4){
        throw sealConflict();
    }
    const bytes=Uint8Array.from(atob(cache),(character)=>character.charCodeAt(0));
    const compact=JSON.parse(new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes));
    if(!Array.isArray(compact) || compact.length>maxEntries){
        throw sealConflict();
    }
    const entries=compact.map((row)=>{
        if(!Array.isArray(row) || row.length!==6){
            throw sealConflict();
        }
        const [problemId,problemTitle,problemSlug,difficulty,languages,isSample]=row;
        return {problemId,problemTitle,problemSlug,difficulty,languages,isSample,
            problemUrl:`https://leetcode.com/problems/${problemSlug}/`};
    });
    return normalizeEntries(entries);
}

function renderIndex(entries,eol,languageLimit){
    const lines=["","## Leet2Git problem index"];
    for(const difficulty of difficulties){
        const problems=entries.filter((entry)=>entry.difficulty===difficulty);
        const sampleCount=problems.filter(({isSample})=>isSample).length;
        const problemCount=problems.length-sampleCount;
        lines.push("",`### ${difficulty}`,"",`${problemCount} ${problemCount===1?"problem":"problems"} · `+
            `${sampleCount} development ${sampleCount===1?"sample":"samples"}`);
        if(problems.length){
            lines.push("","| # | Problem | Solutions | Original |","| ---: | --- | --- | --- |");
            for(const entry of problems){
                const folder=submissionFolder(entry);
                const title=markdownText(entry.problemTitle);
                const links=entry.languages.slice(0,languageLimit).map((language)=>`[${language}](./${folder}/solution.${languageExtensions[language]})`);
                const remaining=entry.languages.length-links.length;
                if(remaining){
                    links.push(`[+${remaining}](./${folder}/README.md "${entry.languages.join(", ")}")`);
                }
                lines.push(`| ${entry.problemId} | [${title}](./${folder}/README.md)${entry.isSample?" (sample data)":""} | `+
                    `${links.join(", ")} | [LeetCode](${entry.problemUrl}) |`);
            }
        }
    }
    return `${lines.join(eol)}${eol}`;
}

async function managedBody(entries,cache,eol,languageLimit=visibleLanguageCount){
    const index=renderIndex(entries,eol,languageLimit);
    const seal=await hashManagedContent(`${cache}${eol}${index}`);
    return `${cacheMarker} ${seal} ${cache} -->${eol}${index}`;
}

function markerRange(content){
    const markers=[];
    const cacheLines=[];
    for(const line of content.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/g)){
        const [raw,body,eol]=line;
        const text=line.index===0?body.replace(/^\ufeff/,""):body;
        if(text===startMarker || text===endMarker){
            markers.push({text,start:line.index,end:line.index+raw.length,eol});
        }else if(/<[! \t-]+leet2git(?:[ \t]*:|[ \t._-]+(?:start|end)\b)/i.test(text) ||
            /^[ \t]*leet2git[ \t]*[:._-]+[ \t]*(?:start|end)\b/i.test(text)){
            throw new IndexConflictError("markers","The README has malformed Leet2Git index markers.");
        }
        if(/<!--[ \t]*leet2git-index\b/i.test(text)){
            cacheLines.push(line.index);
        }
    }
    if(!markers.length){
        if(cacheLines.length){
            throw sealConflict();
        }
        return;
    }
    const [start,end]=markers;
    if(markers.length!==2 || start.text!==startMarker || end.text!==endMarker){
        throw new IndexConflictError("markers","The README must contain one Leet2Git start marker followed by one end marker.");
    }
    if(cacheLines.length!==1 || cacheLines[0]!==start.end){
        throw sealConflict();
    }
    return {start:start.end,end:end.start,eol:start.eol};
}

function rememberInspection(content,state,entries=[],section){
    const inspection={state,entries};
    inspectedReadmes.set(inspection,{content,state,section});
    return inspection;
}

export async function inspectReadmeIndex(content){
    if(content===undefined){
        return rememberInspection(content,"missing");
    }
    if(typeof content!=="string" || !content.isWellFormed()){
        throw new IndexConflictError("integrity","The root README is not valid UTF-8 text.");
    }
    const section=markerRange(content);
    if(!section){
        return rememberInspection(content,"unmanaged");
    }
    const body=content.slice(section.start,section.end);
    const [header]=body.split(/\r\n|\r|\n/,1);
    const cache=/^<!-- leet2git-index-v1 [0-9a-f]{64} ([A-Za-z0-9+/=]+) -->$/.exec(header)?.[1];
    if(cache){
        try{
            const entries=decodeEntries(cache);
            if(encodeEntries(entries)!==cache){
                throw sealConflict();
            }
            if(await managedBody(entries,cache,section.eol)===body){
                return rememberInspection(content,"managed",entries,{...section,cache});
            }
            //accept the previous sealed layout until the index rows change
            if(entries.some(({languages})=>languages.length>visibleLanguageCount) &&
                await managedBody(entries,cache,section.eol,Infinity)===body){
                return rememberInspection(content,"managed",entries,{...section,cache});
            }
        }catch{
            //an invalid cached index cannot establish ownership
        }
    }
    throw sealConflict();
}

export async function updateReadmeIndex(content,entries,{allowInitialize=false,inspection}={}){
    let snapshot=inspectedReadmes.get(inspection);
    if(!snapshot || snapshot.content!==content){
        snapshot=inspectedReadmes.get(await inspectReadmeIndex(content));
    }
    if(snapshot.state!=="managed" && allowInitialize!==true){
        throw new IndexConflictError("approvalRequired","Enable README indexing before adding a managed section.");
    }
    const verified=normalizeEntries(entries);
    const cache=encodeEntries(verified);
    const {section}=snapshot;
    if(section?.cache===cache){
        return content;
    }

    const eol=section?.eol??content?.match(/\r\n|\r|\n/)?.[0]??"\n";
    const body=await managedBody(verified,cache,eol);
    if(section){
        //keep the managed markers and every byte around them
        return `${content.slice(0,section.start)}${body}${content.slice(section.end)}`;
    }
    const trailingBreaks=content?.match(/(?:\r\n|\r|\n)+$/)?.[0].match(/\r\n|\r|\n/g).length??0;
    const separator=content && content!=="\ufeff"?eol.repeat(Math.max(0,2-trailingBreaks)):"";
    return `${content??""}${separator}${startMarker}${eol}${body}${endMarker}${eol}`;
}
