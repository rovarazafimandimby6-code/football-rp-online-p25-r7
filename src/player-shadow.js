const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/**
 * Grounded, low-cost blob shadow tuning.
 * The shadow stays on the pitch while the animated body rises or dives.
 */
export function resolveGroundShadow(bodyHeight = 0.92, state = 'idle') {
  const height = Number.isFinite(bodyHeight) ? bodyHeight : 0.92;
  const lift = clamp((height - 0.92) / 0.38, 0, 1);
  const lowPose = (state === 'tackle' || state === 'dive') && height < 0.72;

  return {
    scaleX: lowPose ? 1.2 : 1 + lift * 0.34,
    scaleZ: lowPose ? 0.84 : 1 + lift * 0.2,
    offsetX: -0.055,
    offsetZ: -0.075 - lift * 0.09,
    ambientOpacity: lowPose ? 0.12 : 0.105 - lift * 0.045,
    contactOpacity: lowPose ? 0.25 : 0.24 - lift * 0.12
  };
}
