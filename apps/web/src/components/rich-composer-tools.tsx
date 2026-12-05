import { useState } from "react";
import type { Editor } from "@tiptap/react";
import dynamic from "next/dynamic";
import { clipFileError } from "@/lib/composer-media";
import { snippets } from "@/lib/rich-message";
import type { Person } from "@/lib/workspace/models";
import { Modal } from "./dialogs";
import { Avatar } from "./ui";
import { insertMention, matchingMentionMembers } from "./rich-editor";

const Emoji = dynamic(() => import("./message-action-emoji-picker"), { ssr: false, loading: () => <p role="status">Loading emoji…</p> });
const Recording = dynamic(() => import("./composer-recording").then(module => module.ComposerRecording), { ssr: false });

export type Tool = "emoji" | "mention" | "snippet" | "files" | "canvas" | "workflow" | "video" | "audio";

export function ComposerTool({ tool, editor, members, close }: {
  tool: Tool; editor: Editor; members: Person[]; close: () => void;
}) {
  if (tool === "audio" || tool === "video") return <Recording kind={tool} close={close} />;
  if (tool === "mention") return <MentionPicker members={members} close={close}
    choose={person => { insertMention(editor, person); close(); }} />;
  if (tool === "snippet") return <SnippetDialog close={close} insert={(title, language, code) => {
    editor.chain().focus().insertContent([{ type: "snippet", attrs: { title, language, code } }, { type: "paragraph" }]).run();
    close();
  }} />;
  if (tool === "files") return <FilePreview close={close} />;
  if (tool === "emoji") return <Modal title="Add emoji" close={close}>
    <div className="rich-composer-emoji"><Emoji searchLabel="Search emoji to insert" choose={emoji => {
      editor.chain().focus().insertContent({ type: "text", text: emoji }).run(); close();
    }} /></div>
  </Modal>;
  return <Modal title={tool === "workflow" ? "Workflow" : "File, canvas, or list"} close={close}>
    {tool === "workflow" ? <p>Workflow execution is not yet implemented.</p>
      : <p>Collaborative canvases and lists require a future feature. Use the upload option to preview a local file.</p>}
  </Modal>;
}

function MentionPicker({ members, close, choose }: { members: Person[]; close: () => void; choose: (person: Person) => void }) {
  const [filter, setFilter] = useState("");
  const matches = matchingMentionMembers(members, filter);
  return <Modal title="Mention a conversation member" close={close}>
    <label className="channel-form">Search conversation members<input type="search" data-initial-focus value={filter}
      onChange={event => setFilter(event.target.value)} onKeyDown={event => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing && matches.length === 1) {
          event.preventDefault(); choose(matches[0]);
        }
      }} /></label>
    <div className="dialog-list">
      {matches.map(person => <button type="button" key={person.id} onClick={() => choose(person)}><Avatar person={person} />{person.name}</button>)}
      {!matches.length && <p role="status">No matching conversation members.</p>}
    </div>
  </Modal>;
}

function SnippetDialog({ close, insert }: { close: () => void; insert: (title: string, language: string, code: string) => void }) {
  const [code, setCode] = useState("");
  return <Modal title="Text snippet" close={close}>
    <form className="channel-form" onSubmit={event => {
      event.preventDefault();
      if (!code.trim()) return;
      const fields = new FormData(event.currentTarget);
      insert(String(fields.get("title") ?? "").trim(), String(fields.get("language") ?? "text"), code);
    }}>
      <label>Title or filename<input name="title" maxLength={120} data-initial-focus /></label>
      <label>Language<select name="language">{snippets.map(language => <option key={language}>{language}</option>)}</select></label>
      <label>Snippet<textarea className="snippet-source" value={code} maxLength={3500} rows={6} required onChange={event => setCode(event.target.value)} /></label>
      {code && <pre className="snippet-source" aria-label="Snippet preview"><code>{code}</code></pre>}
      <button className="primary-button" disabled={!code.trim()}>Insert snippet</button>
    </form>
  </Modal>;
}

function FilePreview({ close }: { close: () => void }) {
  const [file, setFile] = useState<File>();
  const [error, setError] = useState("");
  return <Modal title="Preview a local file" close={close}>
    <p>Local preview only. File sending requires secure storage.</p>
    <label className="channel-form">Choose file<input type="file" onChange={event => {
      const selected = event.target.files?.[0];
      const problem = selected && clipFileError(selected);
      setError(problem ?? "");
      setFile(problem ? undefined : selected);
    }} /></label>
    {file && <p role="status">{file.name} · {Math.ceil(file.size / 1024)} KB</p>}
    {error && <p role="alert">{error}</p>}
    <button type="button" className="secondary-button" disabled>Send file</button>
  </Modal>;
}
