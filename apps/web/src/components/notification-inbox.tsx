import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { NotificationSummary } from "./workspace-sections";
import { autoUpdate, computePosition, offset, shift, size } from "@floating-ui/dom";
import { HugeiconsIcon } from "@hugeicons/react";
import AlarmClockIcon from "@hugeicons/core-free-icons/AlarmClockIcon";
import ArrowTurnBackwardIcon from "@hugeicons/core-free-icons/ArrowTurnBackwardIcon";
import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
import AtSignIcon from "@hugeicons/core-free-icons/AtSignIcon";
import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import CheckmarkCircle02Icon from "@hugeicons/core-free-icons/CheckmarkCircle02Icon";
import Notification03Icon from "@hugeicons/core-free-icons/Notification03Icon";
import NotificationOff01Icon from "@hugeicons/core-free-icons/NotificationOff01Icon";
import Tick02Icon from "@hugeicons/core-free-icons/Tick02Icon";
import { createNotificationClient, type Notification, type NotificationInbox } from "@/lib/api/notifications";
import { WorkspaceAction, WorkspaceEmpty, WorkspaceLoadError, WorkspaceLoading } from "./workspace-view-ui";

const types = {
  mention: { label: "You were mentioned", icon: AtSignIcon },
  reply: { label: "Someone replied to your message", icon: ArrowTurnBackwardIcon },
  reminder: { label: "Message reminder is due", icon: AlarmClockIcon },
};

const filters = ["All", "Unread"] as const;
type InboxFilter = typeof filters[number];

export function WorkspaceNotifications({ workspace, revision, paused, timezone, openMessage, onError, trigger, onSummary }: {
  workspace: string;
  revision: string;
  paused: boolean;
  timezone: string;
  openMessage: (conversation: string, message: string) => void;
  onError: (error: unknown) => void;
  trigger?: RefObject<HTMLButtonElement | null>;
  onSummary?: (summary: NotificationSummary) => void;
}) {
  const id = useId();
  const localBell = useRef<HTMLButtonElement>(null);
  const bell = trigger ?? localBell;
  const popup = useRef<HTMLDivElement>(null);
  const api = useMemo(() => createNotificationClient(workspace), [workspace]);
  const formatter = useMemo(() => new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "short", timeZone: timezone,
  }), [timezone]);
  const [data, setData] = useState<NotificationInbox>();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<InboxFilter>("All");
  const [failed, setFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const saving = useRef(false);

  useEffect(() => { onSummary?.({ unread: data?.unread, failed }); }, [data?.unread, failed, onSummary]);

  useEffect(() => {
    const controller = new AbortController();
    api.list(controller.signal).then(
      result => { if (!controller.signal.aborted) { setData(result); setFailed(false); } },
      error => {
        if (controller.signal.aborted) return;
        setData(undefined);
        setFailed(true);
        onError(error);
      },
    );
    return () => controller.abort();
  }, [api, revision, reload, onError]);

  useEffect(() => {
    const panel = popup.current;
    const trigger = bell.current;
    if (!panel || !trigger || !open) return;
    let active = true;
    const stop = autoUpdate(trigger, panel, () => {
      const styles = getComputedStyle(panel);
      const inset = (side: string) => Number.parseFloat(styles.getPropertyValue("--notification-safe-" + side)) || 0;
      const padding = { top: 12 + inset("top"), right: 12 + inset("right"), bottom: 12 + inset("bottom"), left: 12 + inset("left") };
      void computePosition(trigger, panel, {
        strategy: "fixed",
        placement: "bottom-end",
        middleware: [offset(12), shift({ padding }), size({ padding, apply({ availableHeight, elements }) {
          if (active) elements.floating.style.setProperty("--notification-available-height", Math.max(0, availableHeight) + "px");
        } })],
      }).then(({ x, y }) => {
        if (active) Object.assign(panel.style, { left: x + "px", top: y + "px", right: "auto" });
      });
    });
    return () => { active = false; stop(); };
  }, [bell, open]);

  function close(restoreFocus: boolean) {
    popup.current?.hidePopover();
    if (restoreFocus) bell.current?.focus({ preventScroll: true });
  }

  function changeFilter(selection: InboxFilter) {
    setFilter(selection);
    popup.current?.querySelector(".notification-panel")?.scrollTo({ top: 0 });
  }

  function onFilterKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "All" : event.key === "End" ? "Unread" : filter === "All" ? "Unread" : "All";
    changeFilter(next);
    document.getElementById(id + "-" + next)?.focus();
  }

  async function read(item?: Notification, navigate = false) {
    if (saving.current) return;
    const initiator = document.activeElement;
    saving.current = true;
    setBusy(true);
    setSaveFailed(false);
    try {
      if (!item?.read_at) await api.markRead(item);
      if (item && navigate) {
        close(false);
        openMessage(item.conversation_id, item.message_id);
      } else if (item && document.activeElement === initiator) {
        const next = filter === "Unread" ? document.getElementById(id + "-Unread")
          : initiator?.closest("li")?.querySelector<HTMLButtonElement>(".notification-open");
        next?.focus({ preventScroll: true });
      }
    } catch (error) {
      setSaveFailed(true);
      onError(error);
    } finally {
      setReload(value => value + 1);
      setBusy(false);
      saving.current = false;
    }
  }

  const unread = data?.unread ?? 0;
  const items = filter === "Unread" ? data?.items.filter(item => !item.read_at) : data?.items;
  const limited = data?.items.length === 100;
  const bellLabel = paused ? "Notifications paused" : unread ? "Notifications, " + unread + " unread" : "Notifications";

  return <>
    <span className="notification-trigger">
      <button type="button" ref={bell} className="icon-button" aria-label={bellLabel} title={bellLabel}
        popoverTarget={id} aria-controls={id} aria-expanded={open} aria-haspopup="dialog">
        <HugeiconsIcon icon={paused ? NotificationOff01Icon : Notification03Icon} aria-hidden />
      </button>
      {!paused && unread > 0 && <span className="notification-count" aria-hidden="true">{unread > 9 ? "9+" : unread}</span>}
    </span>
    <div id={id} ref={popup} className="notification-inbox" popover="auto" role="dialog" aria-labelledby={id + "-heading"}
      onToggle={event => {
        const showing = event.currentTarget.matches(":popover-open");
        setOpen(showing);
        if (showing) {
          changeFilter("All");
          setSaveFailed(false);
          setReload(value => value + 1);
          document.getElementById(id + "-All")?.focus({ preventScroll: true });
        }
      }} onKeyDown={event => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          close(true);
        }
      }}>
      <header className="notification-header">
        <div className="notification-heading">
          <HugeiconsIcon icon={Notification03Icon} size={21} aria-hidden />
          <h2 id={id + "-heading"}>Notifications</h2>
          {!paused && unread > 0 && <span className="notification-total">{unread}<span className="sr-only"> unread</span></span>}
        </div>
        <button type="button" className="icon-button" aria-label="Close notifications" title="Close notifications" onClick={() => close(true)}>
          <HugeiconsIcon icon={Cancel01Icon} aria-hidden />
        </button>
      </header>
      <div className="notification-toolbar">
        <div className="notification-tabs" role="tablist" aria-label="Notification filter" onKeyDown={onFilterKey}>
          {filters.map(selection => <button key={selection} id={id + "-" + selection} type="button" role="tab"
            aria-selected={filter === selection} aria-controls={id + "-list"} tabIndex={filter === selection ? 0 : -1}
            onClick={() => changeFilter(selection)}>{selection}</button>)}
        </div>
        <WorkspaceAction icon={CheckmarkCircle02Icon} className="notification-quiet-action"
          disabled={!unread} aria-disabled={busy || !unread} onClick={() => void read()}>Mark all as read</WorkspaceAction>
      </div>
      {paused && <p className="notification-pause"><HugeiconsIcon icon={NotificationOff01Icon} size={15} aria-hidden />
        Alerts paused. Your inbox remains available.</p>}
      {saveFailed && <p className="notification-feedback" role="alert">Couldn&apos;t update this notification. Try again.</p>}
      <div className="notification-panel" id={id + "-list"} role="tabpanel" aria-labelledby={id + "-" + filter}
        aria-busy={busy} tabIndex={0}>
        {failed ? <WorkspaceLoadError message="Couldn't load notifications" retry={() => { setFailed(false); setReload(value => value + 1); }} />
          : !items ? <div className="notification-loading"><WorkspaceLoading label="Loading notifications" /></div>
          : !items.length ? filter === "Unread"
            ? <WorkspaceEmpty icon={CheckmarkCircle02Icon} title="All caught up!">
              {unread > 0 ? "No unread notifications in this recent view." : "You have no unread notifications."}
            </WorkspaceEmpty>
            : <WorkspaceEmpty icon={Notification03Icon} title="You’re all caught up">No notifications to show right now.</WorkspaceEmpty>
          : <ul className="notification-list" aria-label="Recent notifications">
            {items.map(item => <NotificationRow key={item.kind + ":" + item.id} item={item} formatter={formatter}
              busy={busy} read={read} />)}
          </ul>}
      </div>
      {limited && <p className="notification-limit">Showing the latest 100 notifications.</p>}
    </div>
  </>;
}

function NotificationRow({ item, formatter, busy, read }: {
  item: Notification;
  formatter: Intl.DateTimeFormat;
  busy: boolean;
  read: (item: Notification, navigate?: boolean) => Promise<void>;
}) {
  const { label, icon } = types[item.kind];
  const unread = !item.read_at;
  return <li className="notification-item" data-unread={unread} data-kind={item.kind}>
    <span className="notification-type" data-kind={item.kind}><HugeiconsIcon icon={icon} size={18} aria-hidden /></span>
    <div className="notification-copy">
      <h3>{label}{unread && <><span className="notification-dot" aria-hidden="true" /><span className="sr-only">Unread</span></>}</h3>
      <time dateTime={item.created_at}>{formatter.format(new Date(item.created_at))}</time>
      <div className="notification-actions">
        <WorkspaceAction icon={ArrowUpRight01Icon} className="notification-open" aria-disabled={busy}
          onClick={() => void read(item, true)}>Open message</WorkspaceAction>
        {unread && <WorkspaceAction icon={Tick02Icon} className="notification-quiet-action" aria-disabled={busy}
          aria-label={"Mark as read: " + label} onClick={() => void read(item)}>Mark as read</WorkspaceAction>}
      </div>
    </div>
  </li>;
}
