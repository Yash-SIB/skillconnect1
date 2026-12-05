import assert from "node:assert/strict";
import { test } from "node:test";
import { editorDocument, messageCanSend, messagePlainText, readRichMessage, richMessagePrefix, safeMessageLink, serializeRichMessage } from "../src/lib/rich-message.ts";
import { clipFileError, recordingFormat, stopMediaTracks } from "../src/lib/composer-media.ts";

test("formats, mentions and snippets survive serialization with a readable plain summary", () => {
  const paragraph = { type: "paragraph", content: [
    { type: "text", text: "Hello ", marks: ["bold","italic","underline","strike"].map(type => ({ type })) },
    { type: "mention", attrs: { id: "f0000000-0000-4000-8000-000000000002", label: "Employee A" } },
    { type: "hardBreak" },
    { type: "text", text: "Example", marks: [{ type: "link", attrs: { href: "https://example.test", target: "_self" } }] },
  ] };
  const content = { type: "doc", content: [
    paragraph,
    { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "quote" }] }] },
    { type: "orderedList", attrs: { start: 2, type: null }, content: [{ type: "listItem", content: [paragraph] }] },
    { type: "horizontalRule" },
    { type: "snippet", attrs: { title: "example.go", language: "go", code: "<example>" } },
  ] };
  const wire = serializeRichMessage(content);
  assert.ok(wire.startsWith(richMessagePrefix));
  const parsed = readRichMessage(wire);
  assert.ok(parsed);
  assert.deepEqual(parsed.content[0].content[0].marks.map(mark => mark.type), ["bold","italic","underline","strike"]);
  assert.deepEqual(parsed.content[0].content[3].marks[0].attrs, { href: "https://example.test" });
  assert.match(messagePlainText(wire), /Hello @Employee A\nExample\nquote\n2\. Hello/);
  assert.match(messagePlainText(wire), /example\.go\n<example>/);
  assert.equal(serializeRichMessage(editorDocument(wire)), wire);
});

test("legacy text renders, empty drafts are disabled, and unsafe link protocols are rejected", () => {
  assert.equal(serializeRichMessage(editorDocument("Hello 🌟\nNext line")), "Hello 🌟\nNext line");
  assert.equal(messagePlainText("**Hello**\n- One"), "Hello\n• One");
  assert.equal(messageCanSend(" \n "), false);
  assert.equal(messageCanSend("🌟".repeat(4001)), false);
  for (const url of ["javascript:example", "data:text/html,no", "//example.test", "https://name@example.test"]) {
    assert.equal(safeMessageLink(url), undefined);
  }
  assert.equal(safeMessageLink("https://example.test/docs"), "https://example.test/docs");
  assert.equal(readRichMessage(richMessagePrefix + '{"type":"doc","content":[{"type":"image"}]}'), undefined);
});

test("local files are bounded and media chooses an available format and releases all tracks", () => {
  assert.equal(clipFileError({ size: 50, type: "text/plain" }), undefined);
  assert.match(clipFileError({ size: 50, type: "text/html" }), /supported/);
  assert.match(clipFileError({ size: 0, type: "image/png" }), /nonempty/);
  assert.equal(recordingFormat("audio", candidate => candidate === "audio/mp4"), "audio/mp4");
  assert.equal(recordingFormat("video", () => false), undefined);
  let stopped = 0;
  stopMediaTracks({ getTracks: () => [{ stop: () => stopped++ }, { stop: () => stopped++ }] });
  assert.equal(stopped, 2);
});
