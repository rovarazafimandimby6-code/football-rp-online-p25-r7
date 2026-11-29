import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import worker from "../src/cloudflare/worker.js";

const request = (path, init) => new Request("https://p27-cloudflare.test" + path, init);

test("Cloudflare bootstrap exposes a live health endpoint", async () => {
  const response = await worker.fetch(request("/health"), {});
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    status: "live",
    service: "football-rp-online-p27-cloudflare",
    stage: "local-player-identity",
  });
});

test("Cloudflare readiness fails closed when the D1 binding is missing", async () => {
  const response = await worker.fetch(request("/readyz"), {});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).reason, "D1_BINDING_MISSING");
});

test("Cloudflare readiness verifies the D1 binding before reporting ready", async () => {
  const env = {
    P27_DB: {
      prepare(sql) {
        assert.equal(sql, "SELECT 1 AS ok");
        return { first: async () => ({ ok: 1 }) };
      },
    },
  };
  const response = await worker.fetch(request("/readyz"), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.storage, "d1-connected");
  assert.equal(body.stage, "local-player-identity");
});

test("Cloudflare readiness reports D1 failures without exposing internal errors", async () => {
  const env = {
    P27_DB: {
      prepare() {
        return { first: async () => { throw new Error("private database detail"); } };
      },
    },
  };
  const response = await worker.fetch(request("/readyz"), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false,
    status: "not-ready",
    reason: "D1_UNAVAILABLE",
  });
});

test("local player identity routes fail closed when D1 is not configured", async () => {
  const response = await worker.fetch(request("/api/player-identities/reserve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      localProfileKey: "11111111-1111-4111-8111-111111111111",
      localProofSecret: "a".repeat(64),
    }),
  }), {});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "D1_BINDING_MISSING");
});

test("D1 account routes fail closed when persistent storage is missing", async () => {
  const response = await worker.fetch(request("/api/accounts/me"), {});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "D1_BINDING_MISSING");
});


test("unified personal shop API requires D1 and an authenticated account", async () => {
  const missingDb = await worker.fetch(request("/api/shop?shop=player"), {});
  assert.equal(missingDb.status,503);
  assert.equal((await missingDb.json()).error,"D1_BINDING_MISSING");

  const db = { prepare() { return { bind() { return this; }, first: async () => null }; }, batch: async () => [] };
  const anonymousRead = await worker.fetch(request("/api/shop?shop=player"), { P27_DB:db });
  assert.equal(anonymousRead.status,401);
  assert.equal((await anonymousRead.json()).error,"SESSION_EXPIRED");

  const anonymousPurchase = await worker.fetch(request("/api/shop/purchase",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({shop:"player",itemId:"boots-standard",purchaseId:"p27-test-purchase"})
  }),{P27_DB:db});
  assert.equal(anonymousPurchase.status,401);
  assert.equal((await anonymousPurchase.json()).error,"SESSION_EXPIRED");
});

test("player shop routes require configured D1 storage and an authenticated account", async () => {
  const missingDb = await worker.fetch(request("/api/shop/player/catalog"), {});
  assert.equal(missingDb.status, 503);
  assert.equal((await missingDb.json()).error, "D1_BINDING_MISSING");

  const db = { prepare() { return { bind() { return this; }, first: async () => null }; }, batch: async () => [] };
  const anonymous = await worker.fetch(request("/api/shop/player/inventory"), { P27_DB: db });
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).error, "SESSION_EXPIRED");
});

test("player shop write routes require an authenticated account before processing commands", async () => {
  const response = await worker.fetch(request("/api/shop/player/purchase", {
    method: "POST",
    headers: { origin: "https://attacker.example", "content-type": "application/json" },
    body: JSON.stringify({ itemId: "boots-standard", purchaseId: "purchase-1" }),
  }), { P27_DB: { prepare() { return { bind() { return this; }, first: async () => null }; }, batch: async () => [] } });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "ORIGIN_NOT_ALLOWED");
});

test("Cloudflare API allows the Capacitor Android origin with credentialed CORS", async () => {
  const response = await worker.fetch(request("/health", { headers: { origin: "capacitor://localhost" } }), {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "capacitor://localhost");
  assert.equal(response.headers.get("access-control-allow-credentials"), "true");
});

test("Cloudflare API answers Android CORS preflight without reaching D1", async () => {
  const response = await worker.fetch(request("/api/player-identities/reserve", {
    method: "OPTIONS",
    headers: {
      origin: "https://localhost",
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization,content-type",
    },
  }), {});
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://localhost");
  assert.match(response.headers.get("access-control-allow-methods") || "", /POST/);
  assert.match(response.headers.get("access-control-allow-headers") || "", /Authorization/);
});

test("Cloudflare API rejects unconfigured browser origins", async () => {
  const response = await worker.fetch(request("/health", { headers: { origin: "https://attacker.example" } }), {});
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "ORIGIN_NOT_ALLOWED");
});

test("sponsor lifecycle accepts only a separately signed trusted producer event", async () => {
  const body = JSON.stringify({
    action: "settle-installment", contractId: "sponsor-contract-01",
    milestone: "activation", occurredAt: 1795950000000,
  });
  const missingSecret = await worker.fetch(request("/internal/sponsors/lifecycle", {
    method: "POST", headers: { "content-type": "application/json" }, body,
  }), {});
  assert.equal(missingSecret.status, 503);
  assert.equal((await missingSecret.json()).error, "SPONSOR_INGEST_NOT_CONFIGURED");

  const invalidSignature = await worker.fetch(request("/internal/sponsors/lifecycle", {
    method: "POST", headers: {
      "content-type": "application/json",
      "x-p27-signature": `t=${Math.floor(Date.now()/1000)},v1=${"0".repeat(64)}`,
    }, body,
  }), { P27_SPONSOR_INGEST_SECRET: "s".repeat(64) });
  assert.equal(invalidSignature.status, 401);
  assert.equal((await invalidSignature.json()).error, "SPONSOR_INGEST_UNAUTHORIZED");
});

test("sponsor pool funding requires the separate administrator token", async () => {
  const body = JSON.stringify({
    allocationId: "sponsor-fund-0001", poolId: "players",
    sponsorId: "orange", amount: 10000,
  });
  const missingToken = await worker.fetch(request("/internal/sponsors/pools/fund", {
    method: "POST", headers: { "content-type": "application/json" }, body,
  }), {});
  assert.equal(missingToken.status, 503);
  assert.equal((await missingToken.json()).error, "ADMIN_FUNDING_NOT_CONFIGURED");

  const invalidToken = await worker.fetch(request("/internal/sponsors/pools/fund", {
    method: "POST", headers: {
      "content-type": "application/json", authorization: "Bearer " + "x".repeat(64),
    }, body,
  }), { P27_ADMIN_TOKEN: "a".repeat(64) });
  assert.equal(invalidToken.status, 401);
  assert.equal((await invalidToken.json()).error, "ADMIN_UNAUTHORIZED");

  const validToken = "a".repeat(64);
  const authorizedButNoDatabase = await worker.fetch(request("/internal/sponsors/pools/fund", {
    method: "POST", headers: {
      "content-type": "application/json", authorization: "Bearer " + validToken,
    }, body,
  }), { P27_ADMIN_TOKEN: validToken });
  assert.equal(authorizedButNoDatabase.status, 503);
  assert.equal((await authorizedButNoDatabase.json()).error, "D1_BINDING_MISSING");
});

test("payroll and player bonus settlement requires a separate trusted HMAC authority", async () => {
  const body = JSON.stringify({
    clubId: "club-alpha", recipientPlayerId: "FRP-000002",
    paymentId: "salary-week-0001", amount: 250, category: "salary",
  });
  const missingSecret = await worker.fetch(request("/internal/payroll/settlement", {
    method: "POST", headers: { "content-type": "application/json" }, body,
  }), {});
  assert.equal(missingSecret.status, 503);
  assert.equal((await missingSecret.json()).error, "PAYROLL_INGEST_NOT_CONFIGURED");

  const invalidSignature = await worker.fetch(request("/internal/payroll/settlement", {
    method: "POST",
    headers: { "content-type": "application/json", "x-p27-signature": `t=${Math.floor(Date.now() / 1000)},v1=` + "0".repeat(64) },
    body,
  }), { P27_PAYROLL_INGEST_SECRET: "p".repeat(64) });
  assert.equal(invalidSignature.status, 401);
  assert.equal((await invalidSignature.json()).error, "PAYROLL_INGEST_UNAUTHORIZED");
});

test("match reward settlement is server-to-server only and requires the HMAC secret", async () => {
  const body = JSON.stringify({
    accountId: "123e4567-e89b-42d3-a456-426614174000",
    playerId: "FRP-000001",
    match: { matchId: "match-000001", result: "win", minutesPlayedMs: 180000, rating: 7 },
  });
  const missingSecret = await worker.fetch(request("/internal/matches/reward", {
    method: "POST", headers: { "content-type": "application/json" }, body,
  }), {});
  assert.equal(missingSecret.status, 503);
  assert.equal((await missingSecret.json()).error, "MATCH_INGEST_NOT_CONFIGURED");

  const invalidSignature = await worker.fetch(request("/internal/matches/reward", {
    method: "POST",
    headers: { "content-type": "application/json", "x-p27-signature": `t=${Math.floor(Date.now() / 1000)},v1=` + "0".repeat(64) },
    body,
  }), { P27_MATCH_INGEST_SECRET: "s".repeat(64) });
  assert.equal(invalidSignature.status, 401);
  assert.equal((await invalidSignature.json()).error, "MATCH_INGEST_UNAUTHORIZED");

  const wrongMethod = await worker.fetch(request("/internal/matches/reward"), {
    P27_MATCH_INGEST_SECRET: "s".repeat(64),
  });
  assert.equal(wrongMethod.status, 405);
});

test("match room gateway never trusts client-supplied account or career identity", async () => {
  const forwarded = [];
  const stub = {
    async fetch(input, init = {}) {
      const url = typeof input === "string" ? input : input.url;
      const body = init.body ? JSON.parse(init.body) : null;
      forwarded.push({ url, method: init.method || "GET", body });
      return new Response(JSON.stringify({ ok: true, url, body }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    },
  };
  const env = {
    P27_DB: { prepare() { return { bind() { return this; }, first: async () => null }; }, batch: async () => [] },
    P27_MATCH_ROOMS: {
      idFromName(name) { return name; },
      get(name) { assert.match(name, /^[a-f0-9]{12}$/); return stub; },
    },
  };
  const response = await worker.fetch(request("/api/rooms/a1b2c3d4e5f6/join", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      displayName: "Joueur test",
      accountId: "attacker-controlled-account",
      careerPlayerId: "FRP-999999",
    }),
  }), env);
  assert.equal(response.status, 200);
  const call = forwarded.at(-1);
  assert.equal(call.url, "https://match-room.internal/internal/join");
  assert.equal(call.body.accountId, null);
  assert.equal(call.body.careerPlayerId, null);
  assert.equal(call.body.displayName, "Joueur test");
});

test("match room gateway creates a server-generated room ID and ignores client identity fields", async () => {
  const forwarded = [];
  const stub = {
    async fetch(input, init = {}) {
      const body = init.body ? JSON.parse(init.body) : null;
      forwarded.push({ url: typeof input === "string" ? input : input.url, body });
      return new Response(JSON.stringify({ ok: true }), { status: 201 });
    },
  };
  const env = {
    P27_DB: { prepare() { return { bind() { return this; }, first: async () => null }; }, batch: async () => [] },
    P27_MATCH_ROOMS: {
      idFromName(name) { return name; },
      get(name) { assert.match(name, /^[a-f0-9]{12}$/); return stub; },
    },
  };
  const response = await worker.fetch(request("/api/rooms", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Match amical",
      accountId: "forged-account",
      careerPlayerId: "FRP-000000",
    }),
  }), env);
  assert.equal(response.status, 201);
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].url, "https://match-room.internal/internal/create");
  assert.match(forwarded[0].body.roomId, /^[a-f0-9]{12}$/);
  assert.equal(forwarded[0].body.name, "Match amical");
});

test("match room gateway rejects expired authenticated sessions before joining", async () => {
  let objectRequested = false;
  const env = {
    P27_DB: { prepare() { return { bind() { return this; }, first: async () => null }; }, batch: async () => [] },
    P27_MATCH_ROOMS: {
      idFromName(name) { return name; },
      get() { objectRequested = true; throw new Error("SHOULD_NOT_REACH_MATCH_ROOM"); },
    },
  };
  const response = await worker.fetch(request("/api/rooms/a1b2c3d4e5f6/join", {
    method: "POST",
    headers: {
      authorization: "Bearer " + "x".repeat(48),
      "content-type": "application/json",
    },
    body: JSON.stringify({ displayName: "Joueur" }),
  }), env);
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "SESSION_EXPIRED");
  assert.equal(objectRequested, false);
});

test("match room routes fail closed when the D1 binding is missing", async () => {
  const response = await worker.fetch(request("/api/rooms"), {
    P27_MATCH_ROOMS: {
      idFromName(name) { return name; },
      get() { throw new Error("SHOULD_NOT_REACH_MATCH_ROOM"); },
    },
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "D1_BINDING_MISSING");
});

test("default Cloudflare entrypoint rejects untrusted origins before match room mutations", async () => {
  let objectRequested = false;
  const response = await (await import("../src/cloudflare/worker.js")).default.fetch(
    request("/api/rooms", {
      method: "POST",
      headers: {
        origin: "https://attacker.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "Match hostile" }),
    }),
    {
      P27_DB: { prepare() { return { bind() { return this; }, first: async () => null }; }, batch: async () => [] },
      P27_MATCH_ROOMS: {
        idFromName(name) { return name; },
        get() { objectRequested = true; throw new Error("SHOULD_NOT_REACH_MATCH_ROOM"); },
      },
    },
  );
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "ORIGIN_NOT_ALLOWED");
  assert.equal(objectRequested, false);
});


test("account recovery snapshot route is read-only and requires a D1-backed session", async () => {
  const wrongMethod = await worker.fetch(request("/api/account/snapshot", { method: "POST" }), {});
  assert.equal(wrongMethod.status, 405);
  assert.equal((await wrongMethod.json()).error, "METHOD_NOT_ALLOWED");

  const missingDb = await worker.fetch(request("/api/account/snapshot"), {});
  assert.equal(missingDb.status, 503);
  assert.equal((await missingDb.json()).error, "D1_BINDING_MISSING");

  const db = {
    prepare() { return { bind() { return this; }, first: async () => null }; },
    batch: async () => [],
  };
  const anonymous = await worker.fetch(request("/api/account/snapshot"), { P27_DB: db });
  assert.equal(anonymous.status, 401);
  assert.equal((await anonymous.json()).error, "SESSION_EXPIRED");
});


test("club treasury API is read-only and requires an authenticated D1 account",async()=>{
  const missingDb=await worker.fetch(request("/api/clubs/me/finance"),{});
  assert.equal(missingDb.status,503);
  assert.equal((await missingDb.json()).error,"D1_BINDING_MISSING");

  const db={prepare(){return {bind(){return this;},first:async()=>null,all:async()=>({results:[]})};},batch:async()=>[]};
  const anonymous=await worker.fetch(request("/api/clubs/me/finance"),{P27_DB:db});
  assert.equal(anonymous.status,401);
  assert.equal((await anonymous.json()).error,"SESSION_EXPIRED");

  const writeAttempt=await worker.fetch(request("/api/clubs/me/finance",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({amount:999999,direction:"income"})
  }),{P27_DB:db});
  assert.equal(writeAttempt.status,405);
  assert.equal((await writeAttempt.json()).error,"METHOD_NOT_ALLOWED");
});


test("club treasury API returns only the authenticated owner's D1 clubs and recent entries",async()=>{
  const token="authenticated-session-token-000000000000000000";
  const tokenHash=createHash("sha256").update(token).digest("hex");
  const accountId="11111111-1111-4111-8111-111111111111";
  const queries=[];
  const db={
    prepare(sql){
      let values=[];
      const statement={
        bind(...args){values=args;return statement;},
        async first(){
          queries.push({sql,values});
          if(sql.includes("FROM p27_account_sessions")) return {
            id:accountId,username:"player-one",display_name:"Player One",passwordless:1,player_id:"FRP-000001",created_at:1
          };
          return null;
        },
        async all(){
          queries.push({sql,values});
          if(sql.includes("FROM p27_clubs c JOIN p27_club_finance_accounts")) return {
            results:[{clubId:"club-owned",ownershipRevision:2,balance:900,financeRevision:4}]
          };
          if(sql.includes("FROM p27_club_finance_entries e JOIN p27_clubs")) return {
            results:[{id:"entry-1",category:"ticketing",amount:100,direction:"income",description:"Matchday",referenceId:null,balanceAfter:900,createdAt:10}]
          };
          return {results:[]};
        }
      };
      return statement;
    },
    batch:async()=>[]
  };
  const response=await worker.fetch(request("/api/clubs/me/finance",{
    headers:{authorization:"Bearer "+token}
  }),{P27_DB:db});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{clubs:[{
    clubId:"club-owned",balance:900,financeRevision:4,
    recentEntries:[{id:"entry-1",category:"ticketing",amount:100,direction:"income",description:"Matchday",referenceId:null,balanceAfter:900,createdAt:10}]
  }]});
  assert.ok(queries.some(query=>query.sql.includes("FROM p27_account_sessions")&&query.values[0]===tokenHash));
  assert.ok(queries.some(query=>query.sql.includes("c.owner_account_id=?")&&query.values[0]===accountId));
  assert.ok(queries.some(query=>query.sql.includes("c.owner_account_id=?")&&query.values[1]===accountId));
  assert.equal(queries.some(query=>query.values.includes("another-account")),false);
});

test("economic sync route refuses client-submitted ledger operations until trusted settlement exists", async () => {
  const response = await worker.fetch(new Request("https://p27.example.test/api/economy/sync", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      operationId: "client-forged-operation-0001",
      accountId: "attacker-account",
      entries: [{ ownerType: "player", ownerId: "FRP-123456", direction: "credit", category: "match-reward", amount: 999999, currency: "coins" }]
    })
  }), {});
  assert.equal(response.status, 405);
  assert.equal((await response.json()).error, "ECONOMIC_SYNC_NOT_AVAILABLE");
});


test("CAPITAL ONEIR bank routes require a session and reject cross-origin transfers",async()=>{
  const wrongMethod=await worker.fetch(request("/api/bank/transfer",{method:"GET"}),{});
  assert.equal(wrongMethod.status,405);
  assert.equal((await wrongMethod.json()).error,"METHOD_NOT_ALLOWED");
  const missingDb=await worker.fetch(request("/api/bank/me"),{});
  assert.equal(missingDb.status,503);
  assert.equal((await missingDb.json()).error,"D1_BINDING_MISSING");

  const db={prepare(){return {bind(){return this;},first:async()=>null,all:async()=>({results:[]})};},batch:async()=>[]};
  const anonymous=await worker.fetch(request("/api/bank/me"),{P27_DB:db});
  assert.equal(anonymous.status,401);
  assert.equal((await anonymous.json()).error,"SESSION_EXPIRED");

  const anonymousHistory=await worker.fetch(request("/api/bank/history"),{P27_DB:db});
  assert.equal(anonymousHistory.status,401);
  assert.equal((await anonymousHistory.json()).error,"SESSION_EXPIRED");
  const wrongSummaryMethod=await worker.fetch(request("/api/bank/me",{method:"POST"}),{P27_DB:db});
  assert.equal(wrongSummaryMethod.status,405);

  const crossOrigin=await worker.fetch(request("/api/bank/transfer",{
    method:"POST",headers:{origin:"https://attacker.example","content-type":"application/json"},
    body:JSON.stringify({action:"deposit",amount:999999999,requestId:"forged-bank-request"})
  }),{P27_DB:db});
  assert.equal(crossOrigin.status,403);
  assert.equal((await crossOrigin.json()).error,"ORIGIN_NOT_ALLOWED");

  const anonymousWrite=await worker.fetch(request("/api/bank/transfer",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({action:"deposit",amount:100,requestId:"anonymous-bank-01"})
  }),{P27_DB:db});
  assert.equal(anonymousWrite.status,401);
  assert.equal((await anonymousWrite.json()).error,"SESSION_EXPIRED");
});
