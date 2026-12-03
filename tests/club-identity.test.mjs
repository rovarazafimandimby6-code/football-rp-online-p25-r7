import test from 'node:test';
import assert from 'node:assert/strict';
import { renderClubCrest, renderCompetitionMark, renderSponsorMark, renderBankMark, clubInitials } from '../src/club-identity.js';

test('club crests render a complete accessible badge with stable unique motif selection', () => {
  const first = renderClubCrest({ id: 'antananarivo-fc', name: 'Antananarivo Crown FC', colors: ['#1769aa','#092e55','#f3d36a'] });
  const second = renderClubCrest({ id: 'toamasina-united', name: 'Toamasina Coast FC', colors: ['#168b83','#064c4b','#e6d78b'] });
  assert.match(first, /aria-label="Écusson Antananarivo Crown FC"/);
  assert.match(first, /linearGradient/);
  assert.match(first, /crest-antananarivo-fc/);
  assert.notEqual(first, second);
  assert.match(second, /Toamasina Coast FC/);
});

test('club initials remain compact and deterministic', () => {
  assert.equal(clubInitials('Antananarivo Crown FC'), 'AC');
  assert.equal(clubInitials('Mahajanga'), 'M');
});

test('each league division receives a distinct official competition identity', () => {
  const marks = ['D1','D2','D3','D4','D5'].map(division => renderCompetitionMark({ id: 'league-'+division, title: 'League '+division, division }));
  assert.ok(marks.every(mark => mark.includes('competition-mark')));
  assert.equal(new Set(marks).size, 5);
});

test('cup identity uses a trophy mark and remains accessible', () => {
  const mark = renderCompetitionMark({ id: 'cup-of-champion', title: 'Cup of Champion', kind: 'cup' });
  assert.match(mark, /aria-label="Cup of Champion"/);
  assert.match(mark, /competition-mark-cup/);
  assert.match(mark, /COC/);
});

test('sponsor identities render as distinct commercial marks', () => {
  const first = renderSponsorMark({ id:'northstar-energy', name:'Northstar Energy', industry:'energy' });
  const second = renderSponsorMark({ id:'island-telecom', name:'Island Telecom', industry:'telecom' });
  assert.match(first, /brand-mark-sponsor/);
  assert.match(first, /aria-label="Sponsor Northstar Energy"/);
  assert.notEqual(first, second);
});

test('bank identities render as institutional marks, separate from sponsor marks', () => {
  const bank = renderBankMark({ id:'mada-capital-bank', name:'Mada Capital Bank', industry:'finance' });
  const sponsor = renderSponsorMark({ id:'mada-capital-bank', name:'Mada Capital Bank', industry:'finance' });
  assert.match(bank, /brand-mark-bank/);
  assert.match(bank, /aria-label="Banque Mada Capital Bank"/);
  assert.notEqual(bank, sponsor);
});

test('the same bank keeps the same visual identity across separate loans', () => {
  const first = renderBankMark({ id:'loan-100', brandKey:'mada-capital-bank', name:'Mada Capital Bank', industry:'finance' });
  const second = renderBankMark({ id:'loan-205', brandKey:'mada-capital-bank', name:'Mada Capital Bank', industry:'finance' });
  const firstStyle = first.match(/style="([^"]+)"/)?.[1];
  const secondStyle = second.match(/style="([^"]+)"/)?.[1];
  assert.equal(firstStyle, secondStyle);
});

test('the same sponsor keeps the same visual identity across separate contracts', () => {
  const first = renderSponsorMark({ id:'contract-100', brandKey:'northstar-energy', name:'Northstar Energy', industry:'energy' });
  const second = renderSponsorMark({ id:'contract-205', brandKey:'northstar-energy', name:'Northstar Energy', industry:'energy' });
  const firstStyle = first.match(/style="([^"]+)"/)?.[1];
  const secondStyle = second.match(/style="([^"]+)"/)?.[1];
  assert.equal(firstStyle, secondStyle);
});
