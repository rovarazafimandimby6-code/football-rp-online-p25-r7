/**
 * Reconciles the legacy contract wallet into the player's single P27 coin balance.
 * The progression store remains authoritative; transfer-store wallet values are
 * imported once and retained only as a backwards-compatible salary mirror.
 */
export class P27PlayerEconomyService {
  constructor({ progressionStore, transferStore, now = () => Date.now() } = {}) {
    if (!progressionStore || !transferStore) throw new Error('PLAYER_ECONOMY_DEPENDENCIES_REQUIRED');
    this.progressionStore = progressionStore;
    this.transferStore = transferStore;
    this.now = now;
  }

  reconcileAccount(accountId, { career = null } = {}) {
    const id = String(accountId ?? '').trim();
    if (!id || id.length > 64) return { ok: false, reason: 'invalid-account' };
    let currentCareer;
    try { currentCareer = career || this.transferStore.getCareer(id); }
    catch (error) { return { ok: false, reason: 'career-read-failed', detail: String(error?.message || error) }; }
    if (!currentCareer?.playerId) return { ok: false, reason: 'career-not-found' };

    const salaryEvents = (this.transferStore.state?.events || []).filter(event =>
      event?.type === 'salary-payment' && event.playerId === currentCareer.playerId
    );
    let progression = this.progressionStore.get(id);
    let importedLegacyWallet = false;
    if (!progression.legacyWalletImported) {
      const imported = this.progressionStore.importLegacyWallet(id, {
        amount: currentCareer.wallet,
        coveredSalaryEventIds: salaryEvents.map(event => event.id)
      });
      if (!imported.ok) return { ok: false, reason: imported.reason, progression: imported.progression };
      importedLegacyWallet = !imported.duplicate;
      progression = imported.progression;
    }

    let credited = 0;
    for (const event of salaryEvents) {
      if (!event?.id || progression.processedSalaryEventIds.includes(event.id)) continue;
      if (!Number.isSafeInteger(event.amount) || event.amount <= 0) {
        return { ok: false, reason: 'invalid-salary-event', eventId: event.id, progression };
      }
      const result = this.progressionStore.creditSalary(id, { eventId: event.id, amount: event.amount });
      if (!result.ok) return { ok: false, reason: result.reason, eventId: event.id, progression: result.progression };
      if (!result.duplicate) credited++;
      progression = result.progression;
    }

    return {
      ok: true,
      legacyWalletMigrated: importedLegacyWallet,
      importedLegacyWallet: importedLegacyWallet ? currentCareer.wallet : 0,
      salaryEventsCredited: credited,
      progression,
      career: { ...currentCareer, wallet: progression.coins }
    };
  }

  audit() {
    const issues = [];
    const careers = this.transferStore.state?.careers || [];
    const events = this.transferStore.state?.events || [];
    const accountByPlayer = new Map();
    for (const career of careers) {
      if (!career?.accountId || !career?.playerId) {
        issues.push({ type:'career-player-link-invalid' });
        continue;
      }
      if (accountByPlayer.has(career.playerId)) {
        issues.push({ type:'duplicate-player-account-link', playerId:career.playerId });
        continue;
      }
      accountByPlayer.set(career.playerId, career.accountId);
      const progression = this.progressionStore.get(career.accountId);
      if (!progression.legacyWalletImported) issues.push({ type:'legacy-wallet-not-migrated', accountId:career.accountId });
      if (!Number.isSafeInteger(progression.coins) || progression.coins < 0 || progression.coins > 1_000_000_000)
        issues.push({ type:'player-wallet-invalid', accountId:career.accountId });
    }
    for (const event of events) {
      if (event?.type !== 'salary-payment') continue;
      const accountId = accountByPlayer.get(event.playerId);
      if (!accountId) {
        issues.push({ type:'salary-event-player-not-linked', eventId:event.id || null });
        continue;
      }
      if (!this.progressionStore.get(accountId).processedSalaryEventIds.includes(event.id))
        issues.push({ type:'salary-event-not-credited', accountId, eventId:event.id || null });
    }
    return { ok:issues.length === 0, accounts:careers.length, salaryEvents:events.filter(event=>event?.type==='salary-payment').length, issues };
  }

  reconcileAll() {
    const accountIds = [...new Set((this.transferStore.state?.careers || [])
      .map(row => row?.accountId).filter(id => typeof id === 'string' && id.length > 0 && id.length <= 64))];
    let migrated = 0, credited = 0, failed = 0;
    const results = [];
    for (const accountId of accountIds) {
      const result = this.reconcileAccount(accountId);
      if (!result.ok) {
        failed++;
        results.push({ accountId, ok: false, reason: result.reason });
        continue;
      }
      if (result.legacyWalletMigrated) migrated++;
      credited += result.salaryEventsCredited;
    }
    return { ok: failed === 0, accounts: accountIds.length, migrated, salaryEventsCredited: credited, failed, results };
  }
}
