export function isDoubleTap(previous, current, maxDelay = 320, maxDistance = 72) {
  if (!previous || !current) return false;
  const elapsed = current.time - previous.time;
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > maxDelay) return false;
  const distance = Math.hypot(current.x - previous.x, current.y - previous.y);
  return Number.isFinite(distance) && distance <= maxDistance;
}
