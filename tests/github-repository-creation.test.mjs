import assert from "node:assert/strict";
import {test} from "node:test";
import {createRepository} from "../src/github/repositories.js";

const accessToken="ghu_test-token";
const repositoryName="Leet2Git.Test_1";
const repository={id:42,owner:{id:7,login:"test-user"},name:repositoryName,default_branch:"main",private:false,visibility:"public"};

for(const visibility of ["public","private"]){
    test(`creates a ${visibility} repository for the authenticated user with a README`,async(context)=>{
        const isPrivate=visibility==="private";
        const fetchMock=context.mock.method(globalThis,"fetch",async()=>Response.json({
            ...repository,private:isPrivate,visibility,html_url:"https://example.com/untrusted"
        },{status:201}));

        assert.deepEqual(await createRepository(accessToken,repositoryName,visibility),{
            id:42,owner:"test-user",ownerId:7,name:repositoryName,defaultBranch:"main",visibility
        });
        assert.equal(fetchMock.mock.callCount(),1);
        const [request]=fetchMock.mock.calls[0].arguments;
        assert.equal(request.url,"https://api.github.com/user/repos");
        assert.equal(request.method,"POST");
        assert.equal(request.headers.get("Authorization"),`Bearer ${accessToken}`);
        assert.equal(request.headers.get("Content-Type"),"application/json");
        assert.equal(request.redirect,"error");
        assert.deepEqual(await request.json(),{
            name:repositoryName,description:"Leet2Git synchronization destination.",private:isPrivate,auto_init:true
        });
    });
}

test("rejects invalid names and visibility before contacting GitHub",async(context)=>{
    const fetchMock=context.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected fetch call."));
    for(const name of [undefined,42,"",".","..","../example","test name","example\n","résumé","example.GIT","repo.wiki","a".repeat(101)]){
        await assert.rejects(createRepository(accessToken,name,"private"),TypeError);
    }
    for(const visibility of [undefined,false,"","internal","Public"]){
        await assert.rejects(createRepository(accessToken,repositoryName,visibility),TypeError);
    }
    assert.equal(fetchMock.mock.callCount(),0);
});

test("preserves safe errors for authentication and permission failures",async(context)=>{
    for(const status of [401,403]){
        const fetchMock=context.mock.method(globalThis,"fetch",async()=>new Response(accessToken,{status}));
        await assert.rejects(createRepository(accessToken,repositoryName,"private"),(error)=>{
            assert.equal(error.status,status);
            assert.equal(error.rateLimited,undefined);
            assert.equal(error.outcomeUnknown,undefined);
            assert.doesNotMatch(error.message,/ghu_test-token/);
            return true;
        });
        assert.equal(fetchMock.mock.callCount(),1);
        fetchMock.mock.restore();
    }
});

test("distinguishes a repository name conflict from other validation errors",async(context)=>{
    const errors=[
        {resource:"Repository",field:"name",code:"custom",message:"name already exists on this account"},
        {resource:"Repository",field:"name",code:"invalid",message:"invalid name"}
    ];
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>Response.json({errors:[errors.shift()]},{status:422}));

    await assert.rejects(createRepository(accessToken,repositoryName,"private"),{status:422,nameConflict:true});
    await assert.rejects(createRepository(accessToken,repositoryName,"private"),(error)=>{
        assert.equal(error.status,422);
        assert.equal(error.nameConflict,undefined);
        return true;
    });
    assert.equal(fetchMock.mock.callCount(),2);
});

test("recognizes primary and secondary API rate limits",async(context)=>{
    const responses=[
        new Response(null,{status:429}),
        new Response(null,{status:403,headers:{"X-RateLimit-Remaining":"0"}}),
        new Response(null,{status:403,headers:{"Retry-After":"60"}}),
        Response.json({message:"You have exceeded a secondary rate limit."},{status:403})
    ];
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>responses.shift());

    for(const status of [429,403,403,403]){
        await assert.rejects(createRepository(accessToken,repositoryName,"private"),{status,rateLimited:true});
    }
    assert.equal(fetchMock.mock.callCount(),4);
});

test("marks a lost response as uncertain without retrying the POST",async(context)=>{
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>{
        throw new Error("Response interrupted.");
    });

    await assert.rejects(createRepository(accessToken,repositoryName,"private"),{outcomeUnknown:true});
    assert.equal(fetchMock.mock.callCount(),1);
});

test("marks a GitHub server error as uncertain without retrying the POST",async(context)=>{
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>new Response(null,{status:502}));

    await assert.rejects(createRepository(accessToken,repositoryName,"private"),{status:502,outcomeUnknown:true});
    assert.equal(fetchMock.mock.callCount(),1);
});

test("treats unexpected creation responses as uncertain",async(context)=>{
    const responses=[
        new Response("invalid JSON",{status:201}),
        Response.json(null,{status:201}),
        Response.json(repository),
        Response.json({...repository,id:0},{status:201}),
        Response.json({...repository,owner:{id:7,login:"//example.com"}},{status:201}),
        Response.json({...repository,owner:{login:"test-user"}},{status:201}),
        Response.json({...repository,name:"Other"},{status:201}),
        Response.json({...repository,default_branch:" "},{status:201}),
        Response.json({...repository,private:true},{status:201}),
        Response.json({...repository,visibility:"internal"},{status:201})
    ];
    const responseCount=responses.length;
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>responses.shift());

    for(let index=0;index<responseCount;index++){
        await assert.rejects(createRepository(accessToken,repositoryName,"public"),{outcomeUnknown:true});
    }
    assert.equal(fetchMock.mock.callCount(),responseCount);
});
