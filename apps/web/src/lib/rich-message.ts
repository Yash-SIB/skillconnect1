import { parseInline, parseMessageBlocks } from "./message-format.ts";

export const richMessagePrefix = "~skillconnect.rich.v1~\n";
export const messageLimit = 4000;

type Mark = { type: string; attrs?: { href?: string } };
export type RichNode = {
  type: string;
  text?: string;
  attrs?: { href?: string; id?: string; label?: string; title?: string; language?: string; code?: string; start?: number };
  marks?: Mark[];
  content?: RichNode[];
};

const marks = new Set(["bold", "italic", "underline", "strike", "code", "link"]);
const blocks = ["paragraph", "blockquote", "bulletList", "orderedList", "horizontalRule", "codeBlock", "snippet"];
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
export const snippets = ["text", "javascript", "typescript", "go", "sql", "json", "shell"] as const;

export function safeMessageLink(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 500 || !/^https?:\/\//i.test(value) || /[\s\\\p{Cc}]/u.test(value)) return;
  try {
    const link = new URL(value);
    if (link.hostname && !link.username && !link.password) return value;
  } catch { /* Invalid URL */ }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validNode(node: unknown, choices: string[], depth = 0): node is RichNode {
  if (depth > 12 || !record(node) || typeof node.type !== "string" || !choices.includes(node.type)) return false;
  const attrs = record(node.attrs) ? node.attrs : {};
  switch (node.type) {
    case "text":
      return typeof node.text === "string" && node.text.length > 0 &&
        (node.marks === undefined || Array.isArray(node.marks) && node.marks.every(mark =>
          record(mark) && typeof mark.type === "string" && marks.has(mark.type) &&
          (mark.type !== "link" || record(mark.attrs) && Boolean(safeMessageLink(mark.attrs.href)))));
    case "mention": return typeof attrs.id === "string" && uuid.test(attrs.id) && typeof attrs.label === "string" && Boolean(attrs.label.trim());
    case "snippet": return typeof attrs.title === "string" && typeof attrs.code === "string" && Boolean(attrs.code.trim()) &&
      snippets.some(language => language === attrs.language);
    case "horizontalRule": case "hardBreak": return true;
    case "orderedList":
      if (typeof attrs.start !== "number" || !Number.isInteger(attrs.start) || attrs.start < 1 || attrs.start > 9999) return false;
      break;
  }
  const children = node.content;
  const allowed = node.type === "paragraph" ? ["text", "hardBreak", "mention"]
    : node.type === "codeBlock" ? ["text"]
    : node.type === "orderedList" || node.type === "bulletList" ? ["listItem"] : blocks;
  if (children === undefined) return node.type === "paragraph" || node.type === "codeBlock";
  return Array.isArray(children) && children.every(child => validNode(child, allowed, depth + 1)) &&
    (node.type !== "listItem" || children[0]?.type === "paragraph");
}

export function readRichMessage(body: string, limit = messageLimit): RichNode | undefined {
  if (!body.startsWith(richMessagePrefix) || Array.from(body).length > limit) return;
  try {
    const node: unknown = JSON.parse(body.slice(richMessagePrefix.length));
    if (validNode(node, ["doc"])) return node;
  } catch { /* Legacy messages can contain arbitrary text. */ }
}

export function richPlainText(node: RichNode): string {
  switch (node.type) {
    case "text": return node.text ?? "";
    case "mention": return "@" + node.attrs?.label;
    case "snippet": return [node.attrs?.title, node.attrs?.code].filter(Boolean).join("\n");
    case "horizontalRule": return "—";
    case "hardBreak": return "\n";
    case "bulletList": case "orderedList":
      return (node.content ?? []).map((child, index) =>
        (node.type === "bulletList" ? "• " : ((node.attrs?.start ?? 1) + index) + ". ") + richPlainText(child)).join("\n");
    default: return (node.content ?? []).map(richPlainText).join(node.type === "paragraph" || node.type === "codeBlock" ? "" : "\n");
  }
}

export function messagePlainText(body: string): string {
  const document = readRichMessage(body);
  if (document) return richPlainText(document);
  return parseMessageBlocks(body).map(block => block.kind === "list"
    ? block.items.map(item => "• " + parseInline(item).map(part => part.text).join("")).join("\n")
    : parseInline(block.text).map(part => part.text).join("")).join("\n");
}

export function editorDocument(body: string): RichNode {
  return readRichMessage(body, 64_000) ?? {
    type: "doc",
    content: parseMessageBlocks(body).flatMap(block => {
      const paragraph = (text: string): RichNode => ({
        type: "paragraph", content: parseInline(text).flatMap(part =>
          part.text.split("\n").flatMap((line, index): RichNode[] => [
            ...(index ? [{ type: "hardBreak" }] : []),
            ...(line ? [{ type: "text", text: line, ...(part.kind !== "text" ? { marks: [{ type: part.kind }] } : {}) }] : []),
          ])),
      });
      return block.kind === "list" ? [{ type: "bulletList", content: block.items.map(item => ({ type: "listItem", content: [paragraph(item)] })) }]
        : [paragraph(block.text)];
    }),
  };
}

function canonicalNode(node: RichNode): RichNode {
  const { type, text, content, attrs, marks } = node;
  const keep = type === "orderedList" ? { start: attrs?.start ?? 1 }
    : type === "codeBlock" && snippets.some(language => language === attrs?.language) ? { language: attrs?.language }
    : type === "mention" ? { id: attrs?.id, label: attrs?.label }
    : type === "snippet" ? { title: attrs?.title, language: attrs?.language, code: attrs?.code } : undefined;
  const safeMarks = marks?.flatMap(mark => mark.type === "link"
    ? safeMessageLink(mark.attrs?.href) ? [{ type: "link", attrs: { href: mark.attrs?.href } }] : []
    : [{ type: mark.type }]);
  return { type, ...(text ? { text } : {}), ...(keep ? { attrs: keep } : {}),
    ...(safeMarks?.length ? { marks: safeMarks } : {}), ...(content?.length ? { content: content.map(canonicalNode) } : {}) };
}

export function serializeRichMessage(source: RichNode): string {
  const document = canonicalNode(source);
  const plain = richPlainText(document);
  if (!plain.trim()) return "";
  const basic = document.content?.every(block => block.type === "paragraph" && block.content?.every(node =>
    node.type === "hardBreak" || node.type === "text" && !node.marks?.length) !== false);
  if (basic && !plain.startsWith(richMessagePrefix) && messagePlainText(plain) === plain) return plain;
  return richMessagePrefix + JSON.stringify(document);
}

export function messageCanSend(body: string) {
  return Boolean(body.trim()) && Array.from(body).length <= messageLimit &&
    (!body.startsWith(richMessagePrefix) || Boolean(readRichMessage(body)));
}
