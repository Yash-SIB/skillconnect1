import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSocketEvent } from "../src/lib/api/events.ts";
import { mergeMessages } from "../src/lib/workspace/history.ts";
import { prepareMessage } from "../src/lib/workspace/sending.ts";
import { createMessagingClient } from "../src/lib/api/client.ts";
import { createMessageActions } from "../src/lib/api/message-actions.ts";

const conversation = "ab000000-0000-4000-8000-000000000001";
const id = "ab000000-0000-4000-8000-000000000002";
const message = {
  id, conversation_id: conversation, sender_id: id, client_id: id, body: "first",
  created_at: "2026-07-10T00:00:00Z", action_version: 1,
};
test("newer edits and tombstones win over stale history regardless of arrival order", () => {
  const edited = { ...message, action_version: 2, body: "edited" };
  const deleted = { ...message, action_version: 3, body: "", deleted_at: message.created_at };
  assert.deepEqual(mergeMessages([deleted], [edited]), [deleted]);
  assert.deepEqual(mergeMessages([message], [deleted, edited]), [deleted]);
});
test("reply idempotency keys bind both the text and the parent", () => {
  const previous = prepareMessage("reply", undefined, () => id, id);
  assert.equal(prepareMessage("reply", previous, () => "different", id), previous);
  assert.equal(prepareMessage("reply", previous, () => "different").client_id, "different");
});
test("socket invalidation validates the scope, id and revision and discards viewer fields", () => {
  const frame = { version: 1, type: "message.reactions_changed", conversation_id: conversation, message_id: id, action_version: 2 };
  assert.deepEqual(parseSocketEvent(JSON.stringify({ ...frame, mine: true })), frame);
  assert.equal(parseSocketEvent(JSON.stringify({ ...frame, action_version: 0 })), undefined);
  assert.equal(parseSocketEvent(JSON.stringify({ ...frame, message_id: "wrong" })), undefined);
});
test("message actions are same-origin and bind the mutation to the authorized message", async () => {
  const calls = [];
  const api = createMessageActions(conversation, createMessagingClient(async (url, config) => {
    calls.push({ url, config });
    return new Response(JSON.stringify(message), { status: 200 });
  }));
  assert.deepEqual(await api.react(conversation, id, "👍", true), message);
  assert.equal(calls[0].config.credentials, "same-origin");
  assert.equal(calls[0].config.method, "PUT");
  assert.match(calls[0].url, /\/reactions\/%F0%9F%91%8D$/);
  await assert.rejects(api.get(conversation, conversation), { kind: "invalid_response" });
});
