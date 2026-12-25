import assert from "node:assert/strict";
import { test } from "node:test";
import { getRepository, githubRequest } from "../src/github/api.js";

test("gets public repository information from GitHub",async(context)=>{
    const repository={full_name:"Leet2Git-Community/Leet2Git",private:false};
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>Response.json(repository));

    assert.deepEqual(await getRepository("Leet2Git-Community","Leet2Git"),repository);
    assert.equal(fetchMock.mock.callCount(),1);
    const [request]=fetchMock.mock.calls[0].arguments;
    assert.equal(request.url,"https://api.github.com/repos/Leet2Git-Community/Leet2Git");
    assert.equal(request.method,"GET");
    assert.equal(request.headers.get("Accept"),"application/vnd.github+json");
    assert.equal(request.headers.get("X-GitHub-Api-Version"),"2026-03-10");
});

test("forwards request options and parses JSON values",async(context)=>{
    const fetchMock=context.mock.method(globalThis,"fetch",async()=>Response.json(false));
    const body=JSON.stringify({name:"example"});
    const headers=new Headers({accept:"application/json","content-type":"application/json"});

    assert.equal(await githubRequest("/example?preview=true",{method:"POST",headers,body}),false);
    assert.equal(fetchMock.mock.callCount(),1);
    const [request]=fetchMock.mock.calls[0].arguments;
    assert.equal(request.url,"https://api.github.com/example?preview=true");
    assert.equal(request.method,"POST");
    assert.equal(await request.text(),body);
    assert.equal(request.headers.get("Accept"),"application/json");
    assert.equal(request.headers.get("Content-Type"),"application/json");
    assert.equal(request.headers.get("X-GitHub-Api-Version"),"2026-03-10");
    assert.equal(headers.has("X-GitHub-Api-Version"),false);
});

for(const status of [200,204]){
    test(`returns null for an empty HTTP ${status} success`,async(context)=>{
        context.mock.method(globalThis,"fetch",async()=>new Response(null,{status}));

        assert.equal(await githubRequest("/example"),null);
    });
}

test("reports invalid JSON in a successful response",async(context)=>{
    context.mock.method(globalThis,"fetch",async()=>new Response("invalid JSON"));

    await assert.rejects(githubRequest("/example"),{message:/JSON/i});
});

test("rejects invalid repository arguments before fetching",async(context)=>{
    const fetchMock=context.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected fetch call."));
    const invalidArguments=[
        [undefined,"Leet2Git"],
        ["","Leet2Git"],
        [" ","Leet2Git"],
        ["owner/other","Leet2Git"],
        ["Arif-kemal",42],
        ["Arif-kemal",""],
        ["Arif-kemal"," "],
        ["Arif-kemal","../example"],
        ["Arif-kemal",".."]
    ];

    for(const [owner,repo] of invalidArguments){
        await assert.rejects(getRepository(owner,repo),TypeError);
    }
    assert.equal(fetchMock.mock.callCount(),0);
});

test("rejects invalid API paths before fetching",async(context)=>{
    const fetchMock=context.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected fetch call."));

    for(const path of [undefined,"repos/example","https://api.github.com/repos/example","//example.com/repos"]){
        await assert.rejects(githubRequest(path),TypeError);
    }
    assert.equal(fetchMock.mock.callCount(),0);
});

test("rejects an invalid request header without exposing its value",async(context)=>{
    const fetchMock=context.mock.method(globalThis,"fetch",()=>assert.fail("Unexpected fetch call."));
    const headers={Authorization:"invalid\nheader-value"};

    await assert.rejects(githubRequest("/example",{headers}),(error)=>{
        assert.ok(error instanceof TypeError);
        assert.doesNotMatch(error.message,/header-value/);
        return true;
    });
    assert.equal(fetchMock.mock.callCount(),0);
});

for(const status of [401,403,404,429,500]){
    test(`preserves HTTP ${status} on a failed repository lookup`,async(context)=>{
        context.mock.method(globalThis,"fetch",async()=>new Response("untrusted-error-detail",{status}));

        await assert.rejects(getRepository("Leet2Git-Community","Leet2Git"),(error)=>{
            assert.equal(error.status,status);
            assert.match(error.message,new RegExp(`HTTP ${status}`));
            assert.doesNotMatch(error.message,/untrusted-error-detail/);
            return true;
        });
    });
}

test("cancels the unread body of a failed HTTP response",async(context)=>{
    let canceled=false;
    const body=new ReadableStream({
        cancel(){
            canceled=true;
        }
    });
    context.mock.method(globalThis,"fetch",async()=>new Response(body,{status:500}));

    await assert.rejects(githubRequest("/example"),{status:500});
    assert.equal(canceled,true);
});

test("reports a network failure separately from an HTTP error",async(context)=>{
    context.mock.method(globalThis,"fetch",async()=>{
        throw new TypeError("untrusted-error-detail");
    });

    await assert.rejects(getRepository("Leet2Git-Community","Leet2Git"),(error)=>{
        assert.equal(error.status,undefined);
        assert.match(error.message,/network/i);
        assert.doesNotMatch(error.message,/untrusted-error-detail/);
        return true;
    });
});

test("reports a network failure while reading a response body",async(context)=>{
    const body=new ReadableStream({
        start(controller){
            controller.error(new Error("Response interrupted."));
        }
    });
    context.mock.method(globalThis,"fetch",async()=>new Response(body));

    await assert.rejects(githubRequest("/example"),(error)=>{
        assert.equal(error.status,undefined);
        assert.match(error.message,/network.*reading/i);
        return true;
    });
});
