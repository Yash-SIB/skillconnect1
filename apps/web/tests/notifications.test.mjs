import assert from "node:assert/strict";
import { test } from "node:test";
import { createNotificationClient } from "../src/lib/api/notifications.ts";

const id = "f0000000-0000-4000-8000-000000000004";
const item = { id, conversation_id: id, message_id: id, kind: "mention", created_at: "2026-12-06T12:00:00Z", read_at: null };

test("loads typed inbox and requests read operations on the same origin", async () => {
  const calls = [];
  const client = createNotificationClient(id, async (url, options) => {
    calls.push({ url, options });
    return options.method === "GET" ? Response.json({ items: [item], unread: 1 }) : new Response(null, { status: 204 });
  });
  assert.deepEqual(await client.list(new AbortController().signal), { items: [item], unread: 1 });
  await client.markRead(item);
  await client.markRead();
  assert.deepEqual(calls.map(({ url, options }) => [url, options.method, options.credentials]), [
    ["/api/v1/me/notification-inbox?workspace_id=" + id, "GET", "same-origin"],
    ["/api/v1/me/notification-inbox/mention/" + id + "/read?workspace_id=" + id, "PUT", "same-origin"],
    ["/api/v1/me/notification-inbox/read?workspace_id=" + id, "PUT", "same-origin"],
  ]);
});

test("rejects notification data with a foreign message reference shape or invalid count", async () => {
  for (const payload of [
    { items: [{ ...item, message_id: "https://example.test" }], unread: 1 },
    { items: [item], unread: -1 },
  ]) {
    const client = createNotificationClient(id, async () => Response.json(payload));
    await assert.rejects(client.list(new AbortController().signal), error => error.kind === "invalid_response");
  }
});
