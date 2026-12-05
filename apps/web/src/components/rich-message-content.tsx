import { Fragment, type ReactNode } from "react";
import { safeMessageLink, type RichNode } from "@/lib/rich-message";

const marks = { bold: "strong", italic: "em", underline: "u", strike: "s", code: "code" } as const;

export function RichMessageContent({ document }: { document: RichNode }) {
  return <div className="message-content rich-message">{render(document)}</div>;
}

function render(node: RichNode): ReactNode {
  const children = () => node.content?.map((child, index) => <Fragment key={index}>{render(child)}</Fragment>);
  switch (node.type) {
    case "doc": return children();
    case "paragraph": return <p>{children()}</p>;
    case "blockquote": return <blockquote>{children()}</blockquote>;
    case "bulletList": return <ul>{children()}</ul>;
    case "orderedList": return <ol start={node.attrs?.start}>{children()}</ol>;
    case "listItem": return <li>{children()}</li>;
    case "horizontalRule": return <hr />;
    case "hardBreak": return <br />;
    case "codeBlock": return <pre><code>{children()}</code></pre>;
    case "mention": return <span className="rich-mention">@{node.attrs?.label}</span>;
    case "snippet": return <figure className="rich-snippet">
      <figcaption>{node.attrs?.title || "Text snippet"} · {node.attrs?.language}</figcaption>
      <pre><code>{node.attrs?.code}</code></pre>
    </figure>;
    case "text":
      return (node.marks ?? []).reduce<ReactNode>((content, mark) => {
        if (mark.type === "link") {
          const href = safeMessageLink(mark.attrs?.href);
          return href ? <a href={href} target="_blank" rel="noopener noreferrer">{content}</a> : content;
        }
        if (!Object.hasOwn(marks, mark.type)) return content;
        const Element = marks[mark.type as keyof typeof marks];
        return <Element>{content}</Element>;
      }, node.text);
    default: return null;
  }
}
