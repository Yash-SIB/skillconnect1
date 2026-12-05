import { useEffect, useState } from "react";
import type { PersonalItem } from "@/lib/api/models";
import { Modal } from "./dialogs";
import { messageActionError, type MessageAPI } from "./message-actions";

const labels = { saved: "Saved", reminder: "Reminders", todo: "To-dos" } as const;
type Section = keyof typeof labels;

export function PersonalMessages({ api, items, failed, refresh, close, openMessage, onError }: {
  api: MessageAPI; items?: PersonalItem[]; failed: boolean; refresh: () => void;
  close: () => void; openMessage: (conversation: string, message: string) => void; onError: (error: unknown) => void;
}) {
  const [section, setSection] = useState<Section>("saved");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(0);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 15_000);
    const initial = window.setTimeout(update, 0);
    return () => { clearInterval(timer); clearTimeout(initial); };
  }, []);
  const visible = items?.filter(item => item.kind === section);
  async function change(item: PersonalItem, complete?: boolean) {
    if (busy) return;
    setBusy(item.id); setNotice(""); setError("");
    try {
      if (complete === undefined) await api.removePersonal(item.id);
      else await api.setPersonal(item.conversation_id, item.message_id, "todo", { title: item.title, due_at: item.due_at, completed: complete });
      refresh();
      setNotice(complete === undefined ? "Item removed." : complete ? "To-do completed." : "To-do reopened.");
    } catch (failure) { onError(failure); setError(messageActionError(failure)); }
    finally { setBusy(""); }
  }

  return <Modal title="My messages" close={close}>
    <nav className="message-actions-inline" aria-label="Personal message lists">
      {(Object.keys(labels) as Section[]).map(kind => <button type="button" className="secondary-button" key={kind}
        aria-current={section === kind ? "page" : undefined} onClick={() => { setSection(kind); setError(""); setNotice(""); }}>{labels[kind]}</button>)}
    </nav>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {section === "reminder" && <p>Due reminders stay here until you dismiss them.</p>}
    {failed ? <p role="alert">Could not load your items. <button type="button" className="secondary-button" onClick={refresh}>Retry</button></p>
      : !visible ? <p role="status">Loading your items…</p>
      : !visible.length ? <p>No {labels[section].toLowerCase()} yet.</p>
      : <ul className="channel-list personal-message-list">{visible.map(item => <li key={item.id}>
        <div>
          <strong>{item.available ? item.title || (section === "saved" ? "Saved message" : "Message reminder") : "Message no longer available"}</strong>
          {item.due_at && <small><time dateTime={item.due_at}>{new Date(item.due_at).toLocaleString()}</time>
            {section === "reminder" && now >= Date.parse(item.due_at) && " · Due"}</small>}
          {section === "todo" && <small>{item.completed ? "Completed" : "Pending"}</small>}
        </div>
        <div className="message-actions-inline">
          {item.available && <button type="button" className="secondary-button" onClick={() => openMessage(item.conversation_id, item.message_id)}>Open message</button>}
          {section === "todo" && item.available && <button type="button" className="secondary-button" disabled={Boolean(busy)}
            onClick={() => void change(item, !item.completed)}>{item.completed ? "Reopen" : "Complete"}</button>}
          <button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => void change(item)}>
            {section === "reminder" ? "Dismiss" : "Remove"}</button>
        </div>
      </li>)}</ul>}
  </Modal>;
}
