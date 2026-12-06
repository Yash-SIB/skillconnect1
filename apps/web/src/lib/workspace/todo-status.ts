import { formatProfileTime } from "./profile-time.ts";

const dayMilliseconds = 24 * 60 * 60 * 1000;

export function todoDueStatus(dueAt: string | undefined, completed: boolean, now: number, timezone: string) {
  const due = dueAt ? Date.parse(dueAt) : NaN;
  if (!Number.isFinite(due)) return;
  const remaining = due - now;
  const urgency = completed || now <= 0 ? undefined
    : remaining < 0 ? "Overdue"
    : remaining <= dayMilliseconds ? "Due soon"
    : undefined;
  return { date: formatProfileTime(due, timezone), urgency };
}

