import test from "node:test";
import assert from "node:assert/strict";
import { OnlineBankClient } from "../src/online-bank-client.js";

function response(status, payload) {
  return { ok:status >= 200 && status < 300, status, async json(){ return payload; } };
}

test("online bank client sends authenticated owner-scoped summary and history requests", async()=>{
  const calls=[];
  const accountClient={token:"a".repeat(48)};
  const client=new OnlineBankClient({baseUrl:"https://api.example.test/",accountClient,fetchImpl:async(url,init)=>{calls.push({url,init});return response(200,{ok:true});}});
  await client.getSummary("club");
  await client.getHistory("player",{limit:25,before:1_700_000_000_000});
  assert.equal(calls[0].url,"https://api.example.test/api/bank/me?ownerType=club");
  assert.equal(calls[0].init.credentials,"include");
  assert.equal(calls[0].init.headers.authorization,"Bearer "+"a".repeat(48));
  assert.match(calls[1].url,/ownerType=player/);
  assert.match(calls[1].url,/limit=25/);
  assert.match(calls[1].url,/before=1700000000000/);
});

test("online bank transfer sends only owner type and validated request facts",async()=>{
  let sent;
  const client=new OnlineBankClient({fetchImpl:async(url,init)=>{sent={url,init};return response(200,{ok:true,duplicate:false});}});
  const result=await client.transfer({ownerType:"player",action:"deposit",amount:125,requestId:"bank-request-0001"});
  assert.equal(result.ok,true);
  assert.equal(sent.url,"/api/bank/transfer");
  assert.deepEqual(JSON.parse(sent.init.body),{ownerType:"player",action:"deposit",amount:125,requestId:"bank-request-0001"});
  assert.equal(Object.hasOwn(JSON.parse(sent.init.body),"ownerId"),false);
});

test("online bank client rejects invalid pagination and transfer data before network access",async()=>{
  let calls=0;
  const client=new OnlineBankClient({fetchImpl:async()=>{calls++;return response(200,{ok:true});}});
  await assert.rejects(client.getHistory("player",{limit:201}),/INVALID_BANK_PAGINATION/);
  await assert.rejects(client.getHistory("player",{before:Number.MAX_SAFE_INTEGER}),/INVALID_BANK_PAGINATION/);
  await assert.rejects(client.transfer({ownerType:"club",action:"deposit",amount:0,requestId:"bad"}),/INVALID_BANK_TRANSFER/);
  await assert.rejects(client.getSummary("admin"),/INVALID_BANK_OWNER_TYPE/);
  assert.equal(calls,0);
});

test("online bank client surfaces server rejection and malformed responses",async()=>{
  const rejected=new OnlineBankClient({fetchImpl:async()=>response(409,{reason:"insufficient-funds"})});
  await assert.rejects(rejected.getSummary("player"),/insufficient-funds/);
  const malformed=new OnlineBankClient({fetchImpl:async()=>response(200,null)});
  await assert.rejects(malformed.getSummary("player"),/INVALID_BANK_RESPONSE/);
});
