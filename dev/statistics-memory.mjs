export function createMemoryStatistics(){
    const records=new Map();
    const operations={reads:0,writes:0,transactions:0};
    const faults={};
    let pending=Promise.resolve();
    function transact(mode,work){
        const result=pending.then(async()=>{
            operations.transactions++;
            const staged=new Map();
            const value=await work({
                async get(key){
                    operations.reads++;
                    const name=JSON.stringify(key);
                    return structuredClone(staged.get(name)??records.get(name));
                },
                async put(key,value){
                    operations.writes++;
                    if(mode!=="readwrite" || faults.write?.(key)){
                        throw new Error("Simulated statistics transaction failure.");
                    }
                    staged.set(JSON.stringify(key),structuredClone(value));
                },
                async recent(prefix,limit){
                    const start=`${JSON.stringify(prefix).slice(0,-1)},`;
                    return [...records.keys()].filter((key)=>key.startsWith(start)).sort().reverse().slice(0,limit)
                        .map((key)=>({date:JSON.parse(key).at(-1),...structuredClone(records.get(key))}));
                }
            });
            for(const [key,value] of staged){
                records.set(key,value);
            }
            return value;
        });
        pending=result.catch(()=>{});
        return result;
    }
    return {transact,records,operations,faults};
}
