export const languageExtensions=Object.freeze({Python:"py",C:"c","C++":"cpp",Java:"java",JavaScript:"js"});
const languageNames=new Map(Object.keys(languageExtensions).map((language)=>[language.toLowerCase(),language]));
languageNames.set("python3","Python");
languageNames.set("cpp","C++");
languageNames.set("js","JavaScript");
const statuses=["Accepted","Wrong Answer","Runtime Error","Time Limit Exceeded","Memory Limit Exceeded","Compile Error"];
const outcomeFields=["submissionId","submittedAt","status","isSample","codeHash","submissionUrl"];

function isProblemSlug(slug){
    return typeof slug==="string" && /^[a-z0-9]/.test(slug) && !/[^a-z0-9-]/.test(slug) && !slug.endsWith("-");
}

export function normalizeProblem({problemId,problemTitle,problemSlug,difficulty,problemUrl}={}){
    if(!Number.isSafeInteger(problemId) || problemId<=0 || !isProblemSlug(problemSlug) || !["Easy","Medium","Hard"].includes(difficulty)){
        throw new TypeError("Submissions require a valid problem ID, slug, and difficulty.");
    }
    if(typeof problemTitle!=="string" || !problemTitle.isWellFormed() || !problemTitle.trim() || /[\x00-\x1f\x7f]/.test(problemTitle)){
        throw new TypeError("The problem title must be a single line of text.");
    }
    const canonicalUrl=`https://leetcode.com/problems/${problemSlug}/`;
    if(problemUrl!==canonicalUrl && problemUrl!==canonicalUrl.slice(0,-1)){
        throw new TypeError("The original problem URL must match the LeetCode problem slug.");
    }
    return {problemId,problemTitle:problemTitle.trim(),problemSlug,difficulty,problemUrl:canonicalUrl};
}

function normalizeTimestamp(value){
    if(typeof value!=="string" || !value.endsWith("Z") || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)){
        throw new TypeError("The submission timestamp must be in ISO 8601 UTC format.");
    }
    const date=new Date(value);
    if(!Number.isFinite(date.getTime()) || date.toISOString().slice(0,19)!==value.slice(0,19)){
        throw new TypeError("The submission timestamp is invalid.");
    }
    return date.toISOString();
}

function normalizeAttempt({submissionId,submittedAt,status,isSample,submissionUrl},problemSlug){
    if(typeof submissionId!=="string" || !submissionId || submissionId.length>128 || /[^a-z0-9._-]/i.test(submissionId) ||
        !/^[a-z0-9]/i.test(submissionId) || typeof isSample!=="boolean"){
        throw new TypeError("Submissions require a stable ID and an explicit sample marker.");
    }
    const statusValue=typeof status==="string" && status.trim().toLowerCase();
    const statusName=statuses.find((name)=>name.toLowerCase()===statusValue);
    if(!statusName){
        throw new TypeError("The submission must have a supported completed status.");
    }
    const attempt={submissionId,submittedAt:normalizeTimestamp(submittedAt),status:statusName,isSample};
    if(submissionUrl!==undefined){
        const canonicalUrl=`https://leetcode.com/problems/${problemSlug}/submissions/${submissionId}/`;
        if(isSample || !isProblemSlug(problemSlug) || !/^[1-9]/.test(submissionId) || /[^0-9]/.test(submissionId) ||
            (submissionUrl!==canonicalUrl && submissionUrl!==canonicalUrl.slice(0,-1))){
            throw new TypeError("The personal submission URL must match a real LeetCode problem and submission ID.");
        }
        attempt.submissionUrl=canonicalUrl;
    }
    return attempt;
}

export function normalizeSubmission(input){
    const problem=normalizeProblem(input);
    const {language,code}=input;
    const languageName=typeof language==="string" && languageNames.get(language.trim().toLowerCase());
    if(!languageName){
        throw new TypeError("The submission programming language is unsupported.");
    }
    if(typeof code!=="string" || !code.trim() || !code.isWellFormed() || code.includes("\0")){
        throw new TypeError("The submission requires UTF-8 solution text.");
    }
    return {...problem,...normalizeAttempt(input,problem.problemSlug),language:languageName,code};
}

export function normalizeOutcome(input,problemSlug){
    if(!input || typeof input.codeHash!=="string" || input.codeHash.length!==64 || /[^0-9a-f]/.test(input.codeHash)){
        throw new TypeError("The submission outcome requires a SHA-256 code hash.");
    }
    return {...normalizeAttempt(input,problemSlug),codeHash:input.codeHash};
}

export function submissionOutcome(submission,codeHash){
    return normalizeOutcome({...submission,codeHash},submission.problemSlug);
}

export function compareOutcomes(first,second){
    if(first.submittedAt!==second.submittedAt){
        return first.submittedAt>second.submittedAt?1:-1;
    }
    //equal timestamps use the ID as a lexical tie-breaker, independent of request order
    return first.submissionId===second.submissionId?0:first.submissionId>second.submissionId?1:-1;
}

function sameOutcome(first,second){
    return !!first && !!second && outcomeFields.every((field)=>first[field]===second[field]);
}

export function validateLanguageRecord(record,problemSlug){
    const {retained,latest,latestUnsuccessful}=record??{};
    if(!retained || !latest || Object.keys(record).some((key)=>!["retained","latest","latestUnsuccessful"].includes(key))){
        throw new TypeError("The stored submission outcomes are invalid.");
    }
    const outcomes=latestUnsuccessful===undefined?[retained,latest]:[retained,latest,latestUnsuccessful];
    const tracked=new Map();
    for(const outcome of outcomes){
        const normalized=normalizeOutcome(outcome,problemSlug);
        const known=tracked.get(outcome.submissionId);
        if(!sameOutcome(outcome,normalized) || Object.keys(outcome).some((field)=>!outcomeFields.includes(field)) ||
            (known && !sameOutcome(known,outcome))){
            throw new TypeError("The stored submission outcomes are inconsistent.");
        }
        tracked.set(outcome.submissionId,outcome);
    }
    if(compareOutcomes(latest,retained)<0 ||
        ((latest.status==="Accepted" || retained.status!=="Accepted") && !sameOutcome(latest,retained)) ||
        (latest.status!=="Accepted" && !sameOutcome(latest,latestUnsuccessful)) ||
        (latestUnsuccessful && (latestUnsuccessful.status==="Accepted" || compareOutcomes(latestUnsuccessful,latest)>0))){
        throw new TypeError("The stored retained, latest, and unsuccessful outcomes disagree.");
    }
}

function newest(current,incoming){
    return !current || compareOutcomes(incoming,current)>0?incoming:current;
}

export function selectSubmission(previous,incoming){
    const tracked=[previous?.retained,previous?.latest,previous?.latestUnsuccessful];
    const sameId=tracked.find((outcome)=>outcome?.submissionId===incoming.submissionId);
    if(sameId){
        if(!sameOutcome(sameId,incoming)){
            throw new TypeError("The submission ID conflicts with an already tracked submission.");
        }
        return {record:previous,changed:false,replaceSolution:false};
    }

    const accepted=incoming.status==="Accepted";
    const previousRetained=previous?.retained;
    const retainedAccepted=previousRetained?.status==="Accepted";
    //a failed attempt should never replace a working solution
    const retained=accepted===retainedAccepted?newest(previousRetained,incoming):accepted?incoming:previousRetained;
    const latest=newest(previous?.latest,incoming);
    const latestUnsuccessful=accepted?previous?.latestUnsuccessful:newest(previous?.latestUnsuccessful,incoming);
    const changed=retained!==previousRetained || latest!==previous?.latest || latestUnsuccessful!==previous?.latestUnsuccessful;
    if(!changed){
        return {record:previous,changed:false,replaceSolution:false};
    }
    const record={retained,latest};
    if(latestUnsuccessful){
        record.latestUnsuccessful=latestUnsuccessful;
    }
    return {record,changed:true,replaceSolution:retained.codeHash!==previousRetained?.codeHash};
}
