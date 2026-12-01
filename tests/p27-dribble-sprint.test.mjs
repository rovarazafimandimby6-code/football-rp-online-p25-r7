import test from 'node:test';
import assert from 'node:assert/strict';
import { dribbleLead, dribbleControlProfile } from '../src/gameplay-tuning.js';

test('P27 conduite : le sprint pousse le ballon plus loin devant que la conduite normale', () => {
  const player = { role: 'MID', attributes: { control: 70 } };
  assert.ok(dribbleLead(player, 7, true) > dribbleLead(player, 7, false));
});

test('P27 conduite : le bonus de poussée dépend du poste', () => {
  const control = 70;
  const sprintLead = role => dribbleLead({ role, attributes: { control } }, 7, true);
  assert.ok(sprintLead('FWD') > sprintLead('MID'));
  assert.ok(sprintLead('MID') > sprintLead('DEF'));
  assert.ok(sprintLead('DEF') > sprintLead('GK'));
});

test('P27 conduite : le sprint conserve une poussée bornée et le contrôle normal reste inchangé', () => {
  const skilled = { role: 'FWD', attributes: { control: 99 } };
  const novice = { role: 'FWD', attributes: { control: 1 } };
  assert.ok(dribbleLead(skilled, 20, true) <= 1.58);
  assert.ok(dribbleLead(novice, 20, true) <= 1.58);
  assert.ok(dribbleLead(skilled, 7, false) <= 1.12);
});


test('P27 contrôle sous pression : le ballon est protégé du côté opposé au défenseur', () => {
  const carrier = { role: 'MID', preferredFoot: 'right', attributes: { control: 80 } };
  const rightThreat = dribbleControlProfile(carrier, 3, 0.9, 1, false);
  const leftThreat = dribbleControlProfile(carrier, 3, 0.9, -1, false);
  const noThreat = dribbleControlProfile(carrier, 3, 0, 0, false);
  assert.ok(rightThreat.shieldOffset < 0);
  assert.ok(leftThreat.shieldOffset > 0);
  assert.equal(noThreat.shieldOffset, 0);
  assert.ok(rightThreat.pressure > noThreat.pressure);
});

test('P27 contrôle sous pression : le contrôle technique réduit les touches imprécises', () => {
  const elite = { attributes: { control: 95 } };
  const novice = { attributes: { control: 25 } };
  const eliteProfile = dribbleControlProfile(elite, 5, 0.8, 1, false);
  const noviceProfile = dribbleControlProfile(novice, 5, 0.8, 1, false);
  assert.ok(eliteProfile.touchRateScale > noviceProfile.touchRateScale);
  assert.ok(eliteProfile.leadScale < noviceProfile.leadScale);
  assert.ok(eliteProfile.shieldOffset < noviceProfile.shieldOffset);
});

test('P27 contrôle sous pression : sprint et intensité restent bornés', () => {
  const player = { attributes: { control: 50 } };
  const normal = dribbleControlProfile(player, 5, 0.7, -1, false);
  const sprint = dribbleControlProfile(player, 12, 1, -1, true);
  for (const profile of [normal, sprint]) {
    assert.ok(profile.leadScale >= 0.86 && profile.leadScale <= 1.22);
    assert.ok(profile.touchRateScale >= 0.62 && profile.touchRateScale <= 1.16);
    assert.ok(Math.abs(profile.shieldOffset) <= 0.09);
  }
});
