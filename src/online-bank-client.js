const OWNER_TYPES = new Set(["player", "club"]);
const ACTIONS = new Set(["deposit", "withdraw"]);
const validAmount = value => Number.isSafeInteger(value) && value > 0 && value <= 1_000_000_000;
const validRequestId = value => typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9._:-]{7,95}$/.test(value);

/** Authenticated client for the D1-backed CAPITAL ONEIR savings endpoints. */
export class OnlineBankClient {
  constructor({ baseUrl = "", fetchImpl = globalThis.fetch, accountClient = null } = {}) {
    this.baseUrl = String(baseUrl).replace(/\/$/, "");
    this.fetchImpl = fetchImpl;
    this.accountClient = accountClient;
  }

  async request(path, { method = "GET", body } = {}) {
    if (typeof this.fetchImpl !== "function") throw new Error("FETCH_UNAVAILABLE");
    const token = typeof this.accountClient?.token === "string" ? this.accountClient.token : null;
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      credentials: "include",
      headers: {
        ...(body ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    let data = null;
    try { data = await response.json(); } catch { /* handled below */ }
    if (!response.ok) throw new Error(data?.error || data?.reason || `HTTP_${response.status}`);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("INVALID_BANK_RESPONSE");
    return data;
  }

  async getSummary(ownerType = "player") {
    if (!OWNER_TYPES.has(ownerType)) throw new Error("INVALID_BANK_OWNER_TYPE");
    return this.request(`/api/bank/me?ownerType=${encodeURIComponent(ownerType)}`);
  }

  async getHistory(ownerType = "player", { limit = 50, before = null } = {}) {
    if (!OWNER_TYPES.has(ownerType) || !Number.isSafeInteger(limit) || limit < 1 || limit > 200 ||
        (before !== null && (!Number.isSafeInteger(before) || before < 0 || before > 8640000000000000))) {
      throw new Error("INVALID_BANK_PAGINATION");
    }
    const params = new URLSearchParams({ ownerType, limit: String(limit) });
    if (before !== null) params.set("before", String(before));
    return this.request(`/api/bank/history?${params}`);
  }

  async transfer({ ownerType = "player", action, amount, requestId } = {}) {
    if (!OWNER_TYPES.has(ownerType) || !ACTIONS.has(action) || !validAmount(amount) || !validRequestId(requestId)) {
      throw new Error("INVALID_BANK_TRANSFER");
    }
    return this.request("/api/bank/transfer", {
      method: "POST",
      body: { ownerType, action, amount, requestId }
    });
  }
}
