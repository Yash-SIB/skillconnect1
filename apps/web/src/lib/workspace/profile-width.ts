export const defaultProfileWidth = 400;
export const profileWidthKey = "skillconnect.employee-profile.width";

export function profileWidthBounds(available: number) {
  const max = Math.max(0, Math.min(700, Math.floor(available * 0.55)));
  return { min: Math.min(320, max), max };
}

export function clampProfileWidth(width: number, available: number) {
  const { min, max } = profileWidthBounds(available);
  return Math.min(max, Math.max(min, Math.round(Number.isFinite(width) ? width : defaultProfileWidth)));
}

export function readProfileWidth(value: string | null) {
  const width = value === null ? NaN : Number(value);
  return Number.isFinite(width) && width >= 320 && width <= 700 ? width : defaultProfileWidth;
}
