export async function readLimitedText(message,limit){
    const reader=message.body?.getReader();
    if(!reader){
        return "";
    }
    const decoder=new TextDecoder("utf-8",{fatal:true});
    let text="";
    try{
        while(true){
            const {done,value}=await reader.read();
            if(done){
                return text+decoder.decode();
            }
            limit-=value.byteLength;
            if(limit<0){
                return;
            }
            text+=decoder.decode(value,{stream:true});
        }
    }finally{
        void reader.cancel().catch(()=>{});
        reader.releaseLock();
    }
}
