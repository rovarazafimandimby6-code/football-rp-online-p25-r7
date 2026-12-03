const PALETTES = Object.freeze({
  'antananarivo-fc': ['#1769aa', '#092e55', '#f3d36a'],
  'toamasina-united': ['#c33c45', '#641d2a', '#f4e7d0'],
  'mahajanga-city': ['#d8aa45', '#76501a', '#fff0b8'],
  'fianarantsoa-athletic': ['#7856b8', '#34215e', '#e6d8ff'],
  'antsirabe-sport': ['#32945b', '#145332', '#d6f4df']
});
const DIVISION_PALETTES = Object.freeze({
  D1:['#e9bd62','#6f481b','#fff0c5'],
  D2:['#8fc8ed','#245477','#e8f6ff'],
  D3:['#d99b70','#713b27','#ffead8'],
  D4:['#b7a4e8','#493778','#f1eaff'],
  D5:['#91c4a4','#28583d','#e5f5e9']
});
const hashId = value => Array.from(String(value || 'club')).reduce((hash, char) => (Math.imul(hash,31)+char.charCodeAt(0))>>>0, 2166136261);
const clean = value => String(value ?? '').replace(/[&<>"']/g, '');
const safeSvgId = value => String(value || 'mark').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0,48) || 'mark';

export function clubInitials(name = 'FC') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts.slice(0, 2) : [String(name).slice(0, 2)])
    .map(part => Array.from(part)[0] || '').join('').toUpperCase().slice(0, 3) || 'FC';
}

export function clubPalette(clubId, fallback = 'antananarivo-fc', customColors = null) {
  if (Array.isArray(customColors) && customColors.length >= 3 && customColors.slice(0,3).every(color => /^#[0-9a-f]{6}$/i.test(color))) return customColors.slice(0,3);
  return [...(PALETTES[clubId] || PALETTES[fallback])];
}

const CREST_SHELLS = [
  { outer:'M8 7H92L86 68Q82 91 50 107Q18 91 14 68Z', inner:'M15 13H85L80 67Q76 86 50 100Q24 86 20 67Z' },
  { outer:'M9 8H91V59Q89 88 50 105Q11 88 9 59Z', inner:'M16 14H84V58Q82 82 50 97Q18 82 16 58Z' },
  { outer:'M8 8H92L88 75Q82 96 50 105Q18 96 12 75Z', inner:'M15 14H85L81 72Q76 89 50 98Q24 89 19 72Z' },
  { outer:'M10 7H90L84 78 50 106 16 78Z', inner:'M17 14H83L78 74 50 98 22 74Z' },
  { outer:'M7 12 50 5 93 12 86 73Q80 93 50 106Q20 93 14 73Z', inner:'M15 17 50 11 85 17 79 70Q74 87 50 98Q26 87 21 70Z' }
];
const CREST_MOTIFS = [
  '<path d="M50 29 56 42 70 44 60 54 62 68 50 61 38 68 40 54 30 44 44 42Z"/>',
  '<path d="M50 29 68 43 62 66 50 76 38 66 32 43Z"/><path d="M40 48h20M50 38v29" fill="none" stroke="var(--crest-dark)" stroke-width="4"/>',
  '<path d="M50 29c-15 0-24 12-24 25 0 12 10 21 24 21s24-9 24-21c0-13-9-25-24-25Z"/><path d="M38 54h24M50 42v24" fill="none" stroke="var(--crest-dark)" stroke-width="4"/>',
  '<path d="M31 37h38v10c0 18-9 27-19 32-10-5-19-14-19-32Z"/><path d="M39 48h22M50 40v28" fill="none" stroke="var(--crest-dark)" stroke-width="4"/>',
  '<path d="M50 29 71 42 64 67 50 77 36 67 29 42Z"/><path d="m39 53 8 8 15-18" fill="none" stroke="var(--crest-dark)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="M50 29 58 43 74 45 62 56 65 72 50 64 35 72 38 56 26 45 42 43Z"/><circle cx="50" cy="52" r="7" fill="var(--crest-dark)"/>'
];

export function renderClubCrest({ id = 'antananarivo-fc', name = 'Football Club', size = 56, compact = false, colors = null } = {}) {
  const [primary, dark, accent] = clubPalette(id, 'antananarivo-fc', colors);
  const initials = clubInitials(name);
  const label = clean(name);
  const safeId = safeSvgId(id);
  const motif = CREST_MOTIFS[hashId(id) % CREST_MOTIFS.length];
  const shell = CREST_SHELLS[hashId(id + ':shape') % CREST_SHELLS.length];
  const stripe = hashId(id + ':stripe') % 3;
  const stripes = stripe === 0
    ? '<path d="M23 22 43 22 31 77 22 69Z M57 22 77 22 78 69 69 77Z" fill="rgba(255,255,255,.13)"/>'
    : stripe === 1
      ? '<path d="M22 44h56v10H22z M25 61h50v5H25z" fill="rgba(255,255,255,.13)"/>'
      : '<path d="m22 22 10 0 36 55H56Z M68 22h10L42 77H32Z" fill="rgba(255,255,255,.11)"/>';
  const fontSize = initials.length > 2 ? 9 : 11;
  return `<span class="club-crest-svg${compact ? ' compact' : ''}" role="img" aria-label="Écusson ${label}" style="--crest-primary:${primary};--crest-dark:${dark};--crest-accent:${accent};--crest-size:${size}px"><svg viewBox="0 0 100 112" aria-hidden="true" focusable="false"><defs><linearGradient id="crest-${safeId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--crest-primary)"/><stop offset="1" stop-color="var(--crest-dark)"/></linearGradient><linearGradient id="metal-${safeId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff4ce"/><stop offset=".48" stop-color="var(--crest-accent)"/><stop offset="1" stop-color="#8c6425"/></linearGradient></defs><path d="${shell.outer}" fill="#101a25" stroke="url(#metal-${safeId})" stroke-width="5"/><path d="${shell.inner}" fill="url(#crest-${safeId})"/>${stripes}<path d="${shell.inner}" transform="translate(0 1) scale(1 .98)" fill="none" stroke="rgba(255,255,255,.72)" stroke-width="1.5"/><path d="M36 19 50 10 64 19" fill="none" stroke="url(#metal-${safeId})" stroke-width="3" stroke-linecap="round"/><circle cx="50" cy="31" r="15" fill="rgba(8,16,25,.38)" stroke="url(#metal-${safeId})" stroke-width="2"/><g fill="var(--crest-accent)" stroke="rgba(15,24,34,.35)" stroke-width="1">${motif}</g><path d="M24 78H76L69 91H31Z" fill="url(#metal-${safeId})" stroke="#6d5225" stroke-width="1"/><text x="50" y="87" text-anchor="middle" fill="#17202a" font-size="${fontSize}" font-weight="900" letter-spacing=".7" font-family="Arial,sans-serif">${initials}</text><path d="M18 31 10 25M82 31 90 25" stroke="var(--crest-accent)" stroke-width="3" stroke-linecap="round"/></svg></span>`;
}

export function renderCompetitionMark({ id = 'p27-league', title = 'Compétition', kind = 'league', division = 'D1', size = 64 } = {}) {
  const [primary, dark, accent] = DIVISION_PALETTES[division] || DIVISION_PALETTES.D1;
  const safeId = safeSvgId(id);
  const cup = kind === 'cup';
  const label = clean(title);
  const mark = cup
    ? '<path d="M38 28h24v10c0 13-5 21-12 24-7-3-12-11-12-24Z" fill="url(#comp-metal-'+safeId+')"/><path d="M38 33H27c0 12 5 18 15 18M62 33h11c0 12-5 18-15 18M50 62v10m-12 5h24" fill="none" stroke="var(--comp-accent)" stroke-width="4" stroke-linecap="round"/><path d="M42 78h16" stroke="var(--comp-accent)" stroke-width="5" stroke-linecap="round"/>'
    : '<path d="M50 24 68 35 64 58 50 69 36 58 32 35Z" fill="url(#comp-metal-'+safeId+')"/><path d="M50 31 55 42 67 43 58 51 60 63 50 57 40 63 42 51 33 43 45 42Z" fill="var(--comp-dark)"/>';
  const divisionCode = cup ? 'COC' : division;
  return `<span class="competition-mark${cup ? ' competition-mark-cup' : ''}" role="img" aria-label="${label}" style="--comp-primary:${primary};--comp-dark:${dark};--comp-accent:${accent};--comp-size:${size}px"><svg viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="comp-metal-${safeId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff4d2"/><stop offset=".5" stop-color="var(--comp-accent)"/><stop offset="1" stop-color="#8a642b"/></linearGradient></defs><circle cx="50" cy="50" r="46" fill="#101923" stroke="url(#comp-metal-${safeId})" stroke-width="3"/><circle cx="50" cy="50" r="39" fill="var(--comp-dark)" stroke="rgba(255,255,255,.3)" stroke-width="1.5"/><path d="M50 12 54 20 63 17 64 27 74 30 69 39 78 46 69 53 73 63 63 66 61 76 51 72 43 79 38 70 28 72 29 61 20 56 27 47 20 39 30 34 29 24 40 25 45 16Z" fill="rgba(255,255,255,.06)"/>${mark}<path d="M25 82H75" stroke="var(--comp-accent)" stroke-width="2"/><text x="50" y="91" text-anchor="middle" font-size="10" font-weight="900" letter-spacing="1.3" fill="#fff">${divisionCode}</text></svg></span>`;
}


const PARTNER_PALETTES = Object.freeze([
  ['#d7a94d','#503719','#fff0bd'],
  ['#64a8c8','#173d58','#dff5ff'],
  ['#a77bc8','#3e2454','#f2dcff'],
  ['#6fa985','#214a36','#d9f3e2'],
  ['#d47d69','#5d2925','#ffe1d7'],
  ['#8e9fc5','#303c62','#e5ebff']
]);
const BANK_PALETTES = Object.freeze([
  ['#c8a65a','#4a371b','#fff0c0'],
  ['#7898b8','#243b55','#e1efff'],
  ['#7aa68b','#244b37','#e3f4e8'],
  ['#9b8bb8','#403454','#eee5ff']
]);
const PARTNER_MOTIFS = [
  '<path d="M50 26 58 42 76 45 63 58 66 77 50 68 34 77 37 58 24 45 42 42Z"/>',
  '<path d="M29 37h42v30H29z"/><path d="M37 29h26v8H37zM37 67v8m26-8v8" fill="none" stroke="var(--brand-dark)" stroke-width="4"/>',
  '<path d="M50 24 73 37v26L50 76 27 63V37Z"/><path d="m38 51 8 8 17-19" fill="none" stroke="var(--brand-dark)" stroke-width="5" stroke-linecap="round"/>',
  '<path d="M50 24c-16 0-25 13-25 27 0 16 11 26 25 26s25-10 25-26C75 37 66 24 50 24Z"/><path d="M38 51h24M50 39v24" fill="none" stroke="var(--brand-dark)" stroke-width="4"/>',
  '<path d="M26 43h48v29H26z"/><path d="m26 43 24-17 24 17" fill="none" stroke="var(--brand-dark)" stroke-width="5"/>',
  '<path d="M50 25 69 36 69 61 50 74 31 61 31 36Z"/><path d="M39 51h22" stroke="var(--brand-dark)" stroke-width="5"/>'
];
const initialsForBrand = value => {
  const parts = String(value || 'PARTNER').trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts.slice(0, 2) : [String(value || 'P').slice(0, 2)])
    .map(part => Array.from(part)[0] || '').join('').toUpperCase().slice(0, 3) || 'P';
};
function renderBrandMark({id='brand',brandKey=id,name='Partenaire',kind='sponsor',size=48,industry='general'}={}) {
  const bank = kind === 'bank';
  const identityKey = String(brandKey || id);
  const palette = (bank ? BANK_PALETTES : PARTNER_PALETTES)[hashId(identityKey + ':' + industry) % (bank ? BANK_PALETTES.length : PARTNER_PALETTES.length)];
  const [primary,dark,accent] = palette;
  const safeId = safeSvgId(kind + '-' + id + '-' + industry);
  const initials = initialsForBrand(name);
  const motif = PARTNER_MOTIFS[hashId(identityKey + ':' + kind) % PARTNER_MOTIFS.length];
  const shape = bank
    ? '<path d="M50 16 82 31v5H18v-5Z" fill="url(#brand-metal-'+safeId+')"/><path d="M23 40h54v6H23zM27 48h8v27h-8zM46 48h8v27h-8zM65 48h8v27h-8zM18 77h64v7H18z" fill="var(--brand-accent)"/>'
    : '<circle cx="50" cy="45" r="29" fill="rgba(255,255,255,.09)" stroke="var(--brand-accent)" stroke-width="2"/><g fill="var(--brand-accent)">'+motif+'</g>';
  return '<span class="brand-mark '+(bank?'brand-mark-bank':'brand-mark-sponsor')+'" role="img" aria-label="'+(bank?'Banque ':'Sponsor ')+clean(name)+'" style="--brand-primary:'+primary+';--brand-dark:'+dark+';--brand-accent:'+accent+';--brand-size:'+size+'px"><svg viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="brand-metal-'+safeId+'" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff3ce"/><stop offset=".55" stop-color="var(--brand-accent)"/><stop offset="1" stop-color="#8a642b"/></linearGradient></defs><circle cx="50" cy="50" r="47" fill="#101923" stroke="url(#brand-metal-'+safeId+')" stroke-width="3"/><circle cx="50" cy="50" r="40" fill="var(--brand-dark)" stroke="rgba(255,255,255,.22)" stroke-width="1.5"/>'+shape+'<path d="M20 87H80" stroke="var(--brand-accent)" stroke-width="2"/><text x="50" y="94" text-anchor="middle" font-size="'+(initials.length>2?9:11)+'" font-weight="900" letter-spacing="1" fill="#fff" font-family="Arial,sans-serif">'+initials+'</text></svg></span>';
}
export function renderSponsorMark(options={}) {
  return renderBrandMark({...options,kind:'sponsor'});
}
export function renderBankMark(options={}) {
  return renderBrandMark({...options,kind:'bank'});
}
