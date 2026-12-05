import assert from "node:assert/strict";
import test from "node:test";
import { createProfileClient } from "../src/lib/api/profile.ts";
import { clampProfileWidth, profileWidthBounds, readProfileWidth } from "../src/lib/workspace/profile-width.ts";
import { activePause, tomorrowMorning, utcForLocalTime } from "../src/lib/workspace/profile-time.ts";

test("notification pause uses the employee timezone and UTC instants across clock changes", () => {
  assert.equal(tomorrowMorning(Date.parse("2026-12-06T21:30:00Z"), "Asia/Kolkata"), "2026-12-08T03:30:00.000Z");
  assert.equal(utcForLocalTime("2026-03-08T02:15", "America/New_York"), undefined);
  assert.equal(utcForLocalTime("2026-11-01T01:40", "America/New_York"), "2026-11-01T05:40:00.000Z");
  const future = "2026-11-01T05:40:00.000Z";
  assert.equal(activePause(future, Date.parse(future)-1), future);
  assert.equal(activePause(future, Date.parse(future)), undefined);
});

test("profile widths honor the persisted range and available conversation space", () => {
  assert.deepEqual(profileWidthBounds(1400), { min: 320, max: 700 });
  assert.deepEqual(profileWidthBounds(724), { min: 320, max: 398 });
  assert.deepEqual(profileWidthBounds(500), { min: 275, max: 275 });
  assert.equal(clampProfileWidth(readProfileWidth("680"), 900), 495);
  assert.equal(clampProfileWidth(150, 1400), 320);
  assert.equal(readProfileWidth("NaN"), 400);
  assert.equal(readProfileWidth("100000"), 400);
  assert.equal(readProfileWidth(null), 400);
});

test("profile requests use same-origin sessions and scope only public reads to a conversation", async () => {
  const requests = [];
  const response = { id:"employee", display_name:"Alex", availability:"away", status:"Working" };
  const api = createProfileClient("workspace", async (url, init) => {
    requests.push({ url, init });
    return Response.json(url.includes("/notifications/") ? { paused_until: null } : response);
  });
  assert.deepEqual(await api.member("employee", "room", new AbortController().signal), response);
  assert.deepEqual(await api.resume(), { paused_until: null });
  assert.equal(requests[0].url, "/api/v1/members/employee/profile?workspace_id=workspace&conversation_id=room");
  assert.equal(requests[0].init.credentials, "same-origin");
  assert.equal(requests[0].init.redirect, "error");
  assert.equal(requests[1].init.method, "DELETE");
  assert.equal(requests[1].init.body, undefined);
});
