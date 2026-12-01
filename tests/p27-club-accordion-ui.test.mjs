import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

test('P27 clubs : les divisions locales et serveur sont des accordéons compacts', () => {
  assert.match(main, /<details class="club-division" data-division=/);
  assert.match(main, /return '<details class="club-division" data-division=/);
  assert.match(main, /group\.open=hasMatches/);
  assert.match(main, /group\.division==='D1'\?' open':''/);
});

test('P27 clubs : le filtrage ouvre les divisions utiles et masque les divisions vides', () => {
  assert.match(main, /const hasMatches=cards\.some/);
  assert.match(main, /group\.classList\.toggle\('hidden',!hasMatches\)/);
  assert.match(css, /details\.club-division\[open\] > summary\.club-division-heading/);
  assert.match(css, /details\.club-division > \.club-grid/);
});

test('P27 interface clubs : les divisions ont une commande tactile et un état ouvert visible', () => {
  assert.match(css, /summary\.club-division-heading::-webkit-details-marker/);
  assert.match(css, /content:"＋"/);
  assert.match(css, /content:"−"/);
});
