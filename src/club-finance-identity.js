import { renderBankMark, renderSponsorMark } from './club-identity.js';

const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[char]));
const amount = value => Number.isSafeInteger(value) && value > 0
  ? value.toLocaleString('fr-FR') + ' crédits'
  : '';

/**
 * Renders only recorded club-finance partners. It never invents sponsors,
 * lenders, contract values or payment status.
 */
export function renderClubFinanceIdentityCards({ sponsors = [], loans = [] } = {}) {
  const sponsorCards = (Array.isArray(sponsors) ? sponsors : []).filter(item =>
    item && typeof item === 'object' && item.id && item.name
  ).map(item => {
    const value = amount(item.contractValue ?? item.weeklyPayment);
    const status = item.status === 'completed' ? 'PARTENARIAT TERMINÉ'
      : item.status === 'active' ? 'PARTENARIAT ACTIF' : 'PARTENARIAT';
    return '<article class="finance-identity-card finance-sponsor-card">'
      + renderSponsorMark({ id:item.id, brandKey:item.brandId || item.name || item.id, name:item.name, industry:item.industry || 'general', size:54 })
      + '<div class="finance-identity-copy"><b>' + safe(item.name) + '</b>'
      + '<span>' + status + '</span>'
      + (value ? '<small>' + value + '</small>' : '')
      + '</div></article>';
  }).join('');
  const bankCards = (Array.isArray(loans) ? loans : []).filter(item =>
    item && typeof item === 'object' && item.id && (item.lender || item.name)
  ).map(item => {
    const principal = amount(item.principal);
    const status = item.status === 'repaid' ? 'PRÊT REMBOURSÉ' : 'FINANCEMENT EN COURS';
    return '<article class="finance-identity-card finance-bank-card">'
      + renderBankMark({ id:item.id, brandKey:item.lenderId || item.bankId || item.lender || item.name, name:item.lender || item.name, industry:'finance', size:54 })
      + '<div class="finance-identity-copy"><b>' + safe(item.lender || item.name) + '</b>'
      + '<span>' + status + '</span>'
      + (principal ? '<small>Capital : ' + principal + '</small>' : '')
      + '</div></article>';
  }).join('');
  if (!sponsorCards && !bankCards) return '';
  return '<section class="club-finance-identities">'
    + (sponsorCards ? '<div class="finance-identity-group"><h3>PARTENAIRES</h3><div class="finance-identity-grid">' + sponsorCards + '</div></div>' : '')
    + (bankCards ? '<div class="finance-identity-group"><h3>ÉTABLISSEMENTS FINANCIERS</h3><div class="finance-identity-grid">' + bankCards + '</div></div>' : '')
    + '</section>';
}
