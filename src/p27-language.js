export const P27_LANGUAGES = Object.freeze(['mg', 'fr', 'en']);
export const P27_COMMENTARY_LANGUAGES = Object.freeze(['fr', 'en', 'off']);

const DICTIONARY = Object.freeze({
  fr: {
    settings: 'Paramètres', settingsSubtitle: 'Langue et audio',
    gameLanguage: 'Langue du jeu', commentaryLanguage: 'Langue du commentateur',
    commentaryOff: 'Désactivé', audioEffects: 'Effets sonores',
    stadiumAmbience: 'Ambiance du stade', commentatorVolume: 'Volume du commentateur',
    masterAudio: 'Son général', save: 'Enregistrer', back: 'Retour à l’accueil',
    languageMg: 'Malagasy', languageFr: 'Français', languageEn: 'English',
    audioHint: 'Les commentaires vocaux sont disponibles en français et en anglais lorsque les voix correspondantes sont installées.'
  },
  mg: {
    settings: 'Fikirana', settingsSubtitle: 'Fiteny sy feo',
    gameLanguage: 'Fitenin’ny lalao', commentaryLanguage: 'Fitenin’ny mpaneho hevitra',
    commentaryOff: 'Vonoy', audioEffects: 'Feon’ny lalao',
    stadiumAmbience: 'Rivotry ny kianja', commentatorVolume: 'Hamafin’ny feon’ny mpaneho hevitra',
    masterAudio: 'Feo ankapobeny', save: 'Tehirizo', back: 'Hiverina any an-trano',
    languageMg: 'Malagasy', languageFr: 'Français', languageEn: 'English',
    audioHint: 'Amin’ny teny frantsay sy anglisy ihany ny feon’ny mpaneho hevitra amin’ny kinova voalohany.'
  },
  en: {
    settings: 'Settings', settingsSubtitle: 'Language and audio',
    gameLanguage: 'Game language', commentaryLanguage: 'Commentary language',
    commentaryOff: 'Off', audioEffects: 'Sound effects',
    stadiumAmbience: 'Stadium ambience', commentatorVolume: 'Commentator volume',
    masterAudio: 'Master audio', save: 'Save', back: 'Back to home',
    languageMg: 'Malagasy', languageFr: 'Français', languageEn: 'English',
    audioHint: 'Commentary is available in French and English when the corresponding voice assets are installed.'
  }
});

export function normalizeGameLanguage(value, fallback = 'fr') {
  return P27_LANGUAGES.includes(value) ? value : fallback;
}

export function normalizeCommentaryLanguage(value) {
  return P27_COMMENTARY_LANGUAGES.includes(value) ? value : 'fr';
}

export function p27Text(key, language = 'fr') {
  const locale = normalizeGameLanguage(language);
  return DICTIONARY[locale][key] ?? DICTIONARY.fr[key] ?? key;
}

export function applyP27Language(root, language = 'fr') {
  if (!root) return;
  const locale = normalizeGameLanguage(language);
  root.lang = locale;
  root.querySelectorAll('[data-p27-i18n]').forEach(element => {
    const key = element.getAttribute('data-p27-i18n');
    if (key) element.textContent = p27Text(key, locale);
  });
}
