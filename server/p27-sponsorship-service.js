import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  calculateP27SponsorMilestones,
  isP27SponsorEligible,
  getP27Sponsor,
  splitP27SponsorBudget
} from './p27-sponsorship-rules.js';

const safeId = (value, max = 96) => typeof value === 'string' && value.length > 0 &&
  value.length <= max && value.trim() === value && !/[<>\u0000-\u001f\u007f]/.test(value) ? value : null;
const positiveAmount = value => Number.isSafeInteger(value) && value > 0 && value <= 1_000_000_000 ? value : null;
const DIVISIONS = new Set(['D1', 'D2', 'D3', 'D4', 'D5']);
const poolFor = type => type === 'player-personal' ? 'players'
  : type === 'competition-event' ? 'competitionsAndEvents' : 'clubs';

/**
 * Server-side P27 sponsorship contracts.
 * Budget is reserved at signature; fixed payments use the approved 30/40/30
 * schedule; variable bonuses are paid only after explicit objective validation.
 */
export class P27SponsorshipService {
  constructor(directory, { clubFinanceService, progressionStore, programBudget = 0, now = () => Date.now() } = {}) {
    if (!clubFinanceService?.store || !progressionStore) throw new Error('SPONSORSHIP_DEPENDENCIES_REQUIRED');
    const allocation = splitP27SponsorBudget(programBudget);
    if (!allocation.ok) throw new Error('INVALID_SPONSOR_PROGRAM_BUDGET');
    this.directory = path.resolve(directory);
    mkdirSync(this.directory, { recursive: true });
    this.file = path.join(this.directory, 'p27-sponsorship.json');
    this.clubFinanceService = clubFinanceService;
    this.progressionStore = progressionStore;
    this.now = now;
    this.state = this.load(allocation);
  }

  load(allocation) {
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'));
      if (parsed?.version !== 1 || !Number.isSafeInteger(parsed.totalBudget) ||
          !parsed.remainingBudget || !Array.isArray(parsed.contracts) || !Array.isArray(parsed.eventPayments) ||
          ['clubs', 'players', 'competitionsAndEvents'].some(key =>
            !Number.isSafeInteger(parsed.remainingBudget[key]) || parsed.remainingBudget[key] < 0)) {
        throw new Error('bad schema');
      }
      const offers = Array.isArray(parsed.offers) ? parsed.offers : [];
      const applications = Array.isArray(parsed.applications) ? parsed.applications : [];
      const applicationIds = new Set();
      for (const application of applications) {
        if (!application || !safeId(application.id, 48) || applicationIds.has(application.id) ||
            !getP27Sponsor(application.sponsorId) || !DIVISIONS.has(application.division) ||
            !['club-main', 'club-secondary', 'player-personal'].includes(application.contractType) ||
            !['club', 'player'].includes(application.applicantType) || !safeId(application.recipientId) ||
            !Number.isSafeInteger(application.appliedAt) ||
            !['pending', 'withdrawn', 'approved', 'rejected', 'offered', 'contracted'].includes(application.status) ||
            !application.evidence || typeof application.evidence !== 'object' || Array.isArray(application.evidence)) {
          throw new Error('bad application');
        }
        applicationIds.add(application.id);
      }
      const offerIds = new Set();
      for (const offer of offers) {
        if (!offer || !safeId(offer.id, 48) || offerIds.has(offer.id) ||
            !getP27Sponsor(offer.sponsorId) || !DIVISIONS.has(offer.division) ||
            !['club-main', 'club-secondary', 'player-personal', 'competition-event'].includes(offer.contractType) ||
            !safeId(offer.recipientId) || positiveAmount(offer.fixedAmount) === null ||
            !Number.isSafeInteger(offer.bonusBudget) || offer.bonusBudget < 0 ||
            !Number.isSafeInteger(offer.offeredAt) || !Number.isSafeInteger(offer.expiresAt) ||
            !Number.isSafeInteger(offer.midSeasonAt) || !Number.isSafeInteger(offer.endsAt) ||
            offer.offeredAt >= offer.expiresAt || offer.offeredAt >= offer.midSeasonAt ||
            offer.midSeasonAt >= offer.endsAt ||
            !['pending', 'accepted', 'declined', 'expired'].includes(offer.status)) {
          throw new Error('bad offer');
        }
        offerIds.add(offer.id);
      }
      const ids = new Set();
      for (const contract of parsed.contracts) {
        if (!contract || !safeId(contract.id, 48) || ids.has(contract.id) ||
            !getP27Sponsor(contract.sponsorId) || !DIVISIONS.has(contract.division) ||
            !['club-main', 'club-secondary', 'player-personal', 'competition-event'].includes(contract.contractType) ||
            !safeId(contract.recipientId) || positiveAmount(contract.fixedAmount) === null ||
            !Number.isSafeInteger(contract.bonusBudget) || contract.bonusBudget < 0 ||
            !Number.isSafeInteger(contract.remainingBonusBudget) || contract.remainingBonusBudget < 0 ||
            contract.remainingBonusBudget > contract.bonusBudget ||
            !Number.isSafeInteger(contract.signedAt) || !Number.isSafeInteger(contract.midSeasonAt) ||
            !Number.isSafeInteger(contract.endsAt) || contract.signedAt >= contract.midSeasonAt ||
            contract.midSeasonAt >= contract.endsAt || !Array.isArray(contract.payments) ||
            !Array.isArray(contract.bonuses) || !['active', 'completed'].includes(contract.status)) {
          throw new Error('bad contract');
        }
        const sponsor = getP27Sponsor(contract.sponsorId);
        const expectedPool = poolFor(contract.contractType);
        const milestones = calculateP27SponsorMilestones(contract.fixedAmount);
        if (contract.pool !== expectedPool || contract.sponsorName !== sponsor.name ||
            contract.sponsorTier !== sponsor.tier || !milestones.ok ||
            contract.payments.length !== milestones.payments.length) {
          throw new Error('bad contract accounting');
        }
        const paymentIds = new Set();
        for (let index = 0; index < milestones.payments.length; index++) {
          const payment = contract.payments[index];
          const expected = milestones.payments[index];
          const expectedDueAt = expected.milestone === 'activation' ? contract.signedAt
            : expected.milestone === 'mid-season' ? contract.midSeasonAt : contract.endsAt;
          if (!payment || payment.milestone !== expected.milestone ||
              paymentIds.has(payment.milestone) || payment.amount !== expected.amount ||
              !Number.isSafeInteger(payment.amount) || payment.amount < 0 ||
              payment.dueAt !== expectedDueAt || !['pending', 'paid'].includes(payment.status) ||
              (payment.status === 'paid' && (!Number.isSafeInteger(payment.paidAt) || payment.paidAt < 0)) ||
              (payment.status === 'pending' && Object.hasOwn(payment, 'paidAt'))) {
            throw new Error('bad contract payment');
          }
          paymentIds.add(payment.milestone);
        }
        const bonusIds = new Set();
        let reservedBonuses = 0;
        for (const bonus of contract.bonuses) {
          if (!bonus || !safeId(bonus.id, 24) || bonusIds.has(bonus.id) ||
              positiveAmount(bonus.amount) === null || !Number.isSafeInteger(bonus.validatedAt) ||
              bonus.validatedAt < 0 || !['pending', 'paid'].includes(bonus.status) ||
              (bonus.status === 'paid' && (!Number.isSafeInteger(bonus.paidAt) || bonus.paidAt < 0)) ||
              (bonus.status === 'pending' && Object.hasOwn(bonus, 'paidAt'))) {
            throw new Error('bad contract bonus');
          }
          bonusIds.add(bonus.id);
          reservedBonuses += bonus.amount;
          if (!Number.isSafeInteger(reservedBonuses)) throw new Error('bad bonus total');
        }
        if (!Number.isSafeInteger(reservedBonuses + contract.remainingBonusBudget) ||
            (contract.status === 'active' &&
              reservedBonuses + contract.remainingBonusBudget !== contract.bonusBudget) ||
            (contract.status === 'completed' &&
              (contract.payments.some(payment => payment.status !== 'paid') ||
               contract.remainingBonusBudget !== 0 || reservedBonuses > contract.bonusBudget))) {
          throw new Error('bad contract bonus accounting');
        }
        ids.add(contract.id);
      }
      const eventPaymentIds = new Set();
      for (const payment of parsed.eventPayments) {
        if (!payment || !safeId(payment.id, 96) || eventPaymentIds.has(payment.id) ||
            !safeId(payment.contractId, 48) || !safeId(payment.eventId, 64) ||
            !getP27Sponsor(payment.sponsorId) || positiveAmount(payment.amount) === null ||
            !Number.isSafeInteger(payment.paidAt) || payment.paidAt < 0) {
          throw new Error('bad event payment');
        }
        const contract = parsed.contracts.find(item => item.id === payment.contractId);
        if (!contract || contract.contractType !== 'competition-event' ||
            payment.eventId !== contract.recipientId || payment.sponsorId !== contract.sponsorId) {
          throw new Error('orphan event payment');
        }
        const milestone = contract.payments.find(item =>
          `sp-${contract.id}-${item.milestone}` === payment.id && item.status === 'paid');
        const bonus = contract.bonuses.find(item =>
          `sb-${contract.id}-${item.id}` === payment.id && item.status === 'paid');
        const checkpoint = milestone || bonus;
        if (!checkpoint || checkpoint.amount !== payment.amount || checkpoint.paidAt !== payment.paidAt) {
          throw new Error('event payment checkpoint mismatch');
        }
        eventPaymentIds.add(payment.id);
      }
      const budgetUsed = { clubs: 0, players: 0, competitionsAndEvents: 0 };
      for (const contract of parsed.contracts) {
        const used = contract.fixedAmount +
          contract.bonuses.reduce((sum, bonus) => sum + bonus.amount, 0) +
          (contract.status === 'active' ? contract.remainingBonusBudget : 0);
        if (!Number.isSafeInteger(used) ||
            !Number.isSafeInteger(budgetUsed[contract.pool] + used)) {
          throw new Error('sponsor budget overflow');
        }
        budgetUsed[contract.pool] += used;
      }
      if (parsed.totalBudget !== allocation.total ||
          ['clubs', 'players', 'competitionsAndEvents'].some(key =>
            !Number.isSafeInteger(budgetUsed[key] + parsed.remainingBudget[key]) ||
            budgetUsed[key] + parsed.remainingBudget[key] !== allocation[key])) {
        throw new Error('sponsor budget reconciliation mismatch');
      }
      return { ...parsed, offers, applications };
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('P27_SPONSORSHIP_STORE_CORRUPT');
      const initial = {
        version: 1,
        totalBudget: allocation.total,
        remainingBudget: {
          clubs: allocation.clubs,
          players: allocation.players,
          competitionsAndEvents: allocation.competitionsAndEvents
        },
        contracts: [],
        offers: [],
        applications: [],
        eventPayments: []
      };
      if (!this.persist(initial)) throw new Error('P27_SPONSORSHIP_STORE_INITIALIZATION_FAILED');
      return this.state;
    }
  }

  persist(next = this.state) {
    const temporary = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
      renameSync(temporary, this.file);
      this.state = next;
      return true;
    } catch {
      try { unlinkSync(temporary); } catch {}
      return false;
    }
  }

  signContract({
    id, sponsorId, division, contractType, recipientId, fixedAmount,
    bonusBudget = 0, signedAt = this.now(), midSeasonAt, endsAt
  } = {}) {
    const contractId = safeId(id, 48), recipient = safeId(recipientId, 64);
    const sponsor = getP27Sponsor(sponsorId);
    const fixed = positiveAmount(fixedAmount);
    if (!contractId || !recipient || !sponsor || !DIVISIONS.has(division) ||
        !isP27SponsorEligible({ sponsorId, division, contractType }) || fixed === null ||
        !Number.isSafeInteger(bonusBudget) || bonusBudget < 0 || bonusBudget > 1_000_000_000 ||
        !Number.isSafeInteger(signedAt) || signedAt < 0 ||
        !Number.isSafeInteger(midSeasonAt) || !Number.isSafeInteger(endsAt) ||
        signedAt >= midSeasonAt || midSeasonAt >= endsAt) {
      return { ok: false, reason: 'invalid-sponsor-contract' };
    }
    if (contractType.startsWith('club-') && !this.clubFinanceService.store.getAccount(recipient))
      return { ok: false, reason: 'club-account-not-found' };
    if (this.state.contracts.some(item => item.id === contractId))
      return { ok: false, reason: 'sponsor-contract-id-exists' };

    const totalReserve = fixed + bonusBudget;
    if (!Number.isSafeInteger(totalReserve)) return { ok: false, reason: 'sponsor-budget-limit' };
    const pool = poolFor(contractType);
    if (this.state.remainingBudget[pool] < totalReserve)
      return { ok: false, reason: 'sponsor-budget-unavailable', pool, available: this.state.remainingBudget[pool] };

    const milestones = calculateP27SponsorMilestones(fixed);
    if (!milestones.ok) return milestones;
    const contract = {
      id: contractId, sponsorId: sponsor.id, sponsorName: sponsor.name, sponsorTier: sponsor.tier,
      division, contractType, recipientId: recipient, pool, fixedAmount: fixed,
      bonusBudget, remainingBonusBudget: bonusBudget,
      signedAt, midSeasonAt, endsAt,
      payments: milestones.payments.map(payment => ({
        milestone: payment.milestone, amount: payment.amount,
        dueAt: payment.milestone === 'activation' ? signedAt
          : payment.milestone === 'mid-season' ? midSeasonAt : endsAt,
        status: 'pending'
      })),
      bonuses: [], status: 'active'
    };
    const next = structuredClone(this.state);
    next.remainingBudget[pool] -= totalReserve;
    next.contracts.push(contract);
    if (!this.persist(next)) return { ok: false, reason: 'sponsor-persistence-failed' };
    return { ok: true, contract: structuredClone(contract), remainingBudget: { ...this.state.remainingBudget } };
  }

  /**
   * Create a sponsor invitation. Offer terms are fixed and explicit; no
   * unapproved price or reputation thresholds are generated by this service.
   */
  createOffer({
    id, sponsorId, division, contractType, recipientId, fixedAmount,
    bonusBudget = 0, offeredAt = this.now(), expiresAt, midSeasonAt, endsAt,
    applicationId
  } = {}) {
    const offerId = safeId(id, 48), recipient = safeId(recipientId, 64);
    const sponsor = getP27Sponsor(sponsorId);
    if (!offerId || !recipient || !sponsor || !DIVISIONS.has(division) ||
        !isP27SponsorEligible({ sponsorId, division, contractType }) ||
        positiveAmount(fixedAmount) === null ||
        !Number.isSafeInteger(bonusBudget) || bonusBudget < 0 || bonusBudget > 1_000_000_000 ||
        !Number.isSafeInteger(offeredAt) || offeredAt < 0 ||
        !Number.isSafeInteger(expiresAt) || expiresAt <= offeredAt ||
        !Number.isSafeInteger(midSeasonAt) || !Number.isSafeInteger(endsAt) ||
        midSeasonAt <= offeredAt || endsAt <= midSeasonAt) {
      return { ok: false, reason: 'invalid-sponsor-offer' };
    }
    if (contractType.startsWith('club-') && !this.clubFinanceService.store.getAccount(recipient))
      return { ok: false, reason: 'club-account-not-found' };
    if (this.state.offers.some(item => item.id === offerId))
      return { ok: false, reason: 'sponsor-offer-id-exists' };
    const application = applicationId
      ? this.state.applications.find(item => item.id === applicationId) : null;
    if (applicationId && (!application || application.status !== 'approved' ||
        application.sponsorId !== sponsor.id || application.division !== division ||
        application.contractType !== contractType || application.recipientId !== recipient))
      return { ok: false, reason: 'sponsor-application-not-approved-or-mismatch' };
    const offer = {
      id: offerId, sponsorId: sponsor.id, sponsorName: sponsor.name, sponsorTier: sponsor.tier,
      division, contractType, recipientId: recipient, fixedAmount,
      bonusBudget, offeredAt, expiresAt, midSeasonAt, endsAt, status: 'pending',
      ...(application ? { applicationId: application.id } : {})
    };
    const next = structuredClone(this.state);
    next.offers.push(offer);
    if (application) next.applications.find(item => item.id === application.id).status = 'offered';
    if (!this.persist(next)) return { ok: false, reason: 'sponsor-persistence-failed' };
    return { ok: true, offer: structuredClone(offer) };
  }

  acceptOffer(offerId, acceptedAt = this.now()) {
    const id = safeId(offerId, 48);
    if (!id || !Number.isSafeInteger(acceptedAt) || acceptedAt < 0)
      return { ok: false, reason: 'invalid-sponsor-offer' };
    const snapshot = this.state.offers.find(item => item.id === id);
    if (!snapshot) return { ok: false, reason: 'sponsor-offer-not-found' };
    if (snapshot.status === 'accepted') {
      const contract = this.state.contracts.find(item => item.id === snapshot.contractId);
      return contract
        ? { ok: true, duplicate: true, offer: structuredClone(snapshot), contract: structuredClone(contract) }
        : { ok: false, reason: 'sponsor-offer-contract-missing' };
    }
    if (snapshot.status !== 'pending') return { ok: false, reason: 'sponsor-offer-not-pending' };
    if (acceptedAt < snapshot.offeredAt) return { ok: false, reason: 'invalid-sponsor-offer-time' };
    if (acceptedAt >= snapshot.expiresAt) {
      const next = structuredClone(this.state);
      const expiredOffer = next.offers.find(item => item.id === id);
      expiredOffer.status = 'expired';
      expiredOffer.expiredAt = acceptedAt;
      if (expiredOffer.applicationId) {
        const application = next.applications.find(item => item.id === expiredOffer.applicationId);
        if (application?.status === 'offered') application.status = 'approved';
      }
      if (!this.persist(next)) return { ok: false, reason: 'sponsor-persistence-failed' };
      return { ok: false, reason: 'sponsor-offer-expired' };
    }
    if (snapshot.contractType.startsWith('club-') &&
        !this.clubFinanceService.store.getAccount(snapshot.recipientId))
      return { ok: false, reason: 'club-account-not-found' };
    const pool = poolFor(snapshot.contractType);
    const totalReserve = snapshot.fixedAmount + snapshot.bonusBudget;
    if (!Number.isSafeInteger(totalReserve))
      return { ok: false, reason: 'sponsor-budget-limit' };
    if (this.state.remainingBudget[pool] < totalReserve)
      return {
        ok: false, reason: 'sponsor-budget-unavailable',
        pool, available: this.state.remainingBudget[pool]
      };
    const milestones = calculateP27SponsorMilestones(snapshot.fixedAmount);
    if (!milestones.ok) return milestones;
    if (acceptedAt >= snapshot.midSeasonAt)
      return { ok: false, reason: 'sponsor-offer-contract-start-too-late' };
    const contractId = `offer-${id}`;
    if (this.state.contracts.some(item => item.id === contractId))
      return { ok: false, reason: 'sponsor-contract-id-exists' };
    const contract = {
      id: contractId, sponsorId: snapshot.sponsorId, sponsorName: snapshot.sponsorName,
      sponsorTier: snapshot.sponsorTier, division: snapshot.division,
      contractType: snapshot.contractType, recipientId: snapshot.recipientId, pool,
      fixedAmount: snapshot.fixedAmount, bonusBudget: snapshot.bonusBudget,
      remainingBonusBudget: snapshot.bonusBudget, signedAt: acceptedAt,
      midSeasonAt: snapshot.midSeasonAt,
      endsAt: snapshot.endsAt,
      payments: milestones.payments.map(payment => ({
        milestone: payment.milestone, amount: payment.amount,
        dueAt: payment.milestone === 'activation' ? acceptedAt
          : payment.milestone === 'mid-season' ? snapshot.midSeasonAt : snapshot.endsAt,
        status: 'pending'
      })),
      bonuses: [], status: 'active'
    };
    if (contract.midSeasonAt <= contract.signedAt || contract.midSeasonAt >= contract.endsAt)
      return { ok: false, reason: 'invalid-sponsor-offer-term' };
    const next = structuredClone(this.state);
    next.remainingBudget[pool] -= totalReserve;
    next.contracts.push(contract);
    const offer = next.offers.find(item => item.id === id);
    offer.status = 'accepted';
    offer.acceptedAt = acceptedAt;
    if (offer.applicationId) {
      const application = next.applications.find(item => item.id === offer.applicationId);
      if (application) application.status = 'contracted';
    }
    offer.contractId = contractId;
    if (!this.persist(next)) return { ok: false, reason: 'sponsor-persistence-failed' };
    return {
      ok: true, duplicate: false, offer: structuredClone(offer),
      contract: structuredClone(contract), remainingBudget: { ...this.state.remainingBudget }
    };
  }

  declineOffer(offerId, declinedAt = this.now()) {
    const id = safeId(offerId, 48);
    if (!id || !Number.isSafeInteger(declinedAt) || declinedAt < 0)
      return { ok: false, reason: 'invalid-sponsor-offer' };
    const snapshot = this.state.offers.find(item => item.id === id);
    if (!snapshot) return { ok: false, reason: 'sponsor-offer-not-found' };
    if (snapshot.status === 'declined') return { ok: true, duplicate: true, offer: structuredClone(snapshot) };
    if (snapshot.status !== 'pending') return { ok: false, reason: 'sponsor-offer-not-pending' };
    const next = structuredClone(this.state);
    const offer = next.offers.find(item => item.id === id);
    offer.status = declinedAt >= offer.expiresAt ? 'expired' : 'declined';
    if (offer.status === 'declined') offer.declinedAt = declinedAt;
    else offer.expiredAt = declinedAt;
    if (offer.applicationId) {
      const application = next.applications.find(item => item.id === offer.applicationId);
      if (application?.status === 'offered') application.status = 'approved';
    }
    if (!this.persist(next)) return { ok: false, reason: 'sponsor-persistence-failed' };
    return { ok: true, duplicate: false, offer: structuredClone(offer) };
  }

  expireOffers(now = this.now()) {
    if (!Number.isSafeInteger(now) || now < 0)
      return { ok: false, reason: 'invalid-time', expired: 0 };
    const next = structuredClone(this.state);
    let expired = 0;
    for (const offer of next.offers) {
      if (offer.status === 'pending' && offer.expiresAt <= now) {
        offer.status = 'expired';
        offer.expiredAt = now;
        if (offer.applicationId) {
          const application = next.applications.find(item => item.id === offer.applicationId);
          if (application?.status === 'offered') application.status = 'approved';
        }
        expired++;
      }
    }
    if (!expired) return { ok: true, expired: 0 };
    if (!this.persist(next)) return { ok: false, reason: 'sponsor-persistence-failed', expired: 0 };
    return { ok: true, expired };
  }

  getOffers({ recipientId, status } = {}) {
    return this.state.offers.filter(offer =>
      (!recipientId || offer.recipientId === recipientId) &&
      (!status || offer.status === status)
    ).map(offer => structuredClone(offer));
  }

  postRecipientPayment(contract, paymentId, amount, createdAt, description) {
    if (amount === 0) return { ok: true, skipped: true };
    if (contract.contractType.startsWith('club-')) {
      return this.clubFinanceService.store.post(contract.recipientId, {
        id: paymentId, category: 'sponsorship', amount, direction: 'income',
        description, createdAt, referenceId: contract.id
      });
    }
    if (contract.contractType === 'player-personal') {
      return this.progressionStore.creditCoins(contract.recipientId, { transactionId: paymentId, amount });
    }
    return { ok: true, eventPayment: true };
  }

  settleDue(now = this.now()) {
    if (!Number.isSafeInteger(now) || now < 0) return { ok: false, reason: 'invalid-time', paid: 0, failed: [] };
    const expiry = this.expireOffers(now);
    if (!expiry.ok) return { ok: false, reason: expiry.reason, paid: 0, failed: [] };
    let paid = 0;
    const failed = [];
    for (const contractSnapshot of this.state.contracts) {
      if (contractSnapshot.status !== 'active') continue;
      for (const paymentSnapshot of contractSnapshot.payments) {
        if (paymentSnapshot.status === 'paid' || paymentSnapshot.dueAt > now) continue;
        const paymentId = `sp-${contractSnapshot.id}-${paymentSnapshot.milestone}`;
        const result = this.postRecipientPayment(
          contractSnapshot, paymentId, paymentSnapshot.amount, paymentSnapshot.dueAt,
          `Sponsoring ${contractSnapshot.sponsorName} · ${paymentSnapshot.milestone}`
        );
        if (!result.ok) {
          failed.push({ contractId: contractSnapshot.id, milestone: paymentSnapshot.milestone, reason: result.reason || 'payment-failed' });
          continue;
        }
        const next = structuredClone(this.state);
        const contract = next.contracts.find(item => item.id === contractSnapshot.id);
        const payment = contract.payments.find(item => item.milestone === paymentSnapshot.milestone);
        payment.status = 'paid';
        payment.paidAt = now;
        if (contract.contractType === 'competition-event' && paymentSnapshot.amount > 0) {
          next.eventPayments.push({
            id: paymentId, contractId: contract.id, eventId: contract.recipientId,
            sponsorId: contract.sponsorId, amount: paymentSnapshot.amount, paidAt: now
          });
        }
        if (contract.payments.every(item => item.status === 'paid') && now >= contract.endsAt) {
          contract.status = 'completed';
          next.remainingBudget[contract.pool] += contract.remainingBonusBudget;
          contract.remainingBonusBudget = 0;
        }
        if (!this.persist(next)) {
          failed.push({ contractId: contractSnapshot.id, milestone: paymentSnapshot.milestone, reason: 'sponsor-persistence-failed' });
          continue;
        }
        paid++;
      }
    }
    return { ok: failed.length === 0, paid, failed, expiredOffers: expiry.expired, remainingBudget: { ...this.state.remainingBudget } };
  }

  payBonus({ contractId, bonusId, amount, objectiveValidated = false, validatedAt = this.now() } = {}) {
    const id = safeId(contractId, 48), bonus = safeId(bonusId, 24);
    const value = positiveAmount(amount);
    if (!id || !bonus || value === null || objectiveValidated !== true ||
        !Number.isSafeInteger(validatedAt) || validatedAt < 0) {
      return { ok: false, reason: 'sponsor-bonus-not-validated' };
    }
    const snapshot = this.state.contracts.find(item => item.id === id);
    if (!snapshot) return { ok: false, reason: 'sponsor-contract-not-found' };
    const prior = snapshot.bonuses.find(item => item.id === bonus);
    if (prior) {
      if (prior.amount !== value) return { ok: false, reason: 'sponsor-bonus-id-conflict' };
      if (prior.status === 'paid') return { ok: true, duplicate: true, bonus: structuredClone(prior) };
    } else {
      if (snapshot.status !== 'active' || snapshot.remainingBonusBudget < value)
        return { ok: false, reason: 'sponsor-bonus-budget-unavailable' };
      const next = structuredClone(this.state);
      const contract = next.contracts.find(item => item.id === id);
      contract.remainingBonusBudget -= value;
      contract.bonuses.push({ id: bonus, amount: value, validatedAt, status: 'pending' });
      if (!this.persist(next)) return { ok: false, reason: 'sponsor-persistence-failed', stage: 'reserve' };
    }
    const contract = this.state.contracts.find(item => item.id === id);
    const pendingBonus = contract.bonuses.find(item => item.id === bonus);
    const paymentAt = pendingBonus.validatedAt;
    const result = this.postRecipientPayment(
      contract, `sb-${id}-${bonus}`, value, paymentAt,
      `Bonus sponsor ${contract.sponsorName}`
    );
    if (!result.ok) return { ok: false, reason: result.reason || 'sponsor-bonus-payment-failed', pending: true };
    const next = structuredClone(this.state);
    const completed = next.contracts.find(item => item.id === id).bonuses.find(item => item.id === bonus);
    completed.status = 'paid';
    completed.paidAt = paymentAt;
    if (contract.contractType === 'competition-event') {
      next.eventPayments.push({
        id: `sb-${id}-${bonus}`, contractId: id,
        eventId: contract.recipientId, sponsorId: contract.sponsorId, amount: value, paidAt: paymentAt
      });
    }
    if (!this.persist(next)) return { ok: false, reason: 'sponsor-persistence-failed', stage: 'completion', pending: true };
    return { ok: true, duplicate: false, bonus: structuredClone(completed) };
  }


  /**
   * Submit a player or club application using evidence assembled by the
   * authenticated server route. Applications do not reserve money or create
   * contracts; a sponsor decision must produce a separate explicit offer.
   */
  applyForSponsorship({
    id, sponsorId, division, contractType, applicantType, recipientId,
    evidence, appliedAt = this.now()
  } = {}) {
    const applicationId = safeId(id, 48), recipient = safeId(recipientId, 64);
    const sponsor = getP27Sponsor(sponsorId);
    let evidenceSize = Infinity;
    try { evidenceSize = Buffer.byteLength(JSON.stringify(evidence), 'utf8'); } catch {}
    if (!applicationId || !recipient || !sponsor || !DIVISIONS.has(division) ||
        !['club-main', 'club-secondary', 'player-personal'].includes(contractType) ||
        !['club', 'player'].includes(applicantType) ||
        (applicantType === 'club' && !contractType.startsWith('club-')) ||
        (applicantType === 'player' && contractType !== 'player-personal') ||
        !isP27SponsorEligible({ sponsorId, division, contractType }) ||
        !Number.isSafeInteger(appliedAt) || appliedAt < 0 ||
        !evidence || typeof evidence !== 'object' || Array.isArray(evidence) ||
        evidence.source !== (applicantType === 'club'
          ? 'server-finalized-official-league-results'
          : 'server-finalized-player-career') || !evidence.metrics ||
        typeof evidence.metrics !== 'object' || evidenceSize > 16_384) {
      return { ok:false, reason:'invalid-sponsor-application' };
    }
    if (applicantType === 'club' && !this.clubFinanceService.store.getAccount(recipient))
      return { ok:false, reason:'club-account-not-found' };
    const existing = this.state.applications.find(item =>
      item.sponsorId === sponsor.id && item.contractType === contractType &&
      item.recipientId === recipient && item.status === 'pending'
    );
    if (existing) return { ok:true, duplicate:true, application:structuredClone(existing) };
    if (this.state.contracts.some(item =>
      item.sponsorId === sponsor.id && item.contractType === contractType &&
      item.recipientId === recipient && item.status === 'active'
    )) return { ok:false, reason:'sponsor-contract-already-active' };
    if (this.state.applications.some(item => item.id === applicationId))
      return { ok:false, reason:'sponsor-application-id-exists' };
    const application = {
      id:applicationId, sponsorId:sponsor.id, sponsorName:sponsor.name,
      sponsorTier:sponsor.tier, division, contractType, applicantType,
      recipientId:recipient, evidence:structuredClone(evidence),
      appliedAt, status:'pending'
    };
    const next = structuredClone(this.state);
    next.applications.push(application);
    if (!this.persist(next)) return { ok:false, reason:'sponsor-persistence-failed' };
    return { ok:true, duplicate:false, application:structuredClone(application) };
  }


  /**
   * Record an explicit sponsor-side decision. This method is intentionally
   * internal: expose it only behind a trusted sponsor/admin authorization.
   */
  reviewApplication(applicationId, { decision, reviewerId, reviewedAt = this.now(), note = '' } = {}) {
    const id = safeId(applicationId, 48), reviewer = safeId(reviewerId, 64);
    if (!id || !reviewer || !['approved', 'rejected'].includes(decision) ||
        !Number.isSafeInteger(reviewedAt) || reviewedAt < 0 ||
        typeof note !== 'string' || note.length > 240)
      return { ok:false, reason:'invalid-sponsor-application-review' };
    const snapshot = this.state.applications.find(item => item.id === id);
    if (!snapshot) return { ok:false, reason:'sponsor-application-not-found' };
    if (snapshot.status === decision)
      return { ok:true, duplicate:true, application:structuredClone(snapshot) };
    if (snapshot.status !== 'pending')
      return { ok:false, reason:'sponsor-application-not-pending' };
    const next = structuredClone(this.state);
    const application = next.applications.find(item => item.id === id);
    application.status = decision;
    application.review = { reviewerId:reviewer, reviewedAt, note:note.trim() };
    if (!this.persist(next)) return { ok:false, reason:'sponsor-persistence-failed' };
    return { ok:true, duplicate:false, application:structuredClone(application) };
  }

  withdrawApplication(applicationId, withdrawnAt = this.now()) {
    const id = safeId(applicationId, 48);
    if (!id || !Number.isSafeInteger(withdrawnAt) || withdrawnAt < 0)
      return { ok:false, reason:'invalid-sponsor-application' };
    const snapshot = this.state.applications.find(item => item.id === id);
    if (!snapshot) return { ok:false, reason:'sponsor-application-not-found' };
    if (snapshot.status === 'withdrawn')
      return { ok:true, duplicate:true, application:structuredClone(snapshot) };
    if (snapshot.status !== 'pending')
      return { ok:false, reason:'sponsor-application-not-pending' };
    const next = structuredClone(this.state);
    const application = next.applications.find(item => item.id === id);
    application.status = 'withdrawn';
    application.withdrawnAt = withdrawnAt;
    if (!this.persist(next)) return { ok:false, reason:'sponsor-persistence-failed' };
    return { ok:true, duplicate:false, application:structuredClone(application) };
  }

  getApplications({ recipientId, status, applicantType } = {}) {
    return (this.state.applications || []).filter(application =>
      (!recipientId || application.recipientId === recipientId) &&
      (!status || application.status === status) &&
      (!applicantType || application.applicantType === applicantType)
    ).map(application => structuredClone(application));
  }

  getContracts({ recipientId, contractType } = {}) {
    return this.state.contracts.filter(contract =>
      (!recipientId || contract.recipientId === recipientId) &&
      (!contractType || contract.contractType === contractType)
    ).map(contract => structuredClone(contract));
  }

  audit() {
    const issues = [];
    const paidEvents = new Set();
    const offerIds = new Set();
    for (const offer of this.state.offers) {
      if (offerIds.has(offer.id)) issues.push({ type: 'sponsor-offer-duplicate', offerId: offer.id });
      offerIds.add(offer.id);
      if (offer.status === 'accepted' && !this.state.contracts.some(contract => contract.id === offer.contractId))
        issues.push({ type: 'sponsor-offer-contract-missing', offerId: offer.id });
    }
    for (const contract of this.state.contracts) {
      const sponsor = getP27Sponsor(contract.sponsorId);
      if (!sponsor || !isP27SponsorEligible({ sponsorId: contract.sponsorId, division: contract.division, contractType: contract.contractType }))
        issues.push({ type: 'sponsor-contract-ineligible', contractId: contract.id });
      const milestones = calculateP27SponsorMilestones(contract.fixedAmount);
      if (!milestones.ok || milestones.payments.reduce((sum, item) => sum + item.amount, 0) !== contract.fixedAmount)
        issues.push({ type: 'sponsor-contract-payment-total-invalid', contractId: contract.id });
      for (const payment of contract.payments) {
        if (payment.status !== 'paid') continue;
        const expected = `sp-${contract.id}-${payment.milestone}`;
        if (paidEvents.has(expected)) issues.push({ type: 'sponsor-payment-duplicate', paymentId: expected });
        paidEvents.add(expected);
        if (payment.amount === 0) continue;
        if (contract.contractType.startsWith('club-')) {
          const account = this.clubFinanceService.store.getAccount(contract.recipientId);
          const entry = account?.entries.find(item => item.id === expected);
          if (!entry) issues.push({ type:'sponsor-recipient-payment-missing', paymentId:expected });
          else if (entry.direction !== 'income' || entry.category !== 'sponsorship' ||
              entry.amount !== payment.amount || entry.referenceId !== contract.id ||
              entry.createdAt !== payment.dueAt ||
              entry.description !== `Sponsoring ${contract.sponsorName} · ${payment.milestone}`)
            issues.push({ type:'sponsor-recipient-payment-conflict', paymentId:expected });
        } else if (contract.contractType === 'player-personal') {
          const progression = this.progressionStore.get(contract.recipientId);
          const entry = progression.coinTransactions.find(item => item.id === expected);
          if (!entry) issues.push({ type:'sponsor-recipient-payment-missing', paymentId:expected });
          else if (entry.direction !== 'credit' || entry.amount !== payment.amount)
            issues.push({ type:'sponsor-recipient-payment-conflict', paymentId:expected });
        } else {
          const eventPayment = this.state.eventPayments.find(item => item.id === expected);
          if (!eventPayment) issues.push({ type:'sponsor-event-payment-missing', paymentId:expected });
          else if (eventPayment.contractId !== contract.id || eventPayment.eventId !== contract.recipientId ||
              eventPayment.amount !== payment.amount)
            issues.push({ type:'sponsor-event-payment-conflict', paymentId:expected });
        }
      }
      for (const bonus of contract.bonuses || []) {
        if (bonus.status !== 'paid') continue;
        const expected = `sb-${contract.id}-${bonus.id}`;
        if (paidEvents.has(expected)) issues.push({ type:'sponsor-payment-duplicate', paymentId:expected });
        paidEvents.add(expected);
        if (contract.contractType.startsWith('club-')) {
          const entry = this.clubFinanceService.store.getAccount(contract.recipientId)?.entries.find(item => item.id === expected);
          if (!entry) issues.push({ type:'sponsor-recipient-payment-missing', paymentId:expected });
          else if (entry.direction !== 'income' || entry.category !== 'sponsorship' ||
              entry.amount !== bonus.amount || entry.referenceId !== contract.id || entry.createdAt !== bonus.paidAt)
            issues.push({ type:'sponsor-recipient-payment-conflict', paymentId:expected });
        } else if (contract.contractType === 'player-personal') {
          const entry = this.progressionStore.get(contract.recipientId).coinTransactions.find(item => item.id === expected);
          if (!entry) issues.push({ type:'sponsor-recipient-payment-missing', paymentId:expected });
          else if (entry.direction !== 'credit' || entry.amount !== bonus.amount)
            issues.push({ type:'sponsor-recipient-payment-conflict', paymentId:expected });
        } else {
          const eventPayment = this.state.eventPayments.find(item => item.id === expected);
          if (!eventPayment) issues.push({ type:'sponsor-event-payment-missing', paymentId:expected });
          else if (eventPayment.contractId !== contract.id || eventPayment.eventId !== contract.recipientId ||
              eventPayment.amount !== bonus.amount || eventPayment.paidAt !== bonus.paidAt)
            issues.push({ type:'sponsor-event-payment-conflict', paymentId:expected });
        }
      }
    }
    // Find sponsor-origin entries that have no paid contract/bonus checkpoint.
    for (const [clubId, account] of this.clubFinanceService.store.accounts) {
      for (const entry of account.entries || []) {
        if (!entry.id.startsWith('sp-') && !entry.id.startsWith('sb-')) continue;
        if (!paidEvents.has(entry.id))
          issues.push({ type:'sponsor-ledger-entry-without-paid-checkpoint', clubId, entryId:entry.id });
      }
    }
    for (const player of this.progressionStore.state?.players || []) {
      for (const entry of player.progression?.coinTransactions || []) {
        if (!entry.id.startsWith('sp-') && !entry.id.startsWith('sb-')) continue;
        if (!paidEvents.has(entry.id))
          issues.push({ type:'sponsor-player-entry-without-paid-checkpoint', accountId:player.accountId, entryId:entry.id });
      }
    }
    const eventPaymentIds = new Set();
    for (const eventPayment of this.state.eventPayments) {
      if (eventPaymentIds.has(eventPayment.id)) issues.push({ type:'sponsor-event-payment-duplicate', paymentId:eventPayment.id });
      eventPaymentIds.add(eventPayment.id);
      if (!paidEvents.has(eventPayment.id)) issues.push({ type:'sponsor-event-payment-without-checkpoint', paymentId:eventPayment.id });
    }
    const allocation = splitP27SponsorBudget(this.state.totalBudget);
    const reserved = { clubs: 0, players: 0, competitionsAndEvents: 0 };
    for (const contract of this.state.contracts) {
      if (contract.status === 'active') {
        reserved[contract.pool] += contract.payments.filter(item => item.status === 'pending').reduce((sum, item) => sum + item.amount, 0);
        reserved[contract.pool] += contract.remainingBonusBudget;
      }
    }
    for (const key of Object.keys(reserved)) {
      if (!allocation.ok || this.state.remainingBudget[key] + reserved[key] > allocation[key])
        issues.push({ type: 'sponsor-budget-overcommitted', pool: key });
    }
    return { ok: issues.length === 0, totalBudget: this.state.totalBudget, remainingBudget: { ...this.state.remainingBudget }, contracts: this.state.contracts.length, eventPayments: this.state.eventPayments.length, issues };
  }
}
