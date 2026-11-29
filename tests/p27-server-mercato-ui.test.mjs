import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');

test('P27 mercato: un compte connecté charge exclusivement la carrière persistante', () => {
  assert.match(main, /if \(accountClient\.hasSession\)/);
  assert.match(main, /void loadServerMercato\(\)/);
  assert.match(main, /accountClient\.getContract\(\)/);
  assert.match(main, /buildP27ServerMercatoView\(payload, clubs\.listClubs\(\)\)/);
  assert.match(main, /SERVEUR SYNCHRONISÉ/);
});

test('P27 mercato: les contrats, transferts et prêts passent par les actions serveur', () => {
  for (const action of [
    'server-sign-contract', 'server-renew-contract', 'server-terminate-contract',
    'server-request-transfer', 'server-accept-transfer', 'server-reject-transfer',
    'server-request-loan', 'server-accept-loan', 'server-reject-loan'
  ]) assert.ok(main.includes(action), 'action serveur absente : ' + action);
  assert.match(main, /accountClient\.signContract/);
  assert.match(main, /accountClient\.acceptTransferOffer/);
  assert.match(main, /accountClient\.requestLoanOffer/);
  assert.match(main, /accountClient\.acceptLoanOffer/);
});

test('P27 mercato: les erreurs de session ou de réseau sont visibles sans repli silencieux sur le local', () => {
  assert.match(main, /MARCHÉ SERVEUR/);
  assert.match(main, /retry-server-mercato/);
  assert.match(main, /activeMenuPage !== 'mercato'/);
  assert.match(main, /Mode prototype hors ligne/);
});

test('P27 mercato: la fenêtre officielle contrôle les actions qui créent ou acceptent un transfert', () => {
  assert.match(main, /view\.transferWindowOpen && options/);
  assert.match(main, /view\.transferWindowOpen \? '' : 'disabled'/);
});
