import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { editorDocument, messageCanSend, safeMessageLink, serializeRichMessage, type RichNode } from "@/lib/rich-message";
import type { Person } from "@/lib/workspace/models";
import { Modal } from "./dialogs";
import { Avatar } from "./ui";
import { richExtensions, cleanPastedHTML } from "./rich-editor-schema";
import { RichFormattingToolbar } from "./rich-formatting-toolbar";

type Match = { from: number; to: number; query: string };
const emptyPeople: Person[] = [];

function mentionMatch(editor: Editor): Match | undefined {
  const { empty, $from } = editor.state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type.name === "codeBlock") return;
  const text = $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc");
  const result = /(?:^|\s)@([\p{L}\p{N} .'-]{0,40})$/u.exec(text);
  if (result) return { from: $from.pos - result[1].length - 1, to: $from.pos, query: result[1] };
}

export function matchingMentionMembers(members: Person[], search: string) {
  return members.filter(person => person.name.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 12);
}

export function insertMention(editor: Editor, person: Person, range: { from: number; to: number } = editor.state.selection) {
  editor.chain().focus().insertContentAt({ from: range.from, to: range.to }, [
    { type: "mention", attrs: { id: person.id.toLowerCase(), label: person.name } }, { type: "text", text: " " },
  ]).run();
}

type Props = {
  body: string; change: (body: string) => void; label: string; inputRef: RefObject<HTMLElement | null>;
  autoFocus?: boolean; busy?: boolean; format?: boolean; send?: () => void; modifierSend?: boolean; members?: Person[];
  tools?: (editor: Editor) => ReactNode;
};

export function RichEditor({ body, change, label, inputRef, autoFocus = false, busy = false, format = true, send, modifierSend = false, members = emptyPeople, tools }: Props) {
  const popupId = useId();
  const [match, setMatch] = useState<Match>();
  const [selected, setSelected] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const lastBody = useRef(body);
  const choices = match ? matchingMentionMembers(members, match.query) : [];
  const latest = useRef({ change, inputRef, busy, send, modifierSend, choices, selected, match });
  useLayoutEffect(() => { latest.current = { change, inputRef, busy, send, modifierSend, choices, selected, match }; });

  function syncSelection(editor: Editor) {
    if (!editor.isEditable) return;
    const next = mentionMatch(editor);
    setMatch(current => current?.from === next?.from && current?.query === next?.query ? current : next);
    setSelected(0);
  }

  const editor = useEditor({
    extensions: richExtensions,
    content: editorDocument(body),
    immediatelyRender: false,
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      transformPastedHTML: cleanPastedHTML,
      handleKeyDown(view, event) {
        const state = latest.current;
        if (view.composing || event.isComposing || event.keyCode === 229) return false;
        if (state.match && state.choices.length && ["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(event.key) && !event.shiftKey) {
          event.preventDefault();
          if (event.key === "Escape") setMatch(undefined);
          else if (event.key === "Enter") {
            const person = state.choices[state.selected] ?? state.choices[0];
            const { from, to } = state.match;
            view.dispatch(view.state.tr.replaceWith(from, to, [
              view.state.schema.nodes.mention.create({ id: person.id.toLowerCase(), label: person.name }), view.state.schema.text(" "),
            ]).scrollIntoView());
          } else {
            const delta = event.key === "ArrowDown" ? 1 : -1;
            setSelected(current => (current + delta + state.choices.length) % state.choices.length);
          }
          return true;
        }
        if (event.key === "Escape" && state.match) { setMatch(undefined); return true; }
        if (event.key === "k" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); setLinkOpen(true); return true; }
        if (event.key === "Enter" && !event.shiftKey && state.send && (!state.modifierSend || event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          if (!state.busy) state.send();
          return true;
        }
        return false;
      },
    },
    onUpdate({ editor }) {
      const next = serializeRichMessage(editor.getJSON() as RichNode);
      lastBody.current = next;
      latest.current.change(next);
      syncSelection(editor);
    },
    onSelectionUpdate({ editor }) { syncSelection(editor); },
    onBlur() { setMatch(undefined); },
  });

  useEffect(() => {
    if (!editor || body === lastBody.current) return;
    lastBody.current = body;
    editor.commands.setContent(editorDocument(body), { emitUpdate: false });
  }, [body, editor]);
  useEffect(() => { editor?.setEditable(!busy, false); }, [busy, editor]);
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    inputRef.current = dom;
    return () => { if (inputRef.current === dom) inputRef.current = null; };
  }, [editor, inputRef]);
  useEffect(() => {
    if (!editor) return;
    editor.view.dom.setAttribute("role", "textbox");
    editor.view.dom.setAttribute("aria-multiline", "true");
    editor.view.dom.setAttribute("aria-label", label);
    if (match && choices.length) {
      editor.view.dom.setAttribute("aria-controls", popupId);
      editor.view.dom.setAttribute("aria-activedescendant", popupId + "-" + selected);
    } else {
      editor.view.dom.removeAttribute("aria-controls");
      editor.view.dom.removeAttribute("aria-activedescendant");
    }
  }, [editor, label, match, choices.length, popupId, selected]);
  useEffect(() => {
    if (match && choices.length) document.getElementById(popupId + "-" + selected)?.scrollIntoView({ block: "nearest" });
  }, [choices.length, match, popupId, selected]);

  return <>
    {editor && format && <RichFormattingToolbar editor={editor} disabled={busy} openLink={() => setLinkOpen(true)} />}
    <div className="rich-writing" data-empty={!body} data-placeholder={label}>
      <EditorContent editor={editor} />
      {match && choices.length > 0 && editor && <ul className="rich-mention-results" id={popupId} role="listbox" aria-label="Mention a conversation member">
        {choices.map((person, index) => <li id={popupId + "-" + index} role="option" aria-selected={selected === index} key={person.id}>
          <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => insertMention(editor, person, match)}>
            <Avatar person={person} />{person.name}</button>
        </li>)}
      </ul>}
    </div>
    {editor && tools?.(editor)}
    {editor && linkOpen && !busy && createPortal(<LinkDialog editor={editor} close={() => setLinkOpen(false)} />, document.body)}
    {body && !messageCanSend(body) && <p className="rich-composer-limit" role="status">This message exceeds the content limit or contains unsupported formatting. Shorten it or remove formatting before sending.</p>}
  </>;
}

function LinkDialog({ editor, close }: { editor: Editor; close: () => void }) {
  const old = String(editor.getAttributes("link").href ?? "");
  const [url, setURL] = useState(old);
  const [problem, setProblem] = useState("");
  return <Modal title={old ? "Edit link" : "Insert link"} close={close}>
    <form className="channel-form" onSubmit={event => {
      event.preventDefault();
      event.stopPropagation();
      const href = safeMessageLink(url.trim());
      if (!href) { setProblem("Enter a valid HTTP or HTTPS address."); return; }
      if (editor.state.selection.empty && !old) {
        editor.chain().focus().insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
      } else editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
      close();
    }}>
      <label>Link address<input data-initial-focus value={url} maxLength={500} required onChange={event => setURL(event.target.value)} /></label>
      {problem && <p role="alert">{problem}</p>}
      <div className="message-actions-inline"><button className="primary-button">Save link</button>
        {old && <button className="secondary-button" type="button" onClick={() => {
          editor.chain().focus().extendMarkRange("link").unsetLink().run();
          close();
        }}>Remove link</button>}</div>
    </form>
  </Modal>;
}
