const percent=new Intl.NumberFormat("en",{style:"percent",maximumFractionDigits:1});

function element(tag,content){
    const node=document.createElement(tag);
    if(content!==undefined){
        node.textContent=content;
    }
    return node;
}

function table(title,columns,rows){
    const result=element("table");
    const headings=element("tr");
    for(const label of columns){
        const heading=element("th",label);
        heading.scope="col";
        headings.append(heading);
    }
    const header=element("thead");
    header.append(headings);
    const body=element("tbody");
    for(const [label,...counts] of rows){
        const row=element("tr");
        const heading=element("th",label);
        heading.scope="row";
        row.append(heading,...counts.map((count)=>element("td",count)));
        body.append(row);
    }
    result.append(element("caption",title),header,body);
    return result;
}

function distribution(title,counts,total){
    const section=element("section");
    const list=element("ul");
    for(const [name,count] of Object.entries(counts)){
        if(count){
            const row=element("li",`${name} · ${count}`);
            const meter=element("meter");
            meter.max=total;
            meter.value=count;
            meter.setAttribute("aria-hidden","true");
            row.append(meter);
            list.append(row);
        }
    }
    section.append(element("h3",title),list);
    return section;
}

export function renderStatistics(container,{summary,daily,weekly}){
    const {attemptedProblems,solvedProblems,solvedAfterFailure,submissions,accepted,difficulties,results,languages}=summary;
    const totals=element("dl");
    for(const [label,value] of [
        ["Unique problems attempted",attemptedProblems],["Unique problems solved",solvedProblems],
        ["Total submissions",submissions],["Accepted submissions",accepted],
        ["Acceptance rate",submissions?percent.format(accepted/submissions):"—"],
        ["Problems first solved after an earlier unsuccessful attempt",solvedAfterFailure]
    ]){
        totals.append(element("dt",label),element("dd",value));
    }
    container.append(totals);
    if(!submissions){
        container.append(element("p","No sample submissions recorded yet."));
        return;
    }
    const groups=Object.entries(difficulties).map(([name,{attemptedProblems,solvedProblems,submissions}])=>
        [name,attemptedProblems,solvedProblems,submissions]);
    container.append(table("Difficulty",["Level","Attempted","Solved","Submissions"],groups),
        distribution("Submission results",results,submissions),distribution("Programming languages",languages,submissions));
    const activityRows=(activity)=>activity.map(({date,submissions,accepted})=>[date,submissions,accepted]);
    container.append(table("Recent active days (UTC)",["Day","Submissions","Accepted"],activityRows(daily)),
        table("Recent active weeks (UTC)",["Week of Monday","Submissions","Accepted"],activityRows(weekly)));
}
