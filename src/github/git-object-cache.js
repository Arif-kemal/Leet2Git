const maxEntries=128;
const maxBytes=512*1024;
const maxEntryBytes=64*1024;
const lifetime=5*60*1000;
const encoder=new TextEncoder();
const kinds=new Set(["commit","tree","metadata","proof"]);
let hits=0;
let misses=0;

export function gitObjectCacheStats(){
    return {hits,misses};
}

export function createGitObjectCache(){
    const entries=new Map();
    let bytes=0;

    function remove(key){
        const entry=entries.get(key);
        if(entry){
            bytes-=entry.size;
            entries.delete(key);
        }
    }

    function scope(accountId,repositoryId){
        if(!Number.isSafeInteger(accountId) || accountId<=0 || !Number.isSafeInteger(repositoryId) || repositoryId<=0){
            return;
        }
        function key(kind,sha){
            if(kinds.has(kind) && typeof sha==="string" && [40,64].includes(sha.length) && !/[^0-9a-f]/.test(sha)){
                return `${accountId}/${repositoryId}/${kind}/${sha}`;
            }
        }
        return {
            get(kind,sha){
                const name=key(kind,sha);
                const entry=entries.get(name);
                if(entry && Date.now()<entry.expiresAt){
                    entries.delete(name);
                    entries.set(name,entry);
                    hits++;
                    return JSON.parse(entry.payload);
                }
                remove(name);
                misses++;
            },
            set(kind,sha,value){
                const name=key(kind,sha);
                if(!name){
                    return;
                }
                remove(name);
                let payload;
                try{
                    payload=JSON.stringify(value);
                }catch{
                    return;
                }
                if(payload===undefined || payload.length>maxEntryBytes){
                    return;
                }
                const size=encoder.encode(payload).length+name.length;
                if(size>maxEntryBytes){
                    return;
                }
                entries.set(name,{payload,size,expiresAt:Date.now()+lifetime});
                bytes+=size;
                while(entries.size>maxEntries || bytes>maxBytes){
                    remove(entries.keys().next().value);
                }
            }
        };
    }

    function clear(){
        entries.clear();
        bytes=0;
    }

    return {scope,clear};
}
