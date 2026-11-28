import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { JsonProgressionStore } from '../server/progression-store.js';
import { JsonClubFinanceService } from '../server/club-finance-service.js';
import { P27SponsorshipService } from '../server/p27-sponsorship-service.js';

function setup() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'p27-sponsor-applications-'));
  const progressionStore = new JsonProgressionStore(path.join(directory, 'progression'));
  const clubFinanceService = new JsonClubFinanceService(path.join(directory, 'finance'), { clubs:DEFAULT_CLUBS });
  const service = new P27SponsorshipService(path.join(directory, 'sponsorship'), {
    clubFinanceService, progressionStore, programBudget:100000, now:() => 1000
  });
  return { directory, progressionStore, clubFinanceService, service, cleanup:() => rmSync(directory, { recursive:true, force:true }) };
}

const evidence = {
  source:'server-finalized-official-league-results',
  metrics:{ matches:12, wins:7, draws:3, losses:2, winRate:0.5833, points:24 },
  coverage:{ competitions:1, completedFixtures:12 }
};

test('P27 sponsoring : une candidature club conserve les preuves officielles sans réserver de budget', () => {
  const f = setup();
  try {
    const clubId = DEFAULT_CLUBS[0].id;
    const before = { ...f.service.state.remainingBudget };
    const result = f.service.applyForSponsorship({
      id:'club-application-001', sponsorId:'orange', division:'D5',
      contractType:'club-main', applicantType:'club', recipientId:clubId,
      evidence, appliedAt:1000
    });
    assert.equal(result.ok, true);
    assert.equal(result.application.status, 'pending');
    assert.deepEqual(result.application.evidence, evidence);
    assert.deepEqual(f.service.state.remainingBudget, before);
    assert.equal(f.service.getApplications({ recipientId:clubId, status:'pending' }).length, 1);
    assert.equal(f.service.audit().ok, true, JSON.stringify(f.service.audit().issues));
  } finally { f.cleanup(); }
});

test('P27 sponsoring : une candidature personnelle est distincte de la candidature club', () => {
  const f = setup();
  try {
    const result = f.service.applyForSponsorship({
      id:'player-application-001', sponsorId:'nike', division:'D1',
      contractType:'player-personal', applicantType:'player', recipientId:'account-player-1',
      evidence:{
        source:'server-finalized-player-career',
        metrics:{ matches:20, goals:8, assists:5, averageRating:7.8, ratingSampleSize:18 }
      },
      appliedAt:1000
    });
    assert.equal(result.ok, true);
    assert.equal(result.application.applicantType, 'player');
    assert.equal(f.service.getApplications({ applicantType:'player' }).length, 1);
  } finally { f.cleanup(); }
});

test('P27 sponsoring : les candidatures répétées sont idempotentes et peuvent être retirées', () => {
  const f = setup();
  try {
    const input = {
      id:'club-application-002', sponsorId:'airtel', division:'D5',
      contractType:'club-secondary', applicantType:'club',
      recipientId:DEFAULT_CLUBS[0].id, evidence, appliedAt:1000
    };
    assert.equal(f.service.applyForSponsorship(input).ok, true);
    const duplicate = f.service.applyForSponsorship({ ...input, id:'another-application-id' });
    assert.equal(duplicate.ok, true);
    assert.equal(duplicate.duplicate, true);
    assert.equal(f.service.state.applications.length, 1);
    const withdrawn = f.service.withdrawApplication('club-application-002', 1100);
    assert.equal(withdrawn.ok, true);
    assert.equal(withdrawn.application.status, 'withdrawn');
    assert.equal(f.service.withdrawApplication('club-application-002', 1200).duplicate, true);
  } finally { f.cleanup(); }
});

test('P27 sponsoring : refuse les preuves client invalides et les types de candidature incohérents', () => {
  const f = setup();
  try {
    const base = {
      id:'invalid-application', sponsorId:'orange', division:'D5',
      contractType:'club-main', applicantType:'club',
      recipientId:DEFAULT_CLUBS[0].id, evidence, appliedAt:1000
    };
    assert.equal(f.service.applyForSponsorship({ ...base, evidence:{ source:'client', metrics:{} } }).reason, 'invalid-sponsor-application');
    assert.equal(f.service.applyForSponsorship({ ...base, applicantType:'player' }).reason, 'invalid-sponsor-application');
    assert.equal(f.service.state.applications.length, 0);
  } finally { f.cleanup(); }
});
