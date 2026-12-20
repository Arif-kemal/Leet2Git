import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {existsSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";

const checkout=resolve(process.argv[2]??".");
const repetitions=Number(process.argv[3]??15);
if(!Number.isSafeInteger(repetitions) || repetitions<1 || repetitions>100){
    throw new Error("Choose between 1 and 100 benchmark repetitions.");
}
const moduleUrl=(path)=>pathToFileURL(resolve(checkout,path)).href;
globalThis.fetch=async()=>{throw new Error("Live network requests are disabled in the synchronization benchmark.");};
const fixtureTime=Date.parse("2026-01-01T12:00:00Z");
Date.now=()=>fixtureTime;
const {getSampleSubmission}=await import(moduleUrl("dev/submission-samples.js"));
const {enqueueSync}=await import(moduleUrl("src/storage/sync-queue.js"));
const cacheModule="src/github/git-object-cache.js";
const cacheStats=existsSync(resolve(checkout,cacheModule))?(await import(moduleUrl(cacheModule))).gitObjectCacheStats:undefined;
const networkMs=100;
const branch="development";
const account="Arif-kemal";
const target="Leet2Git-Creation-Test";
const pause=()=>new Promise((resolve)=>setImmediate(resolve));
let workerNumber=0;

function objectId(type,content){
    const bytes=Buffer.from(content);
    return createHash("sha1").update(`${type} ${bytes.length}\0`).update(bytes).digest("hex");
}

function gitFixture(counter){
    const files=new Map([["README.md","# Benchmark repository\n"],["NOTES.md","Personal notes\n"]]);
    const objects={trees:new Map(),blobs:new Map(),commits:new Map()};
    function tree(folder,contents){
        const entries=[];
        const subfolders=new Set();
        for(const [path,content] of contents){
            if(!path.startsWith(folder)){
                continue;
            }
            const name=path.slice(folder.length);
            const slash=name.indexOf("/");
            if(slash!==-1){
                subfolders.add(name.slice(0,slash));
                continue;
            }
            const bytes=Buffer.from(content);
            const sha=objectId("blob",bytes);
            objects.blobs.set(sha,{sha,encoding:"base64",content:bytes.toString("base64"),size:bytes.length});
            entries.push({path:name,mode:"100644",type:"blob",sha,size:bytes.length});
        }
        for(const path of subfolders){
            entries.push({path,mode:"040000",type:"tree",sha:tree(`${folder}${path}/`,contents)});
        }
        entries.sort((first,second)=>Buffer.compare(Buffer.from(first.path+(first.type==="tree"?"/":"")),
            Buffer.from(second.path+(second.type==="tree"?"/":""))));
        const body=Buffer.concat(entries.flatMap(({mode,path,sha})=>[Buffer.from(`${mode.replace(/^0/,"")} ${path}\0`),Buffer.from(sha,"hex")]));
        const sha=objectId("tree",body);
        objects.trees.set(sha,{sha,tree:entries,truncated:false});
        return sha;
    }
    function commit(root,parents=[]){
        const sha=objectId("commit",JSON.stringify([root,parents]));
        const data={sha,tree:{sha:root},parents:parents.map((sha)=>({sha}))};
        objects.commits.set(sha,data);
        return data;
    }
    let head=commit(tree("",files)).sha;
    const staged=new Map();
    function reference(){
        return {ref:`refs/heads/${branch}`,object:{type:"commit",sha:head}};
    }
    return {
        files,
        async request(method,path,request){
            if(path===`/git/ref/heads/${branch}`){
                return Response.json(reference());
            }
            if(path===`/branches/${branch}`){
                return Response.json({name:branch,protected:false,commit:{sha:head}});
            }
            const match=/^\/git\/(trees|blobs|commits)\/([a-f0-9]{40})$/.exec(path);
            if(method==="GET" && match){
                const value=objects[match[1]].get(match[2]);
                assert.ok(value,"Unknown Git object requested.");
                counter.objectReads++;
                return Response.json(value);
            }
            if(method==="POST" && path==="/git/trees"){
                const body=await request.json();
                assert.equal(body.base_tree,objects.commits.get(head).tree.sha);
                const next=new Map(files);
                for(const {path,content,mode,type} of body.tree){
                    assert.equal(type,"blob");
                    assert.equal(mode,"100644");
                    assert.ok(next.get(path)!==content,"A write included unchanged file contents.");
                    next.set(path,content);
                }
                const sha=tree("",next);
                staged.set(sha,next);
                return Response.json({sha},{status:201});
            }
            if(method==="POST" && path==="/git/commits"){
                const {tree,parents}=await request.json();
                assert.deepEqual(parents,[head]);
                assert.ok(staged.has(tree));
                return Response.json(commit(tree,parents),{status:201});
            }
            assert.equal(`${method} ${path}`,`PATCH /git/refs/heads/${branch}`);
            const {sha,force}=await request.json();
            assert.equal(force,false);
            const candidate=objects.commits.get(sha);
            assert.deepEqual(candidate.parents,[{sha:head}]);
            head=sha;
            for(const [path,content] of staged.get(candidate.tree.sha)){
                files.set(path,content);
            }
            counter.commits++;
            return Response.json(reference());
        }
    };
}

async function createFixture(){
    //distinct account and repository IDs keep each measurement independent
    const number=++workerNumber;
    const counters={reads:0,writes:0,objectReads:0,localGets:0,localWrites:0,sessionOps:0,commits:0};
    const user={id:42+number,login:account};
    const repository={id:10000+number,owner:user,name:target,default_branch:branch,private:true,archived:false,disabled:false,
        permissions:{push:true}};
    const other={...repository,id:20000+number,name:"Ordinary-Repository"};
    const selected={accountId:user.id,id:repository.id,owner:account,name:target,defaultBranch:branch,visibility:"private"};
    const token="ghu_benchmark_fixture";
    const local={[`githubRepository:${user.id}`]:selected};
    const session={githubSession:{accessToken:token,user,expiresAt:Date.now()+3600000}};
    const listeners={};
    const event=(name)=>({addListener(callback){listeners[name]=callback;}});
    const alarms=new Map();
    const storageArea=(data,isLocal)=>({
        async setAccessLevel(){},
        async get(key){
            counters[isLocal?"localGets":"sessionOps"]++;
            const keys=key==null?Object.keys(data):typeof key==="string"?[key]:Array.isArray(key)?key:Object.keys(key);
            const defaults=key && typeof key==="object" && !Array.isArray(key)?key:{};
            return Object.fromEntries(keys.filter((name)=>Object.hasOwn(data,name) || Object.hasOwn(defaults,name))
                .map((name)=>[name,structuredClone(Object.hasOwn(data,name)?data[name]:defaults[name])]));
        },
        async set(items){
            counters[isLocal?"localWrites":"sessionOps"]++;
            Object.assign(data,structuredClone(items));
        },
        async remove(key){
            counters[isLocal?"localWrites":"sessionOps"]++;
            for(const name of Array.isArray(key)?key:[key]){
                delete data[name];
            }
        }
    });
    const id="abcdefghijklmnopabcdefghijklmnop";
    const origin=`chrome-extension://${id}`;
    const sender={id,origin,url:`${origin}/src/popup/popup.html`,frameId:0};
    globalThis.chrome={
        storage:{local:storageArea(local,true),session:storageArea(session,false)},
        management:{getSelf:async()=>({installType:"development"})},
        alarms:{onAlarm:event("alarm"),async create(name,{when}){alarms.set(name,{name,scheduledTime:when});},
            async get(name){return alarms.get(name);},async getAll(){return [...alarms.values()];},
            async clear(name){return alarms.delete(name);}},
        runtime:{id,getURL:(path)=>`${origin}/${path}`,onMessage:event("message"),onStartup:event("startup"),
            onInstalled:event("installed"),sendMessage:async()=>{}}
    };
    const git=gitFixture(counters);
    const repoPath=`/repos/${account}/${target}`;
    const unexpected=[];
    globalThis.fetch=async(request)=>{
        try{
            const {origin,pathname,search}=new URL(request.url);
            assert.equal(origin,"https://api.github.com");
            counters[request.method==="GET"?"reads":"writes"]++;
            if(pathname==="/user" && request.method==="GET"){
                return Response.json(user);
            }
            if(pathname==="/user/installations" && request.method==="GET"){
                assert.equal(search,"?per_page=100");
                return Response.json({installations:[{id:77,permissions:{contents:"write"}}]});
            }
            if(pathname==="/user/installations/77/repositories" && request.method==="GET"){
                assert.equal(search,"?per_page=100");
                return Response.json({repositories:[repository,other]});
            }
            if(pathname===repoPath && request.method==="GET"){
                return Response.json(repository);
            }
            assert.ok(pathname.startsWith(`${repoPath}/`),"A request targeted an unexpected repository.");
            return await git.request(request.method,pathname.slice(repoPath.length),request);
        }catch{
            unexpected.push(true);
            return new Response(null,{status:418});
        }
    };
    await import(`${moduleUrl("src/background/service-worker.js")}?sync-benchmark=${number}`);
    await pause();

    function message(data){
        return new Promise((resolve,reject)=>{
            if(!listeners.message(data,sender,resolve)){
                reject(new Error("The service worker rejected a benchmark message."));
            }
        });
    }
    async function submit(sampleKey,status="synced"){
        const result=await message({type:"github.syncSample",accountId:user.id,repositoryId:repository.id,sampleKey});
        assert.equal(result?.status,status,"Unexpected synchronization result in the benchmark.");
        return result;
    }
    return {counters,git,unexpected,message,submit,
        enable:()=>message({type:"github.setReadmeIndex",accountId:user.id,repositoryId:repository.id,enabled:true}),
        selectOther:()=>message({type:"github.selectRepository",accountId:user.id,repositoryId:other.id}),
        seedQueue:(sampleKey)=>enqueueSync({accountId:user.id,repository:selected,submission:getSampleSubmission(sampleKey)})};
}

const scenarios=[
    {name:"First submission",run:(fixture)=>fixture.submit("wrong-answer"),commits:1},
    {name:"New accepted solution",prepare:(fixture)=>fixture.submit("accepted"),run:(fixture)=>fixture.submit("newer-accepted"),commits:1},
    {name:"Failure after accepted",prepare:(fixture)=>fixture.submit("accepted"),run:(fixture)=>fixture.submit("time-limit"),commits:1},
    {name:"Duplicate submission",prepare:(fixture)=>fixture.submit("newer-accepted"),run:(fixture)=>fixture.submit("duplicate","unchanged"),commits:0},
    {name:"Additional language",prepare:(fixture)=>fixture.submit("accepted"),run:(fixture)=>fixture.submit("javascript"),commits:1},
    {name:"README index update",async prepare(fixture){
        assert.equal((await fixture.enable()).readmeIndexEnabled,true);
        assert.equal((await fixture.submit("accepted")).indexUpdated,true);
    },async run(fixture){
        assert.equal((await fixture.submit("javascript")).indexUpdated,true);
    },commits:1},
    {name:"Three queued submissions",async prepare(fixture){
        await fixture.seedQueue("wrong-answer");
        await fixture.seedQueue("runtime-error");
    },run:(fixture)=>fixture.submit("accepted"),commits:3},
    {name:"Repository selection change",prepare:(fixture)=>fixture.message("github.repositories"),async run(fixture){
        assert.equal((await fixture.selectOther()).selected?.name,"Ordinary-Repository");
    },commits:0}
];

async function measure(scenario){
    const fixture=await createFixture();
    await scenario.prepare?.(fixture);
    await pause();
    const before={...fixture.counters};
    const cacheBefore=cacheStats?.();
    const start=performance.now();
    await scenario.run(fixture);
    await pause();
    const localMs=performance.now()-start;
    assert.deepEqual(fixture.unexpected,[],"The benchmark encountered an unhandled mocked GitHub request.");
    assert.ok(fixture.git.files.get("NOTES.md")==="Personal notes\n","The benchmark detected unexpected changes to notes.");
    const metrics=Object.fromEntries(Object.entries(fixture.counters).map(([key,value])=>[key,value-before[key]]));
    if(cacheBefore){
        const {hits,misses}=cacheStats();
        metrics.cacheHits=hits-cacheBefore.hits;
        metrics.cacheMisses=misses-cacheBefore.misses;
    }
    assert.equal(metrics.commits,scenario.commits);
    const fileFingerprint=createHash("sha256").update(JSON.stringify([...fixture.git.files].sort(([first],[second])=>
        first<second?-1:first>second?1:0))).digest("hex");
    return {metrics,localMs,fileFingerprint};
}

function median(values){
    values.sort((first,second)=>first-second);
    const middle=Math.floor(values.length/2);
    return values.length%2===1?values[middle]:(values[middle-1]+values[middle])/2;
}

const rows=[];
for(const scenario of scenarios){
    await measure(scenario);
    const measurements=[];
    for(let repetition=0;repetition<repetitions;repetition++){
        measurements.push(await measure(scenario));
    }
    const {metrics,fileFingerprint}=measurements[0];
    assert.ok(measurements.every((sample)=>JSON.stringify(sample.metrics)===JSON.stringify(metrics) &&
        sample.fileFingerprint===fileFingerprint),"Mock counts or resulting files changed across repetitions.");
    const requests=metrics.reads+metrics.writes;
    rows.push({scenario:scenario.name,requests,...metrics,localStorageOps:metrics.localGets+metrics.localWrites,
        medianLocalMs:Number(median(measurements.map(({localMs})=>localMs)).toFixed(2)),simulatedNetworkMs:requests*networkMs,fileFingerprint});
}
console.log(JSON.stringify({repetitions,networkMsPerRequest:networkMs,rows},null,2));
