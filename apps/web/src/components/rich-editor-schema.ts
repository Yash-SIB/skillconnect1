import { Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { safeMessageLink } from "@/lib/rich-message";

const mention = Node.create({
  name: "mention", group: "inline", inline: true, atom: true,
  addAttributes() { return { id: { default: null }, label: { default: "" } }; },
  renderHTML({ node }) { return ["span", { class: "rich-mention" }, "@" + node.attrs.label]; },
  renderText({ node }) { return "@" + node.attrs.label; },
});

const snippet = Node.create({
  name: "snippet", group: "block", atom: true,
  addAttributes() { return { title: { default: "" }, language: { default: "text" }, code: { default: "" } }; },
  renderHTML({ node }) {
    return ["figure", { class: "rich-snippet" }, ["figcaption", {}, node.attrs.title || "Text snippet"],
      ["pre", {}, ["code", {}, node.attrs.code]]];
  },
  renderText({ node }) { return [node.attrs.title, node.attrs.code].filter(Boolean).join("\n"); },
});

export const richExtensions = [
  StarterKit.configure({
    heading: false,
    link: {
      autolink: false, linkOnPaste: false, openOnClick: false,
      isAllowedUri: url => Boolean(safeMessageLink(url)),
    },
  }),
  mention, snippet,
];

export function cleanPastedHTML(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("script,style,iframe,object,embed,svg,math,form,input,video,audio,img,template").forEach(node => node.remove());
  template.content.querySelectorAll("*").forEach(node => {
    const style = node instanceof HTMLElement ? {
      fontWeight: node.style.fontWeight, fontStyle: node.style.fontStyle,
      textDecoration: node.style.textDecorationLine || node.style.textDecoration,
    } : undefined;
    for (const attribute of Array.from(node.attributes)) {
      if (!(node.localName === "a" && attribute.name === "href" && safeMessageLink(attribute.value)) &&
        !(node.localName === "ol" && attribute.name === "start" && /^\d{1,4}$/.test(attribute.value))) node.removeAttribute(attribute.name);
    }
    if (node instanceof HTMLElement && style) {
      if (/^(bold|[5-9]00)$/.test(style.fontWeight)) node.style.fontWeight = style.fontWeight;
      if (style.fontStyle === "italic") node.style.fontStyle = style.fontStyle;
      const decorations = style.textDecoration.split(/\s+/).filter(part => part === "underline" || part === "line-through");
      if (decorations.length) node.style.textDecoration = decorations.join(" ");
    }
  });
  return template.innerHTML;
}
