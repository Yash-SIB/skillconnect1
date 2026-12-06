import { HugeiconsIcon } from "@hugeicons/react";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import RefreshIcon from "@hugeicons/core-free-icons/RefreshIcon";
import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import Bookmark02Icon from "@hugeicons/core-free-icons/Bookmark02Icon";
import Chatting01Icon from "@hugeicons/core-free-icons/Chatting01Icon";
import GridViewIcon from "@hugeicons/core-free-icons/GridViewIcon";
import HashtagIcon from "@hugeicons/core-free-icons/HashtagIcon";
import LockPasswordIcon from "@hugeicons/core-free-icons/LockPasswordIcon";
import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import StarIcon from "@hugeicons/core-free-icons/StarIcon";
import Task01Icon from "@hugeicons/core-free-icons/Task01Icon";
import UserMultiple02Icon from "@hugeicons/core-free-icons/UserMultiple02Icon";
import { useId, useState, type ReactNode } from "react";
import { setupTasks, type Conversation, type Panel, type Person, type Task } from "@/lib/workspace/models";
import { appIds, AppIcon, demoApps } from "./apps";
import { Icon, type IconName } from "./icon";
import { Avatar, BrandMark, IconButton } from "./ui";

type OpenPanel = (panel: Panel) => void;

type AdminNavigation = { active: boolean; checking: boolean; open: () => void };

function AdminRailButton({ active, checking, open }: AdminNavigation) {
  const hintId = useId();
  const [hint, setHint] = useState<{ top: number; left: number }>();
  function show(button: HTMLButtonElement) {
    const bounds = button.getBoundingClientRect();
    setHint({ top: bounds.top, left: bounds.right + 8 });
  }
  return <>
    <button type="button" className={active ? "rail-link rail-active" : "rail-link"} aria-label="Workspace Administration"
      aria-describedby={hintId} aria-controls={active ? "workspace-administration" : undefined} aria-current={active ? "page" : undefined} aria-disabled={checking || undefined}
      onFocus={event => show(event.currentTarget)} onBlur={() => setHint(undefined)}
      onPointerEnter={event => { if (event.pointerType !== "touch") show(event.currentTarget); }}
      onPointerLeave={event => { if (event.currentTarget !== document.activeElement) setHint(undefined); }}
      onKeyDown={event => { if (event.key === "Escape") setHint(undefined); }}
      onClick={() => { if (!checking) { setHint(undefined); open(); } }}>
      <span className="rail-link-icon"><Icon name="shield" /></span><span className="rail-link-label">Admin</span>
    </button>
    <span id={hintId} role="tooltip" className="rail-tooltip" hidden={!hint} style={hint}>Workspace Administration</span>
  </>;
}

export function NavigationRail({ profile, open, home, sidebar, administration, employeeMenu }: {
  profile?: Person; open?: OpenPanel; home: () => void;
  sidebar?: { expanded: boolean; toggle: () => void }; administration?: AdminNavigation; employeeMenu?: ReactNode;
}) {
  const links: { icon: IconName; label: string; action: () => void }[] = [
    { icon: "home", label: "Home", action: home },
    { icon: "files", label: "Files", action: () => open?.("files") },
    { icon: "grid", label: "Apps & Tools", action: () => open?.("apps") },
  ];
  return (
    <nav className="rail" aria-label="Primary">
      <button type="button" className="workspace-mark" aria-label="Skillinabox workspace" onClick={home}><BrandMark /></button>
      {links.filter(({ icon }) => icon === "home" || open).map(({ icon, label, action }) => (
        <button key={icon} type="button" className={`rail-link ${icon === "home" && !administration?.active ? "rail-active" : ""}`} onClick={action}>
          <span className="rail-link-icon"><Icon name={icon} /></span><span className="rail-link-label">{label}</span>
        </button>
      ))}
      {sidebar && <button type="button" className="rail-link rail-sidebar" aria-expanded={sidebar.expanded} aria-controls="workspace-sidebar" onClick={sidebar.toggle}>
        <span className="rail-link-icon"><Icon name="menu" /></span><span className="rail-link-label">Sidebar</span>
      </button>}
      {administration && <AdminRailButton {...administration} />}
      {employeeMenu && <div className="rail-bottom">{employeeMenu}</div>}
      {open && profile && <div className="rail-bottom">
        <IconButton icon="plus" label="Add workspace" className="add-workspace" onClick={() => open("workspace")} />
        <button type="button" className="profile-button" onClick={() => open("profile")} aria-label="Profile settings"><Avatar person={profile} status /></button>
      </div>}
    </nav>
  );
}

function Section({ title, icon, action, actionLabel, children, collapsible, sectionIcon }: { title: string; icon: IconName; action?: () => void; actionLabel?: string; collapsible?: boolean; sectionIcon?: React.ComponentProps<typeof HugeiconsIcon>["icon"]; children: React.ReactNode }) {
  if (collapsible) return <div className="side-group-container"><details className="side-section side-group" open>
    <summary>{sectionIcon ? <HugeiconsIcon icon={sectionIcon} size={17} aria-hidden /> : <Icon name={icon} />}<span>{title}</span><HugeiconsIcon icon={ArrowRight01Icon} className="side-group-chevron" size={15} aria-hidden /></summary>
    <div className="side-group-items">{children}</div>
  </details>
    {action && actionLabel && <button type="button" className="icon-button side-group-action" title={actionLabel} aria-label={actionLabel} onClick={action}><HugeiconsIcon icon={PlusSignIcon} size={16} aria-hidden /></button>}
  </div>;
  return (
    <section className="side-section">
      <h2><Icon name={icon} /><span>{title}</span>{action && actionLabel && <IconButton icon="plus" label={actionLabel} onClick={action} />}</h2>
      {children}
    </section>
  );
}

function ConversationRow({ conversation, active, choose, presence, meeting, unread, starred }: { conversation: Conversation; active: boolean; presence: boolean; meeting?: boolean; unread?: boolean; starred?: boolean; choose: (id: string) => void }) {
  return (
    <button type="button" className={`side-row conversation-row ${active ? "selected" : ""}`} aria-current={active ? "page" : undefined} data-unread={unread || undefined} onClick={() => choose(conversation.id)}>
      {conversation.person ? <Avatar person={conversation.person} status={presence} /> : presence ? <Icon name={conversation.private ? "lock" : "hash"} /> : <HugeiconsIcon icon={conversation.private ? LockPasswordIcon : HashtagIcon} size={17} aria-hidden />}
      <span className="side-conversation-name">{conversation.name}</span>
      {unread && <span className="side-unread"><span className="sr-only"> Unread</span></span>}
      {meeting && <span className="sidebar-meeting" title="Meeting in progress"><Icon name="video" /><span className="sr-only">Meeting in progress</span></span>}
      {starred && <HugeiconsIcon icon={StarIcon} className="sidebar-star-mark" size={14} aria-hidden />}
    </button>
  );
}

export function SetupChecklist({ done, open, focusComposer }: { done: Task[]; open: OpenPanel; focusComposer: () => void }) {
  const taskActions = {
    channel: () => open("channel"),
    invite: () => open("invite"),
    message: focusComposer,
    profile: () => open("profile"),
  };

  return (
    <details className="checklist" open>
      <summary><span className="checklist-icon"><Icon name="spark" /></span><span>Setup checklist<small>{done.length} of 4 complete</small></span><Icon name="chevron" className="checklist-chevron" /></summary>
      <progress value={done.length} max={4} aria-label="Setup progress" />
      <ul>
        {(Object.keys(setupTasks) as Task[]).map((task) => (
          <li key={task}>
            <button type="button" className={done.includes(task) ? "task-complete" : ""} onClick={taskActions[task]}>
              <span className="task-circle" aria-hidden="true">{done.includes(task) && <Icon name="check" />}</span>{setupTasks[task]}
              {done.includes(task) && <span className="sr-only"> (complete)</span>}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

export type WorkspaceTool = "saved" | "todo" | "directories" | "apps";
const workspaceLinks = [
  { id: "saved", label: "Saved", icon: Bookmark02Icon },
  { id: "todo", label: "To-dos", icon: Task01Icon },
  { id: "directories", label: "Directories", icon: UserMultiple02Icon },
] as const;

export function WorkspaceSidebar({ conversations, activeId, choose, open, done, focusComposer, mobileOpen, closeMobile, closeButtonRef, homeId, live, hidden, ready, channelActions, newDirectMessage, unread, starred, starError, retryStars, liveTools }: {
  conversations: Conversation[]; activeId: string; choose: (id: string) => void; open?: OpenPanel; done?: Task[];
  focusComposer?: () => void; mobileOpen: boolean; closeMobile: () => void; closeButtonRef: React.Ref<HTMLButtonElement>; homeId?: string; live?: boolean; hidden?: boolean; ready?: boolean;
  newDirectMessage?: () => void;
  unread?: ReadonlySet<string>;
  starred?: Conversation[];
  starError?: string;
  retryStars?: () => void;
  liveTools?: { active?: WorkspaceTool; select: (tool: WorkspaceTool) => void };
  channelActions?: { create?: () => void; browse?: () => void; inProgress: string[] };
}) {
  const channels = conversations.filter(conversation => !conversation.person);
  const directMessages = conversations.filter(conversation => conversation.person);
  const renderRow = (conversation: Conversation, starred = false) => <ConversationRow key={conversation.id} conversation={conversation} active={conversation.id === activeId} choose={choose} presence={!live} starred={starred} unread={unread?.has(conversation.id)} meeting={channelActions?.inProgress.includes(conversation.id)} />;
  return (
    <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`} id="workspace-sidebar" hidden={hidden} aria-label="Workspace navigation" onKeyDown={(event) => {
      if (mobileOpen && event.key === "Escape") closeMobile();
    }}>
      <div className="sidebar-header">
        {open ? <button className="workspace-title" type="button" onClick={() => open("workspace")}><span>Skillinabox<small>Team workspace</small></span><Icon name="chevron" /></button> :
          <div className="workspace-title"><span>Skillinabox<small>Team workspace</small></span></div>}
        {open && <IconButton icon="pen" label="New direct message" className="desktop-compose" onClick={() => open("dm")} />}
        <IconButton ref={closeButtonRef} icon="close" label="Close navigation" className="mobile-close" onClick={closeMobile} />
      </div>
      <nav className={live ? "sidebar-scroll live-sidebar-scroll" : "sidebar-scroll"} aria-label="Workspace sections" tabIndex={live ? 0 : undefined}>
        {liveTools && <>
          <div className="workspace-shortcuts">{workspaceLinks.map(({ id, label, icon }) => <button key={id} type="button"
            className="side-row workspace-shortcut" aria-current={liveTools.active === id ? "page" : undefined} onClick={() => liveTools.select(id)}>
            <HugeiconsIcon icon={icon} size={18} aria-hidden />{label}
          </button>)}</div>
          <hr className="workspace-sidebar-divider" />
          <Section title="Starred" icon="star" sectionIcon={StarIcon} collapsible>
            {starError && <div className="sidebar-star-state" role="alert">{starError} <button type="button" className="workspace-action" onClick={retryStars}><HugeiconsIcon icon={RefreshIcon} size={14} aria-hidden />Retry</button></div>}
            {starred && ready ? starred.length ? starred.map(conversation => renderRow(conversation, true))
              : !starError && <div className="sidebar-star-state"><HugeiconsIcon icon={StarIcon} size={18} aria-hidden /><div><strong>No starred conversations</strong><p>Star a channel or DM to keep it here.</p></div></div>
              : !starError && <div className="sidebar-star-loading" role="status" aria-label="Loading starred conversations"><i /><i /></div>}
          </Section>
        </>}
        <Section title="Channels" icon="hash" sectionIcon={live ? HashtagIcon : undefined} collapsible={live} action={open && (() => open("channel"))} actionLabel="Create channel">
          {channels.map(conversation => renderRow(conversation))}
          {live && ready && !channels.length && <p className="side-empty">No channels</p>}
          {channelActions && <>
            {channelActions.create && <button type="button" className="side-row side-action" onClick={channelActions.create}><HugeiconsIcon icon={PlusSignIcon} size={16} aria-hidden /><span className="side-conversation-name">Create channel</span></button>}
            {channelActions.browse && <button type="button" className="side-row side-action" onClick={channelActions.browse}><HugeiconsIcon icon={Search01Icon} size={16} aria-hidden /><span className="side-conversation-name">Browse public channels</span></button>}
          </>}
          {open && <button type="button" className="side-row side-action" onClick={() => open("channel")}><Icon name="plus" />Add channel</button>}
        </Section>
        <Section title="Direct messages" icon="users" sectionIcon={live ? Chatting01Icon : undefined} collapsible={live} action={newDirectMessage} actionLabel="New direct message">
          {directMessages.map(conversation => renderRow(conversation))}
          {live && ready && !directMessages.length && <p className="side-empty">No direct messages</p>}
          {open && <>
            <button type="button" className="side-row side-action" onClick={() => open("dm")}><Icon name="plus" />New direct message</button>
            <button type="button" className="side-row side-action" onClick={() => open("invite")}><Icon name="userPlus" />Invite people</button>
          </>}
        </Section>
        {open && <Section title="Apps" icon="grid">
          {appIds.map((app) => (
            <button key={app} type="button" className="side-row" aria-haspopup="dialog" onClick={() => open(app)}><AppIcon app={app} />{demoApps[app].name}</button>
          ))}
          <button type="button" className="side-row side-action" aria-haspopup="dialog" onClick={() => open("apps")}><Icon name="plus" />Connect apps</button>
        </Section>}
        {liveTools && <Section title="Apps" icon="grid" sectionIcon={GridViewIcon} collapsible>
          <button type="button" className="side-row side-action" aria-current={liveTools.active === "apps" ? "page" : undefined} onClick={() => liveTools.select("apps")}>
            <HugeiconsIcon icon={PlusSignIcon} size={17} aria-hidden /><span className="side-conversation-name">Connect apps</span>
          </button>
        </Section>}
        {homeId && <button className="mobile-home side-row" type="button" onClick={() => choose(homeId)}><Icon name="home" />Workspace home</button>}
      </nav>
      {open && done && focusComposer && <div className="sidebar-footer"><SetupChecklist done={done} open={open} focusComposer={focusComposer} /></div>}
    </aside>
  );
}
