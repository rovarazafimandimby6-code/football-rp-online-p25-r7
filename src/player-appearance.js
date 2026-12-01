const SKIN_TONES = ['light','olive','tan','medium','brown','dark','deep'];
const BODY_BUILDS = ['lean','athletic','strong'];
const HAIR_STYLES = ['short','curly','shaved','fade','afro','long','buns'];
const HAIR_COLORS = ['dark','black','brown','auburn','blond','gray'];
const FACE_SHAPES = ['oval','round','angular','long','square'];
const EYE_SHAPES = ['almond','round','deep-set','hooded'];
const BEARD_STYLES = ['none','beard'];

export function resolveStablePlayerId({ playerId, team = 'unknown', role = 'player', number = 0, slotIndex = 0 } = {}) {
  if (typeof playerId === 'string' && playerId.trim()) return playerId.trim();
  const safeNumber = Number.isInteger(number) ? number : 0;
  const safeSlot = Number.isInteger(slotIndex) ? slotIndex : 0;
  return `legacy-${String(team || 'unknown')}-${String(role || 'player')}-${safeNumber}-${safeSlot}`;
}

function hash(value) {
  let result = 2166136261;
  for (const character of String(value || 'anonymous-player')) {
    result ^= character.codePointAt(0);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

function pick(values, seed, offset = 0) {
  return values[(Math.imul(seed ^ offset, 2654435761) >>> 0) % values.length];
}

/**
 * Stable cosmetic identity shared by every match Player instance.
 * Existing explicit appearance values always win; missing fields are filled
 * deterministically from the persistent player ID (never Math.random()).
 */
export function resolvePlayerAppearance({ playerId, number = 1, team = 'blue', appearance = null } = {}) {
  const source = appearance && typeof appearance === 'object' ? appearance : {};
  const seed = hash(playerId || `${team}-shirt-${number}`);
  const valid = (value, values, offset, fallback = null) => values.includes(value) ? value : (fallback || pick(values, seed, offset));
  const kitColors = source.kitColors && ['primary','secondary','accent'].every(key => /^#[0-9a-f]{6}$/i.test(source.kitColors[key] || ''))
    ? { primary: source.kitColors.primary, secondary: source.kitColors.secondary, accent: source.kitColors.accent }
    : null;
  return {
    ...source,
    skinTone: valid(source.skinTone, SKIN_TONES, 11),
    bodyBuild: valid(source.bodyBuild, BODY_BUILDS, 23),
    hairStyle: valid(source.hairStyle, HAIR_STYLES, 37),
    hairColor: valid(source.hairColor, HAIR_COLORS, 41),
    faceShape: valid(source.faceShape, FACE_SHAPES, 53),
    eyeShape: valid(source.eyeShape, EYE_SHAPES, 67),
    beardStyle: valid(source.beardStyle, BEARD_STYLES, 79),
    kitColors
  };
}

export const PLAYER_APPEARANCE_OPTIONS = Object.freeze({
  skinTones: [...SKIN_TONES],
  bodyBuilds: [...BODY_BUILDS],
  hairStyles: [...HAIR_STYLES],
  hairColors: [...HAIR_COLORS],
  faceShapes: [...FACE_SHAPES],
  eyeShapes: [...EYE_SHAPES],
  beardStyles: [...BEARD_STYLES]
});
