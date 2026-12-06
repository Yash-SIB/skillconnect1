import assert from "node:assert/strict";
import test from "node:test";
import { todoDueStatus } from "../src/lib/workspace/todo-status.ts";

const due = "2026-12-06T20:15:00Z";
const deadline = Date.parse(due);

test("to-do urgency uses the actual cutoff and never labels a completed task overdue", () => {
  const urgency = (now, completed = false) => todoDueStatus(due, completed, now, "Asia/Kolkata")?.urgency;
  assert.equal(urgency(deadline - 86_400_001), undefined);
  assert.equal(urgency(deadline - 86_400_000), "Due soon");
  assert.equal(urgency(deadline + 1), "Overdue");
  assert.equal(urgency(deadline + 1, true), undefined);
  assert.equal(urgency(0), undefined);
  assert.equal(todoDueStatus(undefined, false, deadline, "UTC"), undefined);
  assert.equal(todoDueStatus("invalid", false, deadline, "UTC"), undefined);
});

test("to-do dates reflect the employee timezone while urgency follows the due instant", () => {
  const local = todoDueStatus(due, false, deadline, "Asia/Kolkata");
  const utc = todoDueStatus(due, false, deadline, "UTC");
  assert.notEqual(local.date, utc.date);
  assert.equal(local.urgency, utc.urgency);
  assert.equal(local.date, new Intl.DateTimeFormat(undefined, {
    timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short",
  }).format(deadline));
});

