import assert from "node:assert/strict";
import test from "node:test";
import { assignmentScopes, normalizeRank, parseRank, roleDraft, roleDraftIsDirty, workspaceChildKey } from "../src/lib/workspace/administration-form.ts";

test("rank stays editable and normalizes only supported integers", () => {
  assert.equal(normalizeRank("020"), "20");
  assert.equal(normalizeRank(""), "");
  assert.equal(normalizeRank("1.5"), "1.5");
  assert.equal(normalizeRank("82"), "82");
  for (const input of ["", "0", "100", "-1", "1.5", "1e2", " 20", "abc"]) assert.equal(parseRank(input), undefined);
  assert.equal(parseRank("01"), 1);
  assert.equal(parseRank("99"), 99);
});

test("new role defaults are clean and independent while edit drafts keep saved values", () => {
  const created = roleDraft();
  created.name = "Moderator";
  created.description = "Can manage the meeting";
  created.permissions.push("meeting.manage");
  created.rank = "20";
  assert.deepEqual(roleDraft(), { revision: "", name: "", description: "", color: "#29BCE5", rank: "30", permissions: [] });
  const saved = { ...created, rank: 20, revision: "fixture" };
  const edit = roleDraft(saved);
  assert.equal(edit.name, "Moderator");
  assert.equal(edit.description, created.description);
  assert.equal(edit.rank, "20");
  assert.equal(edit.revision, "fixture");
  assert.deepEqual(edit.permissions, ["meeting.manage"]);
  assert.notEqual(edit.permissions, saved.permissions);
});

test("dirty roles compare saved values and ignore grant order and color casing", () => {
  const saved = { ...roleDraft(), name: "Saved", color: "#29bce5", permissions: ["one", "two"] };
  assert.equal(roleDraftIsDirty({ ...saved, color: "#29BCE5", permissions: ["two", "one"] }, saved), false);
  for (const changed of [{ name: "Dirty" }, { rank: "" }, { description: "Dirty" }, { color: "#FFFFFF" }, { permissions: ["one"] }]) {
    assert.equal(roleDraftIsDirty({ ...saved, ...changed }, saved), true);
  }
});

test("protected and scoped system roles offer only their supported assignment scopes", () => {
  assert.deepEqual(assignmentScopes({ system: true, rank: 100 }), []);
  assert.deepEqual(assignmentScopes({ system: true, rank: 10 }), []);
  assert.deepEqual(assignmentScopes({ system: true, rank: 90 }), ["workspace"]);
  assert.deepEqual(assignmentScopes({ system: true, rank: 70 }), ["department"]);
  assert.deepEqual(assignmentScopes({ system: true, rank: 60 }), ["department", "channel"]);
  assert.deepEqual(assignmentScopes({ system: true, rank: 20 }), ["workspace", "department", "channel"]);
  assert.deepEqual(assignmentScopes({ system: false, rank: 70 }), ["workspace", "department", "channel"]);
});

test("admin and conversation siblings never share a key and conversation keys remain stable", () => {
  const admin = workspaceChildKey("administration");
  assert.notEqual(workspaceChildKey("conversation", "channel-a"), admin);
  assert.notEqual(workspaceChildKey("conversation", "administration"), admin);
  assert.notEqual(workspaceChildKey("conversation", "channel-b"), workspaceChildKey("conversation", "channel-a"));
  assert.equal(workspaceChildKey("administration"), admin);
});
