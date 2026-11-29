import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { JsonProgressionStore } from '../server/progression-store.js';
import { JsonClubFinanceService } from '../server/club-finance-service.js';
import { P27SponsorshipService } from '../server/p27-sponsorship-service.js';
import { reviewP27SponsorApplicationAdmin, listP27SponsorApplicationsAdmin, createP27SponsorOfferAdmin } from '../server/p27-sponsor-admin-review.js';

const token = 'p27-admin-test-secret-0123456789abcdef';
const evidence = {
  source:'server-finalized-official-league-results',
  metrics:{ matches:12, wins:7, draws:3, losses:2, points:24 }
};

function setup() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'p27-sponsor-admin-review-'));
  const progressionStore = new JsonProgressionStore(path.join(directory, 'progression'));
  const clubFinanceService = new JsonClubFinanceService(path.join(directory, 'finance'), { clubs:DEFAULT_CLUBS });
  const service = new P27SponsorshipService(path.join(directory, 'sponsorship'), {
    clubFinanceService, progressionStore, programBudget:100000, now:() => 1000
  });
  service.applyForSponsorship({
    id:'admin-review-app-001', sponsorId:'orange', division:'D5',
    contractType:'club-main', applicantType:'club',
    recipientId:DEFAULT_CLUBS[0].id, evidence, appliedAt:1000
  });
  return { service, cleanup:() => rmSync(directory, { recursive:true, force:true }) };
}

test('P27 admin sponsor : refuse toute revue si le secret admin est absent ou trop court', () => {
  const f = setup();
  try {
    assert.equal(reviewP27SponsorApplicationAdmin({
      service:f.service, applicationId:'admin-review-app-001', token:token,
      body:{ decision:'approved' }, expectedToken:null
    }).status, 503);
    assert.equal(reviewP27SponsorApplicationAdmin({
      service:f.service, applicationId:'admin-review-app-001', token:token,
      body:{ decision:'approved' }, expectedToken:'short'
    }).status, 503);
    assert.equal(f.service.getApplications({ status:'pending' }).length, 1);
  } finally { f.cleanup(); }
});

test('P27 admin sponsor : rejette un jeton absent ou incorrect sans modifier la candidature', () => {
  const f = setup();
  try {
    for (const candidate of ['', 'wrong-admin-token']) {
      assert.equal(reviewP27SponsorApplicationAdmin({
        service:f.service, applicationId:'admin-review-app-001', token:candidate,
        body:{ decision:'approved' }, expectedToken:token
      }).status, 401);
    }
    assert.equal(f.service.getApplications({ status:'pending' }).length, 1);
  } finally { f.cleanup(); }
});

test('P27 admin sponsor : valide la décision, ignore reviewerId client et conserve une trace admin', () => {
  const f = setup();
  try {
    const result = reviewP27SponsorApplicationAdmin({
      service:f.service, applicationId:'admin-review-app-001', token,
      body:{ decision:'approved', note:'Dossier vérifié', reviewerId:'attacker' },
      expectedToken:token, now:1200
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.application.status, 'approved');
    assert.deepEqual(result.body.application.review, {
      reviewerId:'p27-admin', reviewedAt:1200, note:'Dossier vérifié'
    });
    assert.equal(f.service.state.contracts.length, 0);
    assert.equal(f.service.state.remainingBudget.clubs, 60000);
  } finally { f.cleanup(); }
});

test('P27 admin sponsor : refuse les décisions, notes et identifiants invalides', () => {
  const f = setup();
  try {
    for (const body of [
      { decision:'pending' },
      { decision:'approved', note:'x'.repeat(241) },
      { decision:'rejected', note:12 }
    ]) {
      assert.equal(reviewP27SponsorApplicationAdmin({
        service:f.service, applicationId:'admin-review-app-001', token,
        body, expectedToken:token, now:1200
      }).status, 400);
    }
    assert.equal(reviewP27SponsorApplicationAdmin({
      service:f.service, applicationId:'bad/id', token,
      body:{ decision:'approved' }, expectedToken:token, now:1200
    }).status, 400);
    assert.equal(f.service.getApplications({ status:'pending' }).length, 1);
  } finally { f.cleanup(); }
});

test('P27 admin sponsor : candidature absente ou déjà traitée renvoie un conflit cohérent', () => {
  const f = setup();
  try {
    assert.equal(reviewP27SponsorApplicationAdmin({
      service:f.service, applicationId:'missing-app', token,
      body:{ decision:'approved' }, expectedToken:token, now:1200
    }).status, 404);
    assert.equal(reviewP27SponsorApplicationAdmin({
      service:f.service, applicationId:'admin-review-app-001', token,
      body:{ decision:'rejected' }, expectedToken:token, now:1200
    }).status, 200);
    assert.equal(reviewP27SponsorApplicationAdmin({
      service:f.service, applicationId:'admin-review-app-001', token,
      body:{ decision:'approved' }, expectedToken:token, now:1300
    }).status, 409);
  } finally { f.cleanup(); }
});

test('P27 admin sponsor : file administrative protégée et filtrable par statut', () => {
  const f = setup();
  try {
    assert.equal(listP27SponsorApplicationsAdmin({
      service:f.service, token:'bad-token', expectedToken:token
    }).status, 401);
    const pending = listP27SponsorApplicationsAdmin({
      service:f.service, token, expectedToken:token
    });
    assert.equal(pending.status, 200);
    assert.equal(pending.body.applications.length, 1);
    assert.equal(pending.body.applications[0].status, 'pending');
    assert.equal(listP27SponsorApplicationsAdmin({
      service:f.service, token, status:'all', expectedToken:token
    }).body.applications.length, 1);
    assert.equal(listP27SponsorApplicationsAdmin({
      service:f.service, token, status:'invalid', expectedToken:token
    }).status, 400);
  } finally { f.cleanup(); }
});


test('P27 admin sponsor : crée une offre uniquement depuis une candidature approuvée et des conditions explicites', () => {
  const f = setup();
  try {
    assert.equal(createP27SponsorOfferAdmin({
      service:f.service, applicationId:'admin-review-app-001', token,
      body:{ fixedAmount:9000, expiresAt:2000, midSeasonAt:3000, endsAt:4000 },
      expectedToken:token, now:1200, createId:()=>'admin-offer-001'
    }).status, 409);
    assert.equal(reviewP27SponsorApplicationAdmin({
      service:f.service, applicationId:'admin-review-app-001', token,
      body:{ decision:'approved' }, expectedToken:token, now:1200
    }).status, 200);
    const created = createP27SponsorOfferAdmin({
      service:f.service, applicationId:'admin-review-app-001', token,
      body:{ fixedAmount:9000, bonusBudget:500, expiresAt:2000, midSeasonAt:3000, endsAt:4000,
        sponsorId:'attacker-sponsor', recipientId:'attacker-recipient', division:'D1' },
      expectedToken:token, now:1300, createId:()=>'admin-offer-001'
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.offer.sponsorId, 'orange');
    assert.equal(created.body.offer.recipientId, DEFAULT_CLUBS[0].id);
    assert.equal(created.body.offer.division, 'D5');
    assert.equal(created.body.offer.fixedAmount, 9000);
    assert.equal(created.body.offer.bonusBudget, 500);
    assert.equal(created.body.offer.applicationId, 'admin-review-app-001');
    assert.equal(f.service.getApplications()[0].status, 'offered');
    assert.equal(f.service.state.remainingBudget.clubs, 60000);
    assert.equal(f.service.state.contracts.length, 0);
    const accepted = f.service.acceptOffer('admin-offer-001', 1400);
    assert.equal(accepted.ok, true);
    assert.equal(accepted.contract.fixedAmount, 9000);
    assert.equal(f.service.getApplications()[0].status, 'contracted');
    assert.equal(f.service.state.remainingBudget.clubs, 50500);
    const duplicate = f.service.acceptOffer('admin-offer-001', 1500);
    assert.equal(duplicate.ok, true);
    assert.equal(duplicate.duplicate, true);
    assert.equal(f.service.state.contracts.length, 1);
    assert.equal(f.service.state.remainingBudget.clubs, 50500);
  } finally { f.cleanup(); }
});

test('P27 admin sponsor : refuse une offre avec des dates ou montants invalides sans toucher au dossier', () => {
  const f = setup();
  try {
    reviewP27SponsorApplicationAdmin({
      service:f.service, applicationId:'admin-review-app-001', token,
      body:{ decision:'approved' }, expectedToken:token, now:1200
    });
    for (const body of [
      { fixedAmount:0, expiresAt:2000, midSeasonAt:3000, endsAt:4000 },
      { fixedAmount:100, expiresAt:1200, midSeasonAt:3000, endsAt:4000 },
      { fixedAmount:100, expiresAt:2000, midSeasonAt:3000, endsAt:3000 },
      { fixedAmount:100, expiresAt:3500, midSeasonAt:3000, endsAt:4000 },
      { fixedAmount:100, expiresAt:2000, midSeasonAt:3000, endsAt:4000, bonusBudget:-1 }
    ]) {
      assert.equal(createP27SponsorOfferAdmin({
        service:f.service, applicationId:'admin-review-app-001', token,
        body, expectedToken:token, now:1200
      }).status, 400);
    }
    assert.equal(f.service.getApplications()[0].status, 'approved');
    assert.equal(f.service.getOffers().length, 0);
  } finally { f.cleanup(); }
});


test('P27 admin sponsor : refuse les plafonds techniques et une expiration égale à la mi-saison', () => {
  const f = setup();
  try {
    assert.equal(reviewP27SponsorApplicationAdmin({
      service:f.service, applicationId:'admin-review-app-001', token,
      body:{ decision:'approved' }, expectedToken:token, now:1200
    }).status, 200);
    const invalidTerms = [
      { fixedAmount:1_000_000_001, expiresAt:2000, midSeasonAt:3000, endsAt:4000 },
      { fixedAmount:1000, bonusBudget:1_000_000_001, expiresAt:2000, midSeasonAt:3000, endsAt:4000 },
      { fixedAmount:1000, expiresAt:3000, midSeasonAt:3000, endsAt:4000 }
    ];
    for (const body of invalidTerms) {
      assert.equal(createP27SponsorOfferAdmin({
        service:f.service, applicationId:'admin-review-app-001', token,
        body, expectedToken:token, now:1200
      }).status, 400);
    }
    assert.equal(f.service.getApplications()[0].status, 'approved');
    assert.equal(f.service.getOffers().length, 0);
  } finally { f.cleanup(); }
});
