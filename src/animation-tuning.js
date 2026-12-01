const clamp = (v, a, b) => Math.max(a, Math.min(b, Number.isFinite(v) ? v : a));

/**
 * Locomotion cues for the articulated Three.js rig.
 * Inputs are world-independent speeds: lateral/forward are relative to the player's facing.
 * This only shapes animation; it never changes authoritative match movement.
 */
export function gaitProfile(speed, stamina = 1, lateralSpeed = 0, acceleration = 0, turnRate = 0, forwardSpeed = speed) {
  const safeSpeed = clamp(speed, 0, 12);
  const fatigue = 1 - clamp(stamina, 0, 1);
  const lateralLoad = clamp(lateralSpeed / Math.max(1.2, safeSpeed), -1, 1);
  const turnLoad = clamp(turnRate / 8, -1, 1);
  const braking = clamp(-acceleration / 12, 0, 1);
  const backpedaling = safeSpeed > 0.8 && forwardSpeed < -0.65;
  const sideStepping = safeSpeed > 1 && Math.abs(lateralSpeed) > Math.abs(forwardSpeed) * 0.82;
  const running = safeSpeed > 5.8 && !sideStepping && !backpedaling;
  const strideScale = backpedaling ? 0.78 : sideStepping ? 0.72 : 1;
  return {
    running,
    backpedaling,
    sideStepping,
    strideRate: clamp(safeSpeed * (running ? 1.75 : 2.05) * strideScale, 0, 18),
    strideAmplitude: (running ? 0.78 : 0.42) * strideScale * (1 - fatigue * 0.18),
    bodyLean: (running ? 0.18 : 0.07) * (backpedaling ? -0.72 : 1) + fatigue * 0.025,
    lateralLean: clamp(lateralLoad * 0.16, -0.22, 0.22),
    armDrive: (running ? 0.75 : 0.55) * (sideStepping ? 0.72 : 1),
    accelerationLean: clamp(acceleration * 0.006, -0.12, 0.12),
    turnLean: clamp(turnLoad * 0.14, -0.14, 0.14),
    // Extra knee flexion during swing helps sell foot clearance without a new rig bone.
    footLift: clamp(safeSpeed * 0.035, 0, 0.28) * (1 - fatigue * 0.12),
    // Torso and head counter-rotate subtly to keep the player's gaze stable while turning.
    counterRotation: clamp(-turnLoad * 0.12 - lateralLoad * 0.045, -0.16, 0.16),
    headStability: clamp(0.006 + safeSpeed * 0.0007, 0.006, 0.013),
    braking
  };
}

/** Selects the animation leg from the player's dominant foot. */
export function kickingSide(preferredFoot) {
  return preferredFoot === 'left' ? 'left' : 'right';
}
