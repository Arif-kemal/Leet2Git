import {markdownText,submissionFolder} from "./submission-files.js";
import {
    languageExtensions,normalizeOutcome,normalizeProblem,normalizeSubmission,selectSubmission,submissionOutcome,validateLanguageRecord
} from "./submission.js";

const readmeName="README.md";
const metadataName=".leet2git.json";
const languageNames=Object.keys(languageExtensions).sort();

function solutionName(language){
    return `solution.${languageExtensions[language]}`;
}

function problemIdentity({problemId,problemTitle,problemSlug,difficulty,problemUrl}){
    return {id:problemId,title:problemTitle,slug:problemSlug,difficulty,url:problemUrl};
}

function pathsForProblem({id,slug,difficulty}){
    const folder=submissionFolder({problemId:id,problemSlug:slug,difficulty});
    const readmePath=`${folder}/${readmeName}`;
    const solutionPaths=Object.fromEntries(languageNames.map((language)=>[language,`${folder}/${solutionName(language)}`]));
    return {folder,metadataPath:`${folder}/${metadataName}`,readmePath,solutionPaths};
}

export function managedSubmissionPaths(submission){
    return pathsForProblem(problemIdentity(normalizeProblem(submission)));
}

export async function hashManagedContent(content){
    const bytes=typeof content==="string"?new TextEncoder().encode(content):content;
    const hash=await crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(hash),(byte)=>byte.toString(16).padStart(2,"0")).join("");
}

function outcomeLabel({status,submissionUrl}){
    return submissionUrl?`[${status}](${submissionUrl})`:status;
}

function readmeContent(problem,languages){
    const lines=[`# ${problem.id}. ${markdownText(problem.title)}`,"",`- **Difficulty** ${problem.difficulty}`,
        `- [Original LeetCode problem](${problem.url})`,""];
    if(Object.values(languages)[0].retained.isSample){
        lines.push("> This problem contains development sample data.","");
    }
    lines.push("| Language | Retained solution | Latest submission outcome |","| --- | --- | --- |");
    for(const language of languageNames){
        const record=languages[language];
        if(record){
            lines.push(`| [${language}](./${solutionName(language)}) | ${outcomeLabel(record.retained)} | ${outcomeLabel(record.latest)} |`);
        }
    }
    return `${lines.join("\n")}\n`;
}

function makeMetadata(problem,languages,readmeHash){
    const metadata={version:1,problem,languages:{},files:{[readmeName]:readmeHash}};
    for(const language of languageNames){
        if(Object.hasOwn(languages,language)){
            const {retained,latest,latestUnsuccessful}=languages[language];
            const record={retained:normalizeOutcome(retained,problem.slug),latest:normalizeOutcome(latest,problem.slug)};
            if(latestUnsuccessful){
                record.latestUnsuccessful=normalizeOutcome(latestUnsuccessful,problem.slug);
            }
            metadata.languages[language]=record;
            metadata.files[solutionName(language)]=record.retained.codeHash;
        }
    }
    return metadata;
}

function metadataContent(metadata){
    return `${JSON.stringify(metadata,null,2)}\n`;
}

function checkLanguageRecords(languages,problemSlug){
    const entries=Object.entries(languages);
    if(!entries.length){
        throw new TypeError("Metadata requires at least one language.");
    }
    const trackedIds=new Map();
    let sample;
    for(const [language,record] of entries){
        if(!Object.hasOwn(languageExtensions,language)){
            throw new TypeError("Metadata contains an unsupported language.");
        }
        validateLanguageRecord(record,problemSlug);
        for(const {submissionId,isSample} of Object.values(record)){
            sample??=isSample;
            if(isSample!==sample || (trackedIds.has(submissionId) && trackedIds.get(submissionId)!==language)){
                throw new TypeError("Metadata contains conflicting submissions.");
            }
            trackedIds.set(submissionId,language);
        }
    }
}

export async function parseManagedMetadata(content,submission){
    try{
        const {problem:storedProblem,languages}=JSON.parse(content);
        const problem=problemIdentity(normalizeProblem(submission??{
            problemId:storedProblem.id,problemTitle:storedProblem.title,problemSlug:storedProblem.slug,
            difficulty:storedProblem.difficulty,problemUrl:storedProblem.url
        }));
        checkLanguageRecords(languages,problem.slug);
        const readmeHash=await hashManagedContent(readmeContent(problem,languages));
        const metadata=makeMetadata(problem,languages,readmeHash);
        //one canonical form detects ambiguous keys, unknown fields, and formatting edits
        if(metadataContent(metadata)===content){
            return metadata;
        }
    }catch{
        //metadata copied or altered outside Leet2Git cannot establish ownership
    }
    throw new TypeError("The Leet2Git metadata is corrupted or inconsistent with this problem.");
}

export function getManagedFiles(metadata,submission){
    const {readmePath,solutionPaths}=managedSubmissionPaths(submission);
    const files=[{path:readmePath,hash:metadata.files[readmeName]}];
    for(const language of languageNames){
        if(Object.hasOwn(metadata.languages,language)){
            files.push({path:solutionPaths[language],hash:metadata.files[solutionName(language)]});
        }
    }
    return files;
}

export async function planManagedSubmission(input,previous){
    const submission=normalizeSubmission(input);
    const {language,code,submissionId,isSample}=submission;
    const problem=problemIdentity(submission);
    const {metadataPath,readmePath,solutionPaths}=pathsForProblem(problem);
    const languages=previous?.languages??{};
    for(const [savedLanguage,record] of Object.entries(languages)){
        if(record.retained.isSample!==isSample){
            throw new TypeError("Sample submissions and real submissions cannot share a managed problem.");
        }
        if(savedLanguage!==language && Object.values(record).some((outcome)=>outcome.submissionId===submissionId)){
            throw new TypeError("This submission ID is already tracked for a different language.");
        }
    }
    const codeHash=await hashManagedContent(code);
    const outcome=submissionOutcome(submission,codeHash);
    const {record,changed,replaceSolution}=selectSubmission(languages[language],outcome);
    if(!changed){
        return {changed:false,files:[]};
    }

    const nextLanguages={...languages,[language]:record};
    const readme=readmeContent(problem,nextLanguages);
    const readmeHash=await hashManagedContent(readme);
    const files=[];
    if(replaceSolution){
        files.push({path:solutionPaths[language],content:code});
    }
    if(previous?.files[readmeName]!==readmeHash){
        files.push({path:readmePath,content:readme});
    }
    const metadata=makeMetadata(problem,nextLanguages,readmeHash);
    files.push({path:metadataPath,content:metadataContent(metadata)});
    return {changed:true,files,metadata};
}
