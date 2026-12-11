import {isGitHubCredentialPair} from "./token-lifecycle.js";

export const accessTokenSafetyMarginMs=30000;

const messages={
    disconnected:"This GitHub session is disconnected.",
    missingCredentials:"This GitHub session has no credentials.",
    cooldown:"GitHub credential renewal is cooling down.",
    refreshExpired:"The GitHub refresh token expired. Connect again.",
    refreshFailed:"GitHub credentials could not be renewed.",
    reauthorizationRequired:"This GitHub session needs reauthorization.",
    rotationUncertain:"GitHub credential rotation could not be confirmed. Connect again.",
    staleSession:"The GitHub session changed during credential renewal."
};

export function credentialRefreshPolicy({credentials,state,retryAt}={},now=Date.now()){
    if(state==="disconnected" || state==="reauthorizationRequired" || state==="refreshFailed"){
        return state;
    }
    if(!isGitHubCredentialPair(credentials)){
        return "missingCredentials";
    }
    if(credentials.expiresAt-now>accessTokenSafetyMarginMs){
        return "accessUsable";
    }
    if(credentials.refreshExpiresAt<=now){
        return "refreshExpired";
    }
    if(retryAt>now){
        return "cooldown";
    }
    return credentials.expiresAt>now?"accessExpiring":"accessExpired";
}

function sessionError(code,details={}){
    return Object.assign(new Error(messages[code]),{code,...details});
}

function retryTiming(error){
    const {retryAt,retryAfterMs}=error??{};
    return {...(Number.isSafeInteger(retryAt) && retryAt>=0?{retryAt}:{}),
        ...(Number.isSafeInteger(retryAfterMs) && retryAfterMs>=0?{retryAfterMs}:{})};
}

function credentialUnit(accountId,{accessToken,refreshToken,expiresAt,refreshExpiresAt}={}){
    return Object.freeze({accountId,credentials:Object.freeze({accessToken,refreshToken,expiresAt,refreshExpiresAt})});
}

function sharesToken(first,second){
    return first.accessToken===second.accessToken || first.refreshToken===second.refreshToken;
}

export function createCredentialSession({refresh,now=Date.now}){
    let current={state:"missingCredentials"};
    const retiredTokens=new Map();

    function usesRetiredToken({accessToken,refreshToken}){
        return retiredTokens.has(accessToken) || retiredTokens.has(refreshToken);
    }

    function pruneRetiredTokens(instant){
        for(const [token,expiresAt] of retiredTokens){
            if(expiresAt<=instant){
                retiredTokens.delete(token);
            }
        }
    }

    function retireActiveCredentials(){
        const credentials=current.unit?.credentials;
        if(credentials){
            retiredTokens.set(credentials.accessToken,credentials.refreshExpiresAt);
            retiredTokens.set(credentials.refreshToken,credentials.refreshExpiresAt);
        }
    }

    function replace({accountId,credentials}){
        const unit=credentialUnit(accountId,credentials??undefined);
        if(!Number.isSafeInteger(accountId) || accountId<=0 || !isGitHubCredentialPair(unit.credentials)){
            throw new TypeError("A GitHub session requires a verified account and complete expiring credentials.");
        }
        const previous=current.unit;
        if(previous && sharesToken(previous.credentials,unit.credentials)){
            const sameUnit=previous.accountId===accountId && Object.keys(unit.credentials).every((key)=>
                previous.credentials[key]===unit.credentials[key]);
            if(sameUnit){
                return;
            }
            throw new TypeError("Use fresh GitHub credentials when replacing a session.");
        }
        pruneRetiredTokens(now());
        if(usesRetiredToken(unit.credentials)){
            throw new TypeError("Use fresh GitHub credentials when replacing a session.");
        }
        retireActiveCredentials();
        current={state:"active",unit};
    }

    function disconnect(){
        retireActiveCredentials();
        current={state:"disconnected"};
    }

    function checkCurrent(generation){
        if(current!==generation){
            throw sessionError("staleSession");
        }
    }

    function requireReauthorization(timing){
        retireActiveCredentials();
        current={state:"reauthorizationRequired",timing:{...timing,reauthorizationRequired:true}};
    }

    function handleFailure(generation,error){
        checkCurrent(generation);
        const timing=retryTiming(error);
        const phase=["beforeDispatch","afterDispatch"].includes(error?.phase)?{phase:error.phase}:{};
        if(error?.outcomeUnknown!==false){
            requireReauthorization(timing);
            throw sessionError("rotationUncertain",{...timing,...phase,outcomeUnknown:true,reauthorizationRequired:true});
        }
        if(error.reauthorizationRequired===true){
            requireReauthorization(timing);
            const code=error.code==="refreshExpired" && phase.phase==="beforeDispatch"?"refreshExpired":"reauthorizationRequired";
            throw sessionError(code,{...timing,...phase,outcomeUnknown:false,reauthorizationRequired:true});
        }
        const retryable=error.retryable===true && error.phase==="beforeDispatch";
        if(retryable){
            const relativeDeadline=Math.min(now()+(timing.retryAfterMs??0),Number.MAX_SAFE_INTEGER);
            generation.retryAt=Math.max(timing.retryAt??0,relativeDeadline);
        }else{
            retireActiveCredentials();
            current={state:"refreshFailed",timing};
        }
        throw sessionError("refreshFailed",{...timing,...phase,outcomeUnknown:false,retryable});
    }

    function refreshGeneration(generation){
        const {accountId,credentials}=generation.unit;
        //publish the flight before invoking the adapter, including if it reenters synchronously
        generation.flight=Promise.resolve().then(()=>{
            const instant=now();
            checkCurrent(generation);
            if(credentials.refreshExpiresAt<=instant){
                throw sessionError("refreshExpired",{phase:"beforeDispatch",outcomeUnknown:false,reauthorizationRequired:true});
            }
            return refresh(credentials);
        }).then((value)=>{
            checkCurrent(generation);
            let unit;
            try{
                unit=credentialUnit(accountId,value??undefined);
            }catch{
                //a malformed result must leave the old generation unusable after a possible rotation
            }
            const rotated=unit?.credentials;
            const instant=now();
            checkCurrent(generation);
            pruneRetiredTokens(instant);
            if(!isGitHubCredentialPair(rotated) || rotated.expiresAt-instant<=accessTokenSafetyMarginMs ||
                sharesToken(rotated,credentials) || usesRetiredToken(rotated)){
                requireReauthorization();
                throw sessionError("rotationUncertain",{outcomeUnknown:true,reauthorizationRequired:true});
            }
            retireActiveCredentials();
            current={state:"active",unit};
            return unit;
        },(error)=>handleFailure(generation,error)).finally(()=>{
            generation.flight=undefined;
        });
        return generation.flight;
    }

    function getCredentials(){
        const generation=current;
        if(generation.flight){
            return generation.flight;
        }
        const {state,unit,retryAt,timing}=generation;
        const policy=credentialRefreshPolicy({credentials:unit?.credentials,state,retryAt},now());
        if(policy==="accessUsable"){
            return Promise.resolve(unit);
        }
        if(policy==="accessExpiring" || policy==="accessExpired"){
            return refreshGeneration(generation);
        }
        return Promise.reject(sessionError(policy,policy==="cooldown"?{retryAt}:timing));
    }

    return {replace,disconnect,getCredentials};
}
