function localParts(time: number, timezone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const parts = Object.fromEntries(formatter.formatToParts(time).map(({ type, value }) => [type, value]));
  return parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute;
}

// Use offsets on both sides of a possible clock change. For a repeated time choose
// the earlier instant. A nonexistent local time in a clock gap is rejected.
export function utcForLocalTime(local: string, timezone: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)) return;
  const guess = Date.parse(local + "Z");
  if (!Number.isFinite(guess)) return;
  try {
    const day = 86_400_000;
    const matches = [guess - day, guess, guess + day].map(sample => {
      const offset = Date.parse(localParts(sample, timezone) + "Z") - sample;
      return guess - offset;
    }).filter(candidate => localParts(candidate, timezone) === local);
    if (matches.length) return new Date(Math.min(...matches)).toISOString();
  } catch { /* Invalid timezone or date. */ }
}

export function tomorrowMorning(now: number, timezone: string) {
  const today = localParts(now, timezone).slice(0, 10);
  const tomorrow = new Date(Date.parse(today + "T00:00Z") + 86_400_000).toISOString().slice(0, 10);
  return utcForLocalTime(tomorrow + "T09:00", timezone);
}

export function activePause(until: string | null | undefined, now: number) {
  return until && Date.parse(until) > now ? until : undefined;
}

export function formatProfileTime(time: number | string, timezone: string, mode: "date" | "clock" | "full" = "full") {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    dateStyle: mode === "clock" ? undefined : "medium",
    timeStyle: mode === "date" ? undefined : "short",
  }).format(typeof time === "string" ? Date.parse(time) : time);
}
