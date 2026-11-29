import test from 'node:test';
import assert from 'node:assert/strict';
import { OnlineAccountClient } from '../src/online-account-client.js';

function fixture({ token = 'x'.repeat(48), fetchImpl } = {}) {
  const calls = [];
  const client = new OnlineAccountClient({
    baseUrl: 'https://game.example',
    storage: null,
    fetchImpl: fetchImpl || (async (url, options) => {
      calls.push({ url, options });
      const payload = url.endsWith('/api/contract')
        ? { career: { wallet: 1000, clubId: null, contract: null, offers: [], history: [], loanOffers: [], loanHistory: [] }, rosterSync: { pending: 0 } }
        : { ok: true, career: { clubId: 'club-a' } };
      return { ok: true, status: 200, json: async () => payload };
    })
  });
  if (token) {
    client.token = token;
    client.account = { id: 'account-1', playerId: 'FRP-123456' };
  }
  return { client, calls };
}

test('P27 mercato client: lit le contrat serveur avec authentification', async () => {
  const { client, calls } = fixture();
  const result = await client.getContract();
  assert.equal(result.career.wallet, 1000);
  assert.equal(calls[0].url, 'https://game.example/api/contract');
  assert.equal(calls[0].options.headers.authorization, 'Bearer ' + 'x'.repeat(48));
  assert.equal(calls[0].options.credentials, 'same-origin');
});

test('P27 mercato client: utilise les routes serveur officielles pour contrats, transferts et prêts', async () => {
  const { client, calls } = fixture();
  await client.signContract({ clubId: 'club-a', salary: 500, durationDays: 180 });
  await client.renewContract({ salary: 650, durationDays: 180 });
  await client.terminateContract();
  await client.requestTransferOffer({ toClubId: 'club-b' });
  await client.acceptTransferOffer('offer-12345678');
  await client.rejectTransferOffer('offer-abcdefgh');
  await client.requestLoanOffer({ toClubId: 'club-c', durationDays: 30 });
  await client.acceptLoanOffer('loan-12345678');
  await client.rejectLoanOffer('loan-abcdefgh');
  assert.deepEqual(calls.map(call => new URL(call.url).pathname), [
    '/api/contract/sign', '/api/contract/renew', '/api/contract/terminate',
    '/api/transfer/offers', '/api/transfer/offers/offer-12345678/accept',
    '/api/transfer/offers/offer-abcdefgh/reject', '/api/loan/offers',
    '/api/loan/offers/loan-12345678/accept', '/api/loan/offers/loan-abcdefgh/reject'
  ]);
  assert.ok(calls.every(call => call.options.method === 'POST' && call.options.headers.authorization));
  assert.deepEqual(JSON.parse(calls[0].options.body), { clubId: 'club-a', salary: 500, durationDays: 180 });
  assert.deepEqual(JSON.parse(calls[6].options.body), { toClubId: 'club-c', durationDays: 30 });
});

test('P27 mercato client: refuse les actions sans session avant tout appel réseau', async () => {
  const { client, calls } = fixture({ token: null });
  await assert.rejects(client.getContract(), /NOT_AUTHENTICATED/);
  await assert.rejects(client.signContract({ clubId: 'club-a' }), /NOT_AUTHENTICATED/);
  await assert.rejects(client.requestTransferOffer({ toClubId: 'club-b' }), /NOT_AUTHENTICATED/);
  assert.equal(calls.length, 0);
});

test('P27 mercato client: valide les paramètres sensibles avant requête', async () => {
  const { client, calls } = fixture();
  await assert.rejects(client.signContract({ clubId: '', salary: 10 }), /INVALID_CONTRACT_REQUEST/);
  await assert.rejects(client.renewContract({ salary: -1 }), /INVALID_CONTRACT_REQUEST/);
  await assert.rejects(client.requestTransferOffer({ toClubId: '' }), /INVALID_TRANSFER_REQUEST/);
  await assert.rejects(client.acceptTransferOffer('bad'), /INVALID_TRANSFER_OFFER_ID/);
  await assert.rejects(client.requestLoanOffer({ toClubId: 'club-a', durationDays: 2 }), /INVALID_LOAN_REQUEST/);
  await assert.rejects(client.rejectLoanOffer('bad'), /INVALID_LOAN_OFFER_ID/);
  assert.equal(calls.length, 0);
});

test('P27 mercato client: rejette une réponse de contrat serveur mal formée', async () => {
  const { client } = fixture({ fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ career: { offers: [] } }) }) });
  await assert.rejects(client.getContract(), /INVALID_CONTRACT_RESPONSE/);
});
