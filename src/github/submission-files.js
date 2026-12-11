import {languageExtensions} from "./submission.js";

const difficulties=["Easy","Medium","Hard"];

export function isSafeSubmissionPath(path){
    return typeof path==="string" && path.split("/").every((part)=>part.length<=255 &&
        /^[a-z0-9]/i.test(part) && !/[^a-z0-9._-]/i.test(part) && !part.endsWith(".") &&
        !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part));
}

export function submissionFolder({problemId,problemSlug,difficulty}){
    const folder=`${difficulty}/${String(problemId).padStart(4,"0")}-${problemSlug}`;
    if(!isSafeSubmissionPath(folder)){
        throw new TypeError("The generated submission paths are unsafe.");
    }
    return folder;
}

export function markdownText(value){
    if(typeof value!=="string" || !value.trim() || !value.isWellFormed() || /[\x00-\x1f\x7f]/.test(value)){
        throw new TypeError("Submission titles and statuses must be single lines of text.");
    }
    return value.replace(/[\\`*_{}\[\]<>()!&|~#]/g,"\\$&");
}

export function generateSubmissionFiles({problemId,problemTitle,problemSlug,difficulty,language,status,problemUrl,code,isSample=false}){
    if(!Number.isSafeInteger(problemId) || problemId<=0 || typeof problemSlug!=="string" ||
        !/^[a-z0-9]/.test(problemSlug) || /[^a-z0-9-]/.test(problemSlug) || problemSlug.endsWith("-") ||
        !difficulties.includes(difficulty) || language!=="Python"){
        throw new TypeError("Submission paths require a valid problem ID, slug, difficulty, and supported language.");
    }
    if(problemUrl!==`https://leetcode.com/problems/${problemSlug}/`){
        throw new TypeError("The original problem URL must match the LeetCode problem slug.");
    }
    if(typeof code!=="string" || !code.trim() || !code.isWellFormed() || code.includes("\0") || typeof isSample!=="boolean"){
        throw new TypeError("Submissions require UTF-8 solution text and a valid sample marker.");
    }

    const folder=submissionFolder({problemId,problemSlug,difficulty});
    const solutionName=`solution.${languageExtensions.Python}`;
    const solutionPath=`${folder}/${solutionName}`;
    const readmePath=`${folder}/README.md`;
    const readme=`# ${problemId}. ${markdownText(problemTitle)}

- **Difficulty** ${difficulty}
- **Language** ${language}
- **Submission status** ${markdownText(status)}${isSample?" (sample data)":""}

- [Solution](./${solutionName})
- [Original LeetCode problem](${problemUrl})
${isSample?"\nThis development sample demonstrates Leet2Git synchronization.\n":""}`;
    return [{path:solutionPath,content:code},{path:readmePath,content:readme}];
}
