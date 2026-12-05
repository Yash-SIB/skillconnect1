import { useState, type RefObject } from "react";
import { AtSign, ChevronDown, Mic, Send, Smile, Type, Video } from "lucide-react";
import { messageCanSend } from "@/lib/rich-message";
import { conversationLabel, type Conversation, type Person } from "@/lib/workspace/models";
import { RichEditor } from "./rich-editor";
import { ComposerTool, type Tool } from "./rich-composer-tools";
import { AddMenu } from "./rich-composer-add";

export function RichComposer({ conversation, body, change, send, busy, members, inputRef }: {
  conversation: Conversation; body: string; change: (body: string) => void; send: () => void; busy: boolean;
  members: Person[]; inputRef: RefObject<HTMLElement | null>;
}) {
  const [format, setFormat] = useState(true);
  const [modifier, setModifier] = useState(false);
  const [tool, open] = useState<Tool>();
  const ready = !busy && messageCanSend(body);
  const label = "Message " + conversationLabel(conversation);
  const submit = () => { if (ready) send(); };
  return <div className="composer-area rich-composer-area">
    <div className="composer rich-composer" role="group" aria-label="Message composer">
      <RichEditor body={body} change={change} label={label} inputRef={inputRef} busy={busy} format={format}
        members={members} send={submit} modifierSend={modifier} tools={editor => <>
          <div className="composer-tools rich-composer-tools">
            <div className="composer-actions" role="group" aria-label="Message tools">
              <AddMenu open={open} busy={busy} />
              <button type="button" aria-label="Toggle formatting" title="Toggle formatting" aria-pressed={format}
                disabled={busy} onClick={() => setFormat(value => !value)}><Type size={17} aria-hidden /></button>
              <button type="button" aria-label="Add emoji" title="Add emoji" disabled={busy} onClick={() => open("emoji")}><Smile size={17} aria-hidden /></button>
              <button type="button" aria-label="Mention a conversation member" title="Mention a conversation member"
                disabled={busy || !members.length} onClick={() => open("mention")}><AtSign size={17} aria-hidden /></button>
              <button type="button" aria-label="Record video clip" title="Record video clip" disabled={busy} onClick={() => open("video")}><Video size={17} aria-hidden /></button>
              <button type="button" aria-label="Record voice clip" title="Record voice clip" disabled={busy} onClick={() => open("audio")}><Mic size={17} aria-hidden /></button>
            </div>
            <div className="rich-send-group">
              <button type="button" onClick={submit} className="send-button" disabled={!ready} aria-label={busy ? "Sending message" : "Send message"} title="Send message"><Send size={16} aria-hidden /><span>Send</span></button>
              <label className="rich-send-options" title="Send options"><ChevronDown size={14} aria-hidden />
                <select aria-label="Send options" value={modifier ? "modifier" : "enter"} onChange={event => setModifier(event.target.value === "modifier")}>
                  <option value="enter">Enter to send</option><option value="modifier">Ctrl or Command + Enter to send</option>
                </select>
              </label>
            </div>
          </div>
          {tool && <ComposerTool tool={tool} editor={editor} members={members} close={() => open(undefined)} />}
        </>} />
    </div>
    <p className="composer-hint">{modifier ? "Ctrl or Command + Enter to send" : "Enter to send"} · Shift + Enter for a line break</p>
  </div>;
}
