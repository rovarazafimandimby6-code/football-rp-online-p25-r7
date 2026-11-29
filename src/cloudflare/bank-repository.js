const ACCOUNT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CLUB_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/i;
const MAX_TRANSFER = 1_000_000_000;
const MAX_SAVINGS = 1_000_000_000_000;

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/** D1 savings ledger. Caller must supply the authenticated account, never a client-selected owner. */
export class D1BankRepository {
  constructor(db, { now = () => Date.now() } = {}) {
    if (!db || typeof db.prepare !== "function" || typeof db.batch !== "function")
      throw new Error("D1_DATABASE_BINDING_REQUIRED");
    this.db = db;
    this.now = now;
  }

  async resolveOwner(accountId, ownerType = "player") {
    if (typeof accountId !== "string" || !ACCOUNT_ID_RE.test(accountId))
      throw new Error("INVALID_ACCOUNT_ID");
    if (ownerType === "player") {
      const identity = await this.db.prepare(
        "SELECT player_id AS ownerId FROM p27_player_identities WHERE account_id=?"
      ).bind(accountId).first();
      return identity ? { ownerType, ownerId: identity.ownerId } : null;
    }
    if (ownerType === "club") {
      const club = await this.db.prepare(
        "SELECT club_id AS ownerId FROM p27_clubs WHERE owner_account_id=?"
      ).bind(accountId).first();
      return club ? { ownerType, ownerId: club.ownerId } : null;
    }
    throw new Error("INVALID_BANK_OWNER_TYPE");
  }

  async summary(accountId, ownerType = "player") {
    const owner = await this.resolveOwner(accountId, ownerType);
    if (!owner) return { ok:false, reason:ownerType === "club" ? "club-not-found" : "player-not-found" };
    const savings = await this.db.prepare(
      "SELECT balance,revision FROM p27_bank_savings_accounts WHERE owner_type=? AND owner_id=?"
    ).bind(owner.ownerType, owner.ownerId).first();
    let currentBalance = 0;
    if (ownerType === "player") {
      const row = await this.db.prepare(
        "SELECT coins AS balance FROM p27_player_progression WHERE account_id=?"
      ).bind(accountId).first();
      currentBalance = Number(row?.balance ?? 0);
    } else {
      const row = await this.db.prepare(
        "SELECT balance FROM p27_club_finance_accounts WHERE club_id=?"
      ).bind(owner.ownerId).first();
      currentBalance = Number(row?.balance ?? 0);
    }
    return {
      ok:true, ownerType, ownerId:owner.ownerId, currency:"coins",
      currentBalance, savingsBalance:Number(savings?.balance ?? 0),
      savingsRevision:Number(savings?.revision ?? 0)
    };
  }

  async history(accountId, ownerType = "player", { limit = 50, before = null } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 ||
        (before !== null && (!Number.isSafeInteger(before) || before < 0 || before > 8640000000000000)))
      throw new Error("INVALID_BANK_PAGINATION");
    const owner = await this.resolveOwner(accountId, ownerType);
    if (!owner) return { ok:false, reason:ownerType === "club" ? "club-not-found" : "player-not-found" };
    const savingsOwnerId = "bank:" + owner.ownerId;
    const sql = before === null
      ? "SELECT o.operation_id AS id, e0.category, e0.amount, " +
        "CASE WHEN e1.owner_id=? THEN 'deposit' ELSE 'withdraw' END AS action, o.created_at AS createdAt " +
        "FROM p27_economic_operations o " +
        "JOIN p27_economic_entries e0 ON e0.operation_id=o.operation_id AND e0.entry_index=0 " +
        "JOIN p27_economic_entries e1 ON e1.operation_id=o.operation_id AND e1.entry_index=1 " +
        "WHERE o.account_id=? AND o.owner_type=? AND o.owner_id=? AND o.operation_type='bank-transfer' " +
        "ORDER BY o.created_at DESC,o.server_version DESC LIMIT ?"
      : "SELECT o.operation_id AS id, e0.category, e0.amount, " +
        "CASE WHEN e1.owner_id=? THEN 'deposit' ELSE 'withdraw' END AS action, o.created_at AS createdAt " +
        "FROM p27_economic_operations o " +
        "JOIN p27_economic_entries e0 ON e0.operation_id=o.operation_id AND e0.entry_index=0 " +
        "JOIN p27_economic_entries e1 ON e1.operation_id=o.operation_id AND e1.entry_index=1 " +
        "WHERE o.account_id=? AND o.owner_type=? AND o.owner_id=? AND o.operation_type='bank-transfer' AND o.created_at<? " +
        "ORDER BY o.created_at DESC,o.server_version DESC LIMIT ?";
    const rows = before === null
      ? await this.db.prepare(sql).bind(savingsOwnerId,accountId,ownerType,owner.ownerId,limit).all()
      : await this.db.prepare(sql).bind(savingsOwnerId,accountId,ownerType,owner.ownerId,new Date(before).toISOString(),limit).all();
    return { ok:true, ownerType, ownerId:owner.ownerId, entries:rows?.results || [] };
  }

  async transfer(accountId, { ownerType = "player", action, amount, requestId } = {}) {
    if (typeof accountId !== "string" || !ACCOUNT_ID_RE.test(accountId))
      throw new Error("INVALID_ACCOUNT_ID");
    if (!["player","club"].includes(ownerType) || !["deposit","withdraw"].includes(action) ||
        !Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_TRANSFER ||
        typeof requestId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,95}$/.test(requestId))
      return { ok:false, reason:"invalid-bank-transfer" };
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < 0) return { ok:false, reason:"invalid-time" };
    const owner = await this.resolveOwner(accountId, ownerType);
    if (!owner) return { ok:false, reason:ownerType === "club" ? "club-not-found" : "player-not-found" };
    const at = new Date(now).toISOString();
    await this.db.prepare(
      "INSERT INTO p27_bank_savings_accounts (owner_type,owner_id,balance,revision,created_at,updated_at) " +
      "VALUES (?,?,0,0,?,?) ON CONFLICT(owner_type,owner_id) DO NOTHING"
    ).bind(ownerType,owner.ownerId,at,at).run();

    const operationId = "bank-" + await sha256Hex(ownerType + ":" + owner.ownerId + ":" + requestId);
    const payloadHash = await sha256Hex(JSON.stringify({
      accountId, ownerType, ownerId:owner.ownerId, action, amount, requestId
    }));
    const prior = await this.db.prepare(
      "SELECT payload_hash FROM p27_economic_operations WHERE operation_id=?"
    ).bind(operationId).first();
    if (prior) {
      if (prior.payload_hash !== payloadHash) return { ok:false, reason:"bank-operation-id-conflict" };
      const current = await this.summary(accountId, ownerType);
      return { ...current, duplicate:true };
    }

    const isDeposit = action === "deposit";
    const sourceDirection = isDeposit ? "debit" : "credit";
    const savingsDirection = isDeposit ? "credit" : "debit";
    const category = isDeposit ? "bank-deposit" : "bank-withdrawal";
    const savingsOwnerId = "bank:" + owner.ownerId;
    let sourceUpdate;
    if (ownerType === "player") {
      sourceUpdate = isDeposit
        ? this.db.prepare(
          "UPDATE p27_player_progression SET coins=coins-?,revision=revision+1,updated_at=? " +
          "WHERE account_id=? AND coins>=? AND EXISTS (SELECT 1 FROM p27_bank_savings_accounts WHERE owner_type='player' AND owner_id=? AND balance+?<=?)"
        ).bind(amount,at,accountId,amount,owner.ownerId,amount,MAX_SAVINGS)
        : this.db.prepare(
          "UPDATE p27_player_progression SET coins=coins+?,revision=revision+1,updated_at=? " +
          "WHERE account_id=? AND coins+?<=1000000000 AND EXISTS (SELECT 1 FROM p27_bank_savings_accounts WHERE owner_type='player' AND owner_id=? AND balance>=?)"
        ).bind(amount,at,accountId,amount,owner.ownerId,amount);
    } else {
      sourceUpdate = isDeposit
        ? this.db.prepare(
          "UPDATE p27_club_finance_accounts SET balance=balance-?,revision=revision+1,updated_at=? " +
          "WHERE club_id=? AND balance>=? AND EXISTS (SELECT 1 FROM p27_clubs WHERE club_id=? AND owner_account_id=?) " +
          "AND EXISTS (SELECT 1 FROM p27_bank_savings_accounts WHERE owner_type='club' AND owner_id=? AND balance+?<=?)"
        ).bind(amount,at,owner.ownerId,amount,owner.ownerId,accountId,owner.ownerId,amount,MAX_SAVINGS)
        : this.db.prepare(
          "UPDATE p27_club_finance_accounts SET balance=balance+?,revision=revision+1,updated_at=? " +
          "WHERE club_id=? AND balance+?<=1000000000000 AND EXISTS (SELECT 1 FROM p27_clubs WHERE club_id=? AND owner_account_id=?) " +
          "AND EXISTS (SELECT 1 FROM p27_bank_savings_accounts WHERE owner_type='club' AND owner_id=? AND balance>=?)"
        ).bind(amount,at,owner.ownerId,amount,owner.ownerId,accountId,owner.ownerId,amount);
    }
    const savingsUpdate = isDeposit
      ? this.db.prepare(
        "UPDATE p27_bank_savings_accounts SET balance=balance+?,revision=revision+1,updated_at=? " +
        "WHERE owner_type=? AND owner_id=? AND balance+?<=? AND changes()=1"
      ).bind(amount,at,ownerType,owner.ownerId,amount,MAX_SAVINGS)
      : this.db.prepare(
        "UPDATE p27_bank_savings_accounts SET balance=balance-?,revision=revision+1,updated_at=? " +
        "WHERE owner_type=? AND owner_id=? AND balance>=? AND changes()=1"
      ).bind(amount,at,ownerType,owner.ownerId,amount);
    const statements = [
      sourceUpdate,
      savingsUpdate,
      this.db.prepare(
        "INSERT INTO p27_economic_operations (operation_id,account_id,owner_type,owner_id,operation_type,payload_hash,created_at) " +
        "SELECT ?,?,?,?,'bank-transfer',?,? WHERE changes()=1"
      ).bind(operationId,accountId,ownerType,owner.ownerId,payloadHash,at),
      this.db.prepare(
        "INSERT INTO p27_economic_entries (operation_id,entry_index,owner_type,owner_id,direction,category,amount,currency,created_at) " +
        "SELECT ?,0,?,?,?, ?,?,'coins',? WHERE changes()=1"
      ).bind(operationId,ownerType,isDeposit ? owner.ownerId : savingsOwnerId,sourceDirection,category,amount,at),
      this.db.prepare(
        "INSERT INTO p27_economic_entries (operation_id,entry_index,owner_type,owner_id,direction,category,amount,currency,created_at) " +
        "SELECT ?,1,?,?,?, ?,?,'coins',? WHERE EXISTS (SELECT 1 FROM p27_economic_operations WHERE operation_id=?)"
      ).bind(operationId,ownerType,isDeposit ? savingsOwnerId : owner.ownerId,savingsDirection,category,amount,at,operationId)
    ];
    let results;
    try {
      results = await this.db.batch(statements);
    } catch (error) {
      // A concurrent retry may win the unique receipt insert. Resolve that race
      // from the immutable receipt rather than applying the transfer twice.
      const raced = await this.db.prepare(
        "SELECT payload_hash FROM p27_economic_operations WHERE operation_id=?"
      ).bind(operationId).first();
      if (raced) {
        if (raced.payload_hash !== payloadHash) return { ok:false, reason:"bank-operation-id-conflict" };
        return { ...(await this.summary(accountId,ownerType)), duplicate:true };
      }
      throw error;
    }
    if (Number(results?.[0]?.meta?.changes) !== 1 ||
        Number(results?.[1]?.meta?.changes) !== 1)
      return { ok:false, reason:isDeposit ? "insufficient-funds-or-savings-limit" : "insufficient-savings-or-current-limit" };
    return { ...(await this.summary(accountId,ownerType)), duplicate:false };
  }
}
