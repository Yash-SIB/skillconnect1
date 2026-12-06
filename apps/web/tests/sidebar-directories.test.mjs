import assert from "node:assert/strict";
import test from "node:test";
import { createMessagingClient } from "../src/lib/api/client.ts";
import { createApiWorkspace } from "../src/lib/workspace/api-adapter.ts";

const workspace = "f0000000-0000-4000-8000-000000000001";
const entry = "f0000000-0000-4000-8000-000000000005";
const query = "?workspace_id=" + workspace;

test("sidebar mutations remain same-origin and scoped to the selected workspace", async () => {
  const requests = [];
  const adapter = createApiWorkspace(workspace, createMessagingClient(async (url, init) => {
    requests.push([url, init.method, init.credentials]);
    return init.method === "GET" ? Response.json([entry]) : new Response(null, { status: 204 });
  }));
  assert.deepEqual(await adapter.starred(), [entry]);
  await adapter.setStar(entry, true);
  await adapter.setStar(entry, false);
  await adapter.actions.moveSaved(entry);
  await adapter.actions.clearSaved();
  assert.deepEqual(requests, [
    ["/api/v1/me/starred" + query, "GET", "same-origin"],
    ["/api/v1/me/starred/" + entry + query, "PUT", "same-origin"],
    ["/api/v1/me/starred/" + entry + query, "DELETE", "same-origin"],
    ["/api/v1/message-personal/" + entry + "/move-to-todo" + query, "POST", "same-origin"],
    ["/api/v1/message-personal/saved" + query, "DELETE", "same-origin"],
  ]);
});

test("personal lists reject previews attached to inaccessible source messages", async () => {
  const item = { id: entry, kind: "saved", available: false, message_id: "", conversation_id: "", title: "",
    completed: false, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", preview: "private" };
  const adapter = createApiWorkspace(workspace, createMessagingClient(async () => Response.json([item])));
  await assert.rejects(() => adapter.actions.personal(), { kind: "invalid_response" });
});

