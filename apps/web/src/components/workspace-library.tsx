import { useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import Bookmark02Icon from "@hugeicons/core-free-icons/Bookmark02Icon";
import Task01Icon from "@hugeicons/core-free-icons/Task01Icon";
import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
import BookmarkRemove01Icon from "@hugeicons/core-free-icons/BookmarkRemove01Icon";
import Calendar03Icon from "@hugeicons/core-free-icons/Calendar03Icon";
import AlarmClockIcon from "@hugeicons/core-free-icons/AlarmClockIcon";
import CheckmarkSquare01Icon from "@hugeicons/core-free-icons/CheckmarkSquare01Icon";
import CancelCircleIcon from "@hugeicons/core-free-icons/CancelCircleIcon";
import SquareIcon from "@hugeicons/core-free-icons/SquareIcon";
import { todoDueStatus } from "@/lib/workspace/todo-status";
import { WorkspaceAction, WorkspaceEmpty, WorkspaceLoading, WorkspaceLoadError } from "./workspace-view-ui";
import type { PersonalItem } from "@/lib/api/models";
import type { Conversation } from "@/lib/workspace/models";
import { conversationLabel } from "@/lib/workspace/models";
import { formatProfileTime } from "@/lib/workspace/profile-time";
import { messageActionError, type MessageAPI } from "./message-actions";
import { Modal } from "./dialogs";

export function WorkspacePageHeading({ title, icon, children }: {
  title: string; icon: React.ComponentProps<typeof HugeiconsIcon>["icon"]; children?: React.ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [title]);
  return <header className="workspace-page-heading">
    <h1 ref={heading} tabIndex={-1}><HugeiconsIcon icon={icon} size={24} aria-hidden />{title}</h1>{children}
  </header>;
}

export function LibrarySearch({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  return <label className="search-field library-search"><HugeiconsIcon icon={Search01Icon} size={18} aria-hidden />
    <input type="search" aria-label={label} placeholder={label} value={value} maxLength={100} onChange={event => change(event.target.value)} />
  </label>;
}

export function WorkspaceLibrary({ mode, selectMode, api, items, failed, refresh, conversations, timezone, now, openMessage, onError }: {
  mode: "saved" | "todo" | "reminder"; selectMode: (mode: "saved" | "todo" | "reminder") => void; api: MessageAPI; items?: PersonalItem[]; failed: boolean; refresh: () => void;
  conversations: Conversation[]; timezone: string; now: number; openMessage: (conversation: string, message: string) => void; onError: (error: unknown) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "open" | "completed">("all");
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const changing = useRef(false);
  const todo = mode === "todo";
  const reminder = mode === "reminder";
  const title = todo ? "To-dos" : reminder ? "Reminders" : "Saved";
  const list = items?.filter(item => item.kind === mode);
  const names = new Map(conversations.map(channel => [channel.id, conversationLabel(channel)]));
  const term = query.trim().normalize().toLowerCase();
  const filtered = list?.filter(item => (!todo || filter === "all" || Boolean(item.completed) === (filter === "completed")) &&
    (!term || [item.title, item.sender, item.preview, names.get(item.conversation_id)].some(value => value?.normalize().toLowerCase().includes(term))));

  async function change(operation: () => Promise<unknown>, message: string, done?: () => void) {
    if (changing.current) return;
    changing.current = true;
    setBusy(true); setProblem(""); setNotice("");
    try { await operation(); done?.(); refresh(); setNotice(message); }
    catch (error) { onError(error); setProblem(messageActionError(error)); }
    finally { changing.current = false; setBusy(false); }
  }

  return <main className="workspace-page">
    <WorkspacePageHeading title={title} icon={todo ? Task01Icon : reminder ? AlarmClockIcon : Bookmark02Icon}>
      {mode === "saved" && <WorkspaceAction icon={BookmarkRemove01Icon} tone="danger" disabled={!list?.length || failed || busy} onClick={() => setClear(true)}>Clear all saved</WorkspaceAction>}
    </WorkspacePageHeading>
    <div className="workspace-page-scroll">
      <div className="workspace-page-content">
        <nav className="section-subnav" aria-label="Work views">{([['saved', 'Saved'], ['todo', 'To-dos'], ['reminder', 'Reminders']] as const).map(([id, label]) =>
          <button type="button" key={id} className="workspace-action" aria-current={mode === id ? "page" : undefined} onClick={() => selectMode(id)}>{label}</button>)}</nav>
        <div className="library-tools">
          <LibrarySearch label={todo ? "Search to-dos" : reminder ? "Search reminders" : "Search saved messages"} value={query} change={setQuery} />
          {todo && <fieldset className="todo-filter">
            <legend className="sr-only">Filter to-dos by status</legend>
            {(["all", "open", "completed"] as const).map(status => <label key={status}>
              <input className="sr-only" type="radio" name="todo-filter" checked={filter === status} onChange={() => setFilter(status)} />
              <span>{status === "all" ? "All" : status === "open" ? "Open" : "Completed"}</span>
            </label>)}
          </fieldset>}
        </div>
        {problem && !clear && <p role="alert" className="library-error">{problem}</p>}
        {notice && <p role="status" className="library-notice">{notice}</p>}
        {failed ? <WorkspaceLoadError message="Could not load your items." retry={refresh} />
          : !list ? <WorkspaceLoading label={"Loading " + title} />
          : !filtered?.length ? <WorkspaceEmpty icon={todo ? Task01Icon : reminder ? AlarmClockIcon : Bookmark02Icon}
            title={list.length ? "No matching items" : todo ? "No to-dos yet" : reminder ? "No reminders yet" : "No saved messages yet"}>
            {list.length ? "Try a different search or filter." : todo ? "Add a to-do from a message or move a saved message here." : reminder ? "Set a reminder from a message’s actions menu." : "Save a message from its actions menu to find it here later."}
          </WorkspaceEmpty>
          : <ul className="workspace-item-list personal-card-list">{filtered.map(item => {
            const source = item.available ? names.get(item.conversation_id) : undefined;
            const due = todo ? todoDueStatus(item.due_at, Boolean(item.completed), now, timezone) : undefined;
            return <li key={item.id}>
              <div className="workspace-item-copy">
                <div className="workspace-item-meta">
                  {item.available && item.sender && (!todo ? <strong>{item.sender}</strong> : <span>From {item.sender}</span>)}
                  {source && <span className="library-origin">{source}</span>}
                  <span>{todo || reminder ? "Created " : "Saved "}<time dateTime={item.created_at}>{formatProfileTime(item.created_at, timezone, "date")}</time></span>
                </div>
                {(todo || reminder || !item.available || !item.preview) && <h2>{item.available ? item.title || item.preview || (todo ? "To-do" : reminder ? "Reminder" : "Saved message") : "Message no longer available"}</h2>}
                {item.available && item.preview && (!todo || item.title) && <p className="library-preview" dir="auto">{item.preview}</p>}
                {todo && <div className="workspace-item-meta task-status-line">
                  <span className="library-tag" data-completed={Boolean(item.completed)}>{item.completed ? "Completed" : "Open"}</span>
                  {due?.urgency && <span className="library-tag" data-urgency={due.urgency}>{due.urgency}</span>}
                  {due && <span className="task-due"><HugeiconsIcon icon={Calendar03Icon} size={16} aria-hidden />Due <time dateTime={item.due_at}>{due.date}</time></span>}
                </div>}
                {reminder && item.due_at && <p className="task-due"><HugeiconsIcon icon={Calendar03Icon} size={16} aria-hidden /><time dateTime={item.due_at}>{formatProfileTime(item.due_at, timezone, "date")} {formatProfileTime(item.due_at, timezone, "clock")}</time>{now >= Date.parse(item.due_at) && " · Due"}</p>}
              </div>
              <div className="workspace-item-actions">
                {item.available && <WorkspaceAction icon={ArrowUpRight01Icon} onClick={() => openMessage(item.conversation_id, item.message_id)}>Open message</WorkspaceAction>}
                {item.available && !reminder && (todo
                  ? <WorkspaceAction icon={item.completed ? CheckmarkSquare01Icon : SquareIcon} tone="accent" disabled={busy}
                    aria-pressed={Boolean(item.completed)} onClick={() => void change(() => api.setPersonal(item.conversation_id, item.message_id, "todo",
                      { title: item.title, due_at: item.due_at, completed: !item.completed }), item.completed ? "To-do reopened." : "To-do completed.")}>
                    {item.completed ? "Reopen" : "Complete"}
                  </WorkspaceAction>
                  : <WorkspaceAction icon={Task01Icon} tone="accent" disabled={busy} onClick={() => void change(() => api.moveSaved(item.id), "Moved to To-dos.")}>Move to To-dos</WorkspaceAction>)}
                <WorkspaceAction icon={todo ? CancelCircleIcon : BookmarkRemove01Icon} tone="danger" disabled={busy}
                  onClick={() => void change(() => api.removePersonal(item.id), "Item removed.")}>{reminder ? "Dismiss" : todo ? "Remove" : "Remove from Saved"}</WorkspaceAction>
              </div>
            </li>;
          })}</ul>}
      </div>
    </div>
    {clear && <Modal title="Clear all saved messages?" close={() => { if (!busy) setClear(false); }}>
      <p>Remove every saved entry in this workspace. The original messages and your to-dos will remain.</p>
      {problem && <p role="alert" className="library-error">{problem}</p>}
      <div className="message-actions-inline">
        <button type="button" className="secondary-button" data-initial-focus disabled={busy} onClick={() => setClear(false)}>Cancel</button>
        <WorkspaceAction icon={BookmarkRemove01Icon} tone="danger" disabled={busy} onClick={() => void change(api.clearSaved, "Saved messages cleared.", () => setClear(false))}>Clear all saved</WorkspaceAction>
      </div>
    </Modal>}
  </main>;
}

