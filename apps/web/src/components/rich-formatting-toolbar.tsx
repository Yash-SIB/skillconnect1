import { Bold, Italic, Underline, Strikethrough, Link2, List, ListOrdered, Quote, Minus, Undo2, Redo2, type LucideIcon } from "lucide-react";
import { useEditorState, type Editor } from "@tiptap/react";

type Action = { label: string; name?: string; icon: LucideIcon; apply: (editor: Editor) => void };
const formats: Action[] = [
  { label: "Bold", name: "bold", icon: Bold, apply: e => { e.chain().focus().toggleBold().run(); } },
  { label: "Italic", name: "italic", icon: Italic, apply: e => { e.chain().focus().toggleItalic().run(); } },
  { label: "Underline", name: "underline", icon: Underline, apply: e => { e.chain().focus().toggleUnderline().run(); } },
  { label: "Strikethrough", name: "strike", icon: Strikethrough, apply: e => { e.chain().focus().toggleStrike().run(); } },
];
const blocks: Action[] = [
  { label: "Numbered list", name: "orderedList", icon: ListOrdered, apply: e => { e.chain().focus().toggleOrderedList().run(); } },
  { label: "Bulleted list", name: "bulletList", icon: List, apply: e => { e.chain().focus().toggleBulletList().run(); } },
  { label: "Blockquote", name: "blockquote", icon: Quote, apply: e => { e.chain().focus().toggleBlockquote().run(); } },
  { label: "Horizontal divider", icon: Minus, apply: e => { e.chain().focus().setHorizontalRule().run(); } },
];

export function RichFormattingToolbar({ editor, openLink, disabled }: { editor: Editor; openLink: () => void; disabled: boolean }) {
  const state = useEditorState({ editor, selector: ({ editor }) => ({
    active: [...formats, ...blocks].map(item => item.name && editor.isActive(item.name) ? item.name : ""),
    link: editor.isActive("link"), undo: editor.can().undo(), redo: editor.can().redo(),
  }) });
  const action = ({ label, name, icon: Icon, apply }: Action) =>
    <button key={label} type="button" title={label} aria-label={label} disabled={disabled}
      aria-pressed={name ? state.active.includes(name) : undefined}
      onMouseDown={event => event.preventDefault()} onClick={() => apply(editor)}><Icon size={16} aria-hidden /></button>;

  return <div className="format-bar rich-format-bar" role="group" aria-label="Message formatting">
    {formats.map(action)}
    <span className="toolbar-divider" aria-hidden />
    <button type="button" title="Insert or edit link" aria-label="Insert or edit link" aria-pressed={state.link} disabled={disabled}
      onMouseDown={event => event.preventDefault()} onClick={openLink}><Link2 size={16} aria-hidden /></button>
    {blocks.map(action)}
    <span className="toolbar-divider" aria-hidden />
    <button type="button" title="Undo" aria-label="Undo" disabled={disabled || !state.undo}
      onMouseDown={event => event.preventDefault()} onClick={() => editor.chain().focus().undo().run()}><Undo2 size={16} aria-hidden /></button>
    <button type="button" title="Redo" aria-label="Redo" disabled={disabled || !state.redo}
      onMouseDown={event => event.preventDefault()} onClick={() => editor.chain().focus().redo().run()}><Redo2 size={16} aria-hidden /></button>
  </div>;
}
