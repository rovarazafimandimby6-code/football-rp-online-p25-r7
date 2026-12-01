import test from "node:test";
import assert from "node:assert/strict";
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

test("offline review API requires the configured admin bearer token", async () => {
 const path="/internal/offline-match-submissions";
 const denied=await worker.fetch(request(path,{method:"GET",headers:{authorization:"Bearer wrong-token"}}),{P27_ADMIN_TOKEN:"a".repeat(40)});
 assert.equal(denied.status,401);
 assert.equal((await denied.json()).error,"ADMIN_UNAUTHORIZED");
 const allowed=await worker.fetch(request(path,{method:"GET",headers:{authorization:"Bearer "+"a".repeat(40)}}),{P27_ADMIN_TOKEN:"a".repeat(40)});
 assert.equal(allowed.status,503);
 assert.equal((await allowed.json()).error,"D1_BINDING_MISSING");
});

test("offline review rejects malformed percent-encoded operation IDs with a client error", async () => {
  const token = "a".repeat(40);
  const response = await worker.fetch(request("/internal/offline-match-submissions/%E0%A4%A/review", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ action: "accept" }),
  }), { P27_ADMIN_TOKEN: token, P27_DB: { prepare() { throw new Error("should not reach D1"); } } });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "INVALID_OPERATION_ID" });
});
