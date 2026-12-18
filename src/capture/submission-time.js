const months=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
const dateAndTime=/^(?:(\d{4})-(\d{2})-(\d{2})[T ]|([a-z]{3})\s+(\d{1,2}),\s+(\d{4}),?\s+)(\d{1,2}):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?(?:\s*([AP]M))?(?:\s*(UTC|GMT|Z|[+-]\d{2}:?\d{2}))?$/i;
const machineTime=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/;
const day=86400000;

function parseTime(value){
    const match=typeof value==="string" && value.match(dateAndTime);
    if(!match){
        return;
    }
    const [,year,month,date,monthName,dayOfMonth,englishYear,hour,minute,second,fraction,period,zone]=match;
    const monthNumber=month??months.indexOf(monthName.toLowerCase())+1;
    const hourNumber=Number(hour);
    if(period && (hourNumber<1 || hourNumber>12)){
        return;
    }
    const hours=period?hourNumber%12+(period.toUpperCase()==="PM"?12:0):hourNumber;
    const pad=(number)=>String(number).padStart(2,"0");
    const iso=`${year??englishYear}-${pad(monthNumber)}-${pad(date??dayOfMonth)}T${pad(hours)}:${minute}:${second??"00"}.${(fraction??"").padEnd(3,"0")}Z`;
    //use UTC here only to verify the calendar fields without the browser's local zone
    const calendar=new Date(iso);
    const wallTime=calendar.getTime();
    if(!Number.isFinite(wallTime) || calendar.toISOString()!==iso){
        return;
    }
    let offset=0;
    if(zone?.startsWith("+") || zone?.startsWith("-")){
        const hours=Number(zone.slice(1,3)),minutes=Number(zone.slice(-2));
        if(hours>23 || minutes>59){
            return;
        }
        offset=(zone[0]==="-"?-1:1)*(hours*60+minutes)*60000;
    }
    const precision=fraction?10**(3-fraction.length):second?1000:60000;
    return {wallTime,localIso:iso.slice(0,-1),precision,instant:zone?wallTime-offset:undefined};
}

export function readSubmissionTime(displayed,dateTime){
    const time=parseTime(displayed);
    if(!time){
        throw new TypeError("Look for a valid submission date and time on LeetCode, such as Dec 18, 2026 14:43, then press Alt+G again.");
    }
    let {instant}=time;
    if(dateTime!==undefined){
        const machine=typeof dateTime==="string" && machineTime.test(dateTime) && parseTime(dateTime);
        if(!machine){
            throw new TypeError("LeetCode's machine-readable submission time is invalid. Reopen the result and press Alt+G again.");
        }
        const sameTime=(first,second)=>Math.floor(first/time.precision)===Math.floor(second/time.precision);
        const agrees=machine.instant===undefined?sameTime(time.wallTime,machine.wallTime):instant===undefined?
            Math.abs(time.wallTime-machine.instant)<day:sameTime(instant,machine.instant);
        if(!agrees){
            throw new TypeError("LeetCode shows two different times for this submission. Reopen the result and press Alt+G again.");
        }
        instant=machine.instant??instant;
    }
    const timeZoneInferred=instant===undefined;
    if(timeZoneInferred){
        //local iso uses the offset on this date and chooses the earlier instant during a repeated hour
        const local=new Date(time.localIso);
        const wall=new Date(time.wallTime);
        if(local.getDate()!==wall.getUTCDate() || local.getHours()!==wall.getUTCHours() ||
            local.getMinutes()!==wall.getUTCMinutes() || local.getSeconds()!==wall.getUTCSeconds()){
            throw new TypeError("The displayed submission time falls in a clock change gap in your browser's time zone.");
        }
        instant=local.getTime();
    }
    const timestamp=new Date(instant).toISOString();
    if(timestamp.length!==24){
        throw new TypeError("The submission date falls outside the supported range.");
    }
    return {timestamp,timeZoneInferred};
}
