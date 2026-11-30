import test from "node:test";
import assert from "node:assert/strict";
import {createMailboxScheduler,nextMailboxDelay,replaceAccountSnapshot} from "../src/lib/mailbox-scheduler.ts";
test("a mailbox job is coalesced and active account jobs never overlap",async()=>{
 const run=createMailboxScheduler<number>(()=>1);
 let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 const order:string[]=[];
 const first=run("a","INBOX",0,async()=>{order.push("first");await gate;return 1;});
 assert.equal(first,run("a","inbox",2,async()=>99));
 const low=run("b","INBOX",0,async()=>{order.push("low");return 2;});
 const high=run("a","Sent",2,async()=>{order.push("high");return 3;});
 release();
 assert.deepEqual(await Promise.all([first,low,high]),[1,2,3]);
 assert.deepEqual(order,["first","high","low"]);
});
test("different accounts may work concurrently but same account is serialized",async()=>{
 const run=createMailboxScheduler<number>(()=>2);
 let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 const order:string[]=[];
 const a=run("a","INBOX",1,async()=>{order.push("a");await gate;return 1;});
 const b=run("a","Sent",2,async()=>{order.push("sent");return 2;});
 const c=run("b","INBOX",0,async()=>{order.push("b");return 3;});
 await c;assert.deepEqual(order,["a","b"]);release();await Promise.all([a,b]);assert.deepEqual(order,["a","b","sent"]);
});
test("backoff and historical catch-up are bounded",()=>{
 assert.equal(nextMailboxDelay(300_000,0,true,1,true),3000);
 assert.equal(nextMailboxDelay(300_000,0,true,4,true),300_000);
 assert.equal(nextMailboxDelay(300_000,3,false,0,true),60_000);
 assert.equal(nextMailboxDelay(300_000,99,false,0,true),300_000);
 assert.equal(nextMailboxDelay(300_000,0,true,1,false),300_000);
});
test("a late account snapshot cannot replace other accounts",()=>{
 const a={accountId:"a",receivedAt:"2026-11-29",id:"old"};
 const b={accountId:"b",receivedAt:"2026-11-30",id:"b"};
 const next={...a,id:"new"};
 assert.deepEqual(replaceAccountSnapshot([a,b],"a",[next]),[b,next]);
});
