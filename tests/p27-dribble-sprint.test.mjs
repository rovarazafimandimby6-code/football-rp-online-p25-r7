import test from 'node:test';
import assert from 'node:assert/strict';
import { dribbleLead } from '../src/gameplay-tuning.js';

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
