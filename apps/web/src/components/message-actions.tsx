import { memo, useEffect, useId, useRef, useState, type ComponentProps } from "react";
import dynamic from "next/dynamic";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import AlarmClockIcon from "@hugeicons/core-free-icons/AlarmClockIcon";
import ArrowTurnBackwardIcon from "@hugeicons/core-free-icons/ArrowTurnBackwardIcon";
import ArrowTurnForwardIcon from "@hugeicons/core-free-icons/ArrowTurnForwardIcon";
import Bookmark02Icon from "@hugeicons/core-free-icons/Bookmark02Icon";
import Copy01Icon from "@hugeicons/core-free-icons/Copy01Icon";
import Delete02Icon from "@hugeicons/core-free-icons/Delete02Icon";
import Link01Icon from "@hugeicons/core-free-icons/Link01Icon";
import Mail01Icon from "@hugeicons/core-free-icons/Mail01Icon";
import MoreHorizontalIcon from "@hugeicons/core-free-icons/MoreHorizontalIcon";
import Notification03Icon from "@hugeicons/core-free-icons/Notification03Icon";
import NotificationOff01Icon from "@hugeicons/core-free-icons/NotificationOff01Icon";
import PencilEdit02Icon from "@hugeicons/core-free-icons/PencilEdit02Icon";
import SmilePlusIcon from "@hugeicons/core-free-icons/SmilePlusIcon";
import TaskAdd01Icon from "@hugeicons/core-free-icons/TaskAdd01Icon";
import type { ApiMessage, PersonalItem, PersonalKind } from "@/lib/api/models";
import type { createMessageActions } from "@/lib/api/message-actions";
import type { Conversation, Person } from "@/lib/workspace/models";
import { messageCanSend, messagePlainText } from "@/lib/rich-message";
import { RichEditor } from "./rich-editor";
import { ApiError } from "@/lib/api/client";
import { Modal } from "./dialogs";
import { useMessagePopoverPlacement } from "./message-action-popover";

export type MessageAPI = ReturnType<typeof createMessageActions>;
const emojiNames: Record<string, string> = { "👍": "Thumbs up", "❤️": "Heart", "😂": "Laugh", "🎉": "Celebrate", "👀": "Eyes", "✅": "Check mark" };
const EmojiPicker = dynamic(() => import("./message-action-emoji-picker"), {
  ssr: false,
  loading: () => <p className="reaction-picker-status" role="status">Loading emoji…</p>,
});

function ActionButton({ icon, label, toolbar, className, ...props }: ComponentProps<"button"> & {
  icon: IconSvgElement; label: string; toolbar?: boolean;
}) {
  return <button type="button" aria-label={toolbar ? label : undefined} title={toolbar ? label : undefined} className={className} {...props}>
    <HugeiconsIcon icon={icon} size={17} strokeWidth={1.6} aria-hidden="true" focusable="false" />
    {!toolbar && <span>{label}</span>}
  </button>;
}
type Dialog = "forward" | "reminder" | "todo";

export function messageActionError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 409) return "This message changed. Review the latest version and try again.";
    if (error.status === 403 || error.status === 404) return "This action is unavailable for that message or conversation.";
    if (error.status === 400 && error.detail) return error.detail;
  }
  return "Could not complete the message action. Try again.";
}

export function messageLink(conversation: string, id: string) {
  return "/workspace?" + new URLSearchParams({ conversation, message: id });
}

export const MessageActions = memo(function MessageActions({ entry, conversation, destinations, personal, api, canSend, editAllowed, deleteAllowed, apply, reply, edit, onError, refresh }: {
  entry: ApiMessage; conversation: Conversation; destinations: Conversation[]; personal: PersonalItem[];
  api: MessageAPI; canSend: boolean; editAllowed: boolean; deleteAllowed: boolean; apply: (message: ApiMessage) => void; reply: (id: string) => void;
  edit: (id: string) => void; onError: (error: unknown) => void; refresh: () => void;
}) {
  const menuID = useId();
  const emojiID = useId();
  const menu = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerAnchor = useRef<HTMLButtonElement>(null);
  useMessagePopoverPlacement(menuOpen, menu, menuButton);
  useMessagePopoverPlacement(pickerOpen, picker, pickerAnchor, true);
  useEffect(() => {
    if (menuOpen) menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [menuOpen]);
  useEffect(() => {
    if (!pickerOpen) return;
    function dismissPicker(event: KeyboardEvent) {
      const popup = picker.current;
      if (event.key !== "Escape" || event.isComposing || !popup?.matches(":popover-open")) return;
      event.preventDefault();
      event.stopPropagation();
      popup.hidePopover();
      pickerAnchor.current?.focus({ preventScroll: true });
    }
    window.addEventListener("keydown", dismissPicker, true);
    return () => window.removeEventListener("keydown", dismissPicker, true);
  }, [pickerOpen]);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [dialog, setDialog] = useState<Dialog>();
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const getPersonal = (kind: PersonalKind) => personal.find(item => item.kind === kind && item.message_id === entry.id);
  const saved = Boolean(getPersonal("saved"));
  const muted = Boolean(getPersonal("muted"));
  const canForward = !conversation.private && !conversation.person && !entry.forwarded_author;
  const react = (emoji: string, add: boolean) => run(async () => {
    apply(await api.react(conversation.id, entry.id, emoji, add));
  });
  function openPickerFromMenu() {
    const anchor = menuButton.current;
    if (!anchor || inFlight.current) return;
    hideMenu();
    setProblem("");
    pickerAnchor.current = anchor;
    anchor.focus({ preventScroll: true });
    picker.current?.showPopover();
  }
  const hideMenu = () => { if (menu.current?.matches(":popover-open")) menu.current.hidePopover(); };
  const action = (callback: () => void) => { hideMenu(); callback(); };
  async function run(operation: () => Promise<void>, success = "") {
    if (inFlight.current) return false;
    inFlight.current = true;
    setPending(true);
    setNotice("");
    setProblem("");
    try { await operation(); setNotice(success); return true; }
    catch (error) { onError(error); setProblem(messageActionError(error)); return false; }
    finally { inFlight.current = false; setPending(false); }
  }
  function setPersonal(kind: PersonalKind, enabled: boolean) {
    void run(async () => {
      await api.setPersonal(conversation.id, entry.id, kind, enabled ? {} : undefined);
      refresh();
    }, kind === "saved" ? enabled ? "Message saved." : "Message removed from saved." : "Reply preference updated.");
  }
  function copy(link: boolean) {
    void run(async () => {
      const current = await api.get(conversation.id, entry.id);
      if (current.deleted_at) throw new ApiError("http", 404);
      await navigator.clipboard.writeText(link ? new URL(messageLink(conversation.id, entry.id), location.origin).href : messagePlainText(current.body));
    }, link ? "Link copied." : "Message copied.");
  }
  if (entry.deleted_at) return null;

  return <>
    <div className="message-tools" role="group" aria-label="Message actions">
      <ActionButton toolbar icon={SmilePlusIcon} className="message-toolbar-extra" label="Add reaction"
        popoverTarget={emojiID} aria-expanded={pickerOpen} onClick={event => {
          if (inFlight.current) { event.preventDefault(); return; }
          pickerAnchor.current = event.currentTarget;
          event.currentTarget.focus({ preventScroll: true });
          setProblem("");
        }} />
      {canSend && <ActionButton toolbar icon={ArrowTurnBackwardIcon} className="message-toolbar-extra" label="Reply to message" onClick={() => reply(entry.id)} />}
      {canForward && <ActionButton toolbar icon={ArrowTurnForwardIcon} className="message-toolbar-extra" label="Forward message" onClick={() => setDialog("forward")} />}
      <ActionButton toolbar icon={TaskAdd01Icon} className="message-toolbar-extra" label="Add to-do" onClick={() => setDialog("todo")} />
      <ActionButton toolbar icon={MoreHorizontalIcon} ref={menuButton} label="More message actions"
        popoverTarget={menuID} aria-expanded={menuOpen} />
    </div>
    <div popover="auto" id={emojiID} ref={picker} className="message-popover reaction-picker" role="region"
      aria-label="Choose a reaction" onToggle={event => setPickerOpen(event.currentTarget.matches(":popover-open"))}>
      {pickerOpen && <>
        <EmojiPicker choose={async emoji => {
          const success = await react(emoji, true);
          if (success && picker.current?.matches(":popover-open")) picker.current.hidePopover();
        }} />
        {pending && <p className="reaction-picker-status" role="status">Adding reaction…</p>}
        {problem && <p className="reaction-picker-status" role="alert">{problem}</p>}
      </>}
    </div>
    <div popover="auto" id={menuID} ref={menu} className="message-popover message-menu" role="region" aria-label="More message actions"
      onToggle={event => setMenuOpen(event.currentTarget.matches(":popover-open"))}
      onKeyDown={event => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        if (!buttons.length) return;
        event.preventDefault();
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
          : event.key === "ArrowDown" ? (index + 1) % buttons.length : (index <= 0 ? buttons.length - 1 : index - 1);
        buttons[next].focus();
      }}>
      <div className="message-menu-group" role="group" aria-label="Conversation actions">
        <ActionButton icon={SmilePlusIcon} label="Add reaction" aria-controls={emojiID} disabled={pending}
          onClick={openPickerFromMenu} />
        {canSend && <ActionButton icon={ArrowTurnBackwardIcon} label="Reply" onClick={() => action(() => reply(entry.id))} />}
        {canForward && <ActionButton icon={ArrowTurnForwardIcon} label="Forward message" onClick={() => action(() => setDialog("forward"))} />}
        {entry.can_edit && editAllowed && <ActionButton icon={PencilEdit02Icon} label="Edit message" onClick={() => action(() => edit(entry.id))} />}
      </div>
      <div className="message-menu-group" role="group" aria-label="Personal actions">
        <ActionButton icon={Mail01Icon} label="Mark unread" disabled={pending} onClick={() => action(() => void run(async () => {
          await api.markUnread(conversation.id, entry.id); refresh();
        }, "Conversation marked unread."))} />
        <ActionButton icon={Bookmark02Icon} label={saved ? "Remove from saved" : "Add to saved"} disabled={pending}
          onClick={() => action(() => setPersonal("saved", !saved))} />
        <ActionButton icon={TaskAdd01Icon} label="Add to-do" onClick={() => action(() => setDialog("todo"))} />
        <ActionButton icon={AlarmClockIcon} label="Add a reminder" onClick={() => action(() => setDialog("reminder"))} />
        <ActionButton icon={muted ? Notification03Icon : NotificationOff01Icon} disabled={pending}
          label={muted ? "Turn on reply notifications" : "Turn off reply notifications"}
          aria-describedby={menuID + "-notifications"} onClick={() => action(() => setPersonal("muted", !muted))} />
        <small id={menuID + "-notifications"}>Mute replies to this message. Direct mentions still appear in your inbox.</small>
      </div>
      <div className="message-menu-group" role="group" aria-label="Clipboard actions">
        <ActionButton icon={Link01Icon} label="Copy link" disabled={pending} onClick={() => action(() => copy(true))} />
        <ActionButton icon={Copy01Icon} label="Copy message" disabled={pending} onClick={() => action(() => copy(false))} />
      </div>
      {entry.can_delete && deleteAllowed && <div className="message-menu-group">
        <ActionButton icon={Delete02Icon} label="Delete message" className="message-menu-danger" disabled={pending} onClick={() => action(() => {
          if (window.confirm("Delete this message?")) void run(async () => apply(await api.change(conversation.id, entry.id, entry.action_version ?? 1)));
        })} />
      </div>}
    </div>
    {!!entry.reactions?.length && <div className="message-reactions" role="group" aria-label="Message reactions">
      {entry.reactions.map(({ emoji, count, mine }) => <button key={emoji} type="button" disabled={pending} aria-pressed={mine} onClick={() => void react(emoji, !mine)}
        aria-label={(emojiNames[emoji] ?? emoji) + ", " + count}>{emoji} {count}</button>)}
    </div>}
    {notice && <small role="status" className="message-action-status">{notice}</small>}
    {problem && !pickerOpen && <small role="alert" className="message-action-status">{problem}</small>}
    {dialog && <MessageActionDialog kind={dialog} entry={entry} existing={getPersonal(dialog === "todo" ? "todo" : "reminder")}
      destinations={destinations.filter(item => item.id !== conversation.id && item.canForwardTo)} api={api}
      close={() => setDialog(undefined)} onError={onError} done={message => {
        setDialog(undefined);
        if (message) apply(message);
        else refresh();
        setNotice(dialog === "forward" ? "Message forwarded." : dialog === "todo" ? "To-do saved." : "Reminder saved.");
      }} />}
  </>;
});

function localDateTime(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function MessageActionDialog({ kind, entry, destinations, api, close, done, onError, existing }: {
  kind: Dialog; entry: ApiMessage; destinations: Conversation[]; api: MessageAPI; existing?: PersonalItem;
  close: () => void; done: (message?: ApiMessage) => void; onError: (error: unknown) => void;
}) {
  const [destination, select] = useState("");
  const [title, setTitle] = useState(existing?.title || "Follow up on message");
  const [date, setDate] = useState(existing?.due_at ? localDateTime(new Date(existing.due_at)) : "");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const key = useRef<{ destination: string; id: string }>(undefined);
  const submitting = useRef(false);
  const dialogTitle = kind === "forward" ? "Forward message" : kind === "todo" ? "Add to-do" : "Add a reminder";

  return <Modal title={dialogTitle} close={() => { if (!submitting.current) close(); }}>
    <form className="channel-form" onSubmit={async event => {
      event.preventDefault();
      if (submitting.current) return;
      submitting.current = true;
      setBusy(true);
      setProblem("");
      try {
        if (kind === "forward") {
          if (key.current?.destination !== destination) key.current = { destination, id: crypto.randomUUID() };
          done(await api.forward(entry.conversation_id, entry.id, destination, key.current.id));
        } else {
          await api.setPersonal(entry.conversation_id, entry.id, kind, {
            title: kind === "todo" ? title.trim() : undefined,
            due_at: date ? new Date(date).toISOString() : undefined,
            completed: kind === "todo" ? existing?.completed : undefined,
          });
          done();
        }
      } catch (error) { onError(error); setProblem(messageActionError(error)); }
      finally { submitting.current = false; setBusy(false); }
    }}>
      {kind === "forward" ? <>
        <label>Destination<select data-initial-focus required value={destination} onChange={event => select(event.target.value)}>
          <option value="">Choose a conversation</option>
          {destinations.map(item => <option key={item.id} value={item.id}>{item.person ? item.name : "#" + item.name}</option>)}
        </select></label>
        {!destinations.length && <p>No other conversations are currently available for sending.</p>}
        <p>Only unrestricted public channel messages can be forwarded.</p>
      </> : <>
        {kind === "todo" && <label>Task title<input data-initial-focus value={title} onChange={event => setTitle(event.target.value)} required maxLength={180} /></label>}
        {kind === "reminder" && <div className="message-actions-inline">
          {[["In 20 minutes", 20], ["In 1 hour", 60], ["In 1 day", 1440]].map(([label, minutes]) =>
            <button type="button" className="secondary-button" key={label} onClick={() => setDate(localDateTime(new Date(Date.now() + Number(minutes) * 60_000)))}>{label}</button>)}
        </div>}
        <label>{kind === "todo" ? "Due date (optional)" : "Remind me at"}<input type="datetime-local" value={date}
          required={kind === "reminder"} onChange={event => setDate(event.target.value)} /></label>
      </>}
      {problem && <p role="alert">{problem}</p>}
      <div className="message-actions-inline"><button className="primary-button" disabled={busy || (kind === "forward" && !destination)}>{busy ? "Saving…" : kind === "forward" ? "Forward" : "Save"}</button>
        <button className="secondary-button" type="button" disabled={busy} onClick={close}>Cancel</button></div>
    </form>
  </Modal>;
}

export function MessageEditForm({ entry, save, cancel, members }: { entry: ApiMessage; save: (body: string, revision: number) => Promise<void>; cancel: () => void; members: Person[] }) {
  const [body, setBody] = useState(entry.body);
  const [revision, setRevision] = useState(entry.action_version ?? 1);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const saving = useRef(false);
  const stale = (entry.action_version ?? 1) !== revision;
  const labelID = useId();
  function focusMenuAfterClose() {
    const trigger = form.current?.closest(".message")?.querySelector<HTMLButtonElement>('.message-tools button[aria-label="More message actions"]');
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) trigger?.focus({ preventScroll: true });
    });
  }
  function discard() {
    if (saving.current) return;
    focusMenuAfterClose();
    cancel();
  }
  return <form className="message-edit" ref={form} aria-labelledby={labelID} aria-busy={busy}
    onKeyDown={event => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation(); discard();
      }
    }} onSubmit={async event => {
      event.preventDefault();
      if (saving.current || stale || !messageCanSend(body) || body === entry.body) return;
      saving.current = true;
      setBusy(true); setError("");
      const trigger = event.currentTarget.closest(".message")?.querySelector<HTMLButtonElement>('.message-tools button[aria-label="More message actions"]');
      try {
        await save(body, revision);
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) trigger?.focus({ preventScroll: true });
        });
      } catch (failure) { setError(messageActionError(failure)); }
      finally { saving.current = false; setBusy(false); }
    }}>
    <div className="rich-edit-label" id={labelID}><HugeiconsIcon icon={PencilEdit02Icon} size={16} strokeWidth={1.6} aria-hidden="true" />Edit message</div>
    <RichEditor body={body} change={setBody} label="Edit message" inputRef={input} busy={busy} members={members} autoFocus />
    {error && <p className="message-edit-error" role="alert">{error}</p>}
    {stale && <p role="status">The message changed. Your draft is still here. Review the latest text before saving.</p>}
    {stale && <button type="button" className="secondary-button" onClick={() => { setBody(entry.body); setRevision(entry.action_version ?? 1); setError(""); input.current?.focus(); }}>Load latest text</button>}
    <div className="message-edit-actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={discard}>Cancel edit</button>
      <button type="submit" className="primary-button" disabled={busy || stale || !messageCanSend(body) || body === entry.body}
        aria-label="Save edit">{busy ? "Saving…" : "Save edit"}</button>
    </div>
  </form>;
}
