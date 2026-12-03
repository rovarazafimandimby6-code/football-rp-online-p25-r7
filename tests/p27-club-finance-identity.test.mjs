import test from 'node:test';
import assert from 'node:assert/strict';
import { renderClubFinanceIdentityCards } from '../src/club-finance-identity.js';

test('club finance identity cards display recorded sponsors and lenders only', () => {
  const html = renderClubFinanceIdentityCards({
    sponsors:[{id:'sponsor-one',name:'Northstar Energy',contractValue:120000,status:'active'}],
    loans:[{id:'bank-one',lender:'Mada Capital Bank',principal:500000,status:'active'}]
  });
  assert.match(html,/finance-sponsor-card/);
  assert.match(html,/Sponsor Northstar Energy/);
  assert.match(html,/finance-bank-card/);
  assert.match(html,/Banque Mada Capital Bank/);
  assert.match(html,/120\s?000 crédits/);
  assert.match(html,/500\s?000 crédits/);
});

test('club finance identity cards escape names and do not invent missing identities', () => {
  assert.equal(renderClubFinanceIdentityCards({sponsors:[],loans:[]}), '');
  const html = renderClubFinanceIdentityCards({
    sponsors:[{id:'s-2',name:'<Sponsor & Co>'}],
    loans:[{id:'l-2',lender:'<Banque "A">' }]
  });
  assert.match(html,/&lt;Sponsor &amp; Co&gt;/);
  assert.match(html,/&lt;Banque &quot;A&quot;&gt;/);
  assert.equal((html.match(/finance-sponsor-card/g)||[]).length,1);
  assert.equal((html.match(/finance-bank-card/g)||[]).length,1);
});
