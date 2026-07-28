export function countdownSeconds(deadlineMs: number, nowMs: number): number {
  if (!Number.isFinite(deadlineMs) || !Number.isFinite(nowMs)) return 0;
  return Math.max(0, Math.ceil((deadlineMs - nowMs) / 1_000));
}

export function remainingSecondsTenths(
  deadlineMs: number,
  nowMs: number,
): number {
  if (!Number.isFinite(deadlineMs) || !Number.isFinite(nowMs)) return 0;
  return Math.max(0, Math.ceil((deadlineMs - nowMs) / 100) / 10);
}

export function segmentIntersectsCircle(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  radius: number,
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return Math.hypot(cx - x1, cy - y1) <= radius;
  }
  const t = Math.max(
    0,
    Math.min(1, ((cx - x1) * dx + (cy - y1) * dy) / lengthSquared),
  );
  const nearestX = x1 + t * dx;
  const nearestY = y1 + t * dy;
  return Math.hypot(cx - nearestX, cy - nearestY) <= radius;
}
