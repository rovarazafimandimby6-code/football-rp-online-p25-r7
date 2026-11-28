import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { JsonProgressionStore } from '../server/progression-store.js';
import { JsonClubFinanceService } from '../server/club-finance-service.js';
import { P27SponsorshipService } from '../server/p27-sponsorship-service.js';
import { reviewP27SponsorApplicationAdmin, listP27SponsorApplicationsAdmin } from '../server/p27-sponsor-admin-review.js';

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
