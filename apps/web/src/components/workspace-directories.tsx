import { useEffect, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import UserMultiple02Icon from "@hugeicons/core-free-icons/UserMultiple02Icon";
import HashtagIcon from "@hugeicons/core-free-icons/HashtagIcon";
import LockPasswordIcon from "@hugeicons/core-free-icons/LockPasswordIcon";
import GridViewIcon from "@hugeicons/core-free-icons/GridViewIcon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import Chatting01Icon from "@hugeicons/core-free-icons/Chatting01Icon";
import CheckmarkCircle02Icon from "@hugeicons/core-free-icons/CheckmarkCircle02Icon";
import Mail01Icon from "@hugeicons/core-free-icons/Mail01Icon";
import PlusSignIcon from "@hugeicons/core-free-icons/PlusSignIcon";
import UserCircle02Icon from "@hugeicons/core-free-icons/UserCircle02Icon";
import SecurityCheckIcon from "@hugeicons/core-free-icons/SecurityCheckIcon";
import { WorkspaceAction, WorkspaceEmpty, WorkspaceLoading } from "./workspace-view-ui";
import type { ApiConversation } from "@/lib/api/models";
import { ApiError } from "@/lib/api/client";
import type { DirectoryFilters } from "@/lib/api/organization";
import type { createApiWorkspace } from "@/lib/workspace/api-adapter";
import type { Conversation, Person } from "@/lib/workspace/models";
import { Avatar } from "./ui";
import { WorkspaceStatus } from "./workspace-status";
import { LibrarySearch, WorkspacePageHeading } from "./workspace-library";

const tabs = ["People", "Channels", "User Groups", "Invitations"] as const;
type Tab = typeof tabs[number];
const tabIcons = [UserMultiple02Icon, HashtagIcon, GridViewIcon, Mail01Icon] as const;
type Adapter = ReturnType<typeof createApiWorkspace>;
type DirectoryProps = {
  adapter: Adapter; conversations: Conversation[]; canMessage: boolean; revision: number; conversationsLoading: boolean;
  create?: () => void; choose: (id: string) => void; openProfile: (id: string, source: HTMLElement) => void;
  openDM: (conversation: ApiConversation, employee: Person) => void; onError: (error: unknown) => void;
};

export function WorkspaceDirectories(props: DirectoryProps) {
  const [tab, setTab] = useState<Tab>("People");
  return <main className="workspace-page directory-page">
    <WorkspacePageHeading title="Directories" icon={UserMultiple02Icon} />
    <div className="workspace-page-scroll">
      <div className="workspace-page-content">
        <div className="directory-tabs" role="tablist" aria-label="Directories" onKeyDown={event => {
          const key = event.key;
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
          event.preventDefault();
          const index = tabs.indexOf(tab);
          const next = key === "Home" ? 0 : key === "End" ? tabs.length - 1 : (index + (key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
          setTab(tabs[next]);
          event.currentTarget.querySelectorAll("button")[next]?.focus();
        }}>
          {tabs.map((name, index) => <button type="button" key={name} role="tab" id={"directory-tab-" + index} tabIndex={tab === name ? 0 : -1}
            aria-selected={tab === name} aria-controls="directory-view" onClick={() => setTab(name)}><HugeiconsIcon icon={tabIcons[index]} size={16} aria-hidden />{name}</button>)}
        </div>
        <div role="tabpanel" id="directory-view" tabIndex={0} aria-labelledby={"directory-tab-" + tabs.indexOf(tab)}>
          {tab === "People" && <PeopleDirectory {...props} />}
          {tab === "Channels" && <ChannelsDirectory {...props} />}
          {tab === "User Groups" && <WorkspaceEmpty icon={GridViewIcon} title="User Groups are unavailable">Collaboration groups and their membership management are pending.</WorkspaceEmpty>}
          {tab === "Invitations" && <WorkspaceEmpty icon={Mail01Icon} title="Workspace invitations are unavailable">Workspace invitation records, links, and email delivery are pending.</WorkspaceEmpty>}
        </div>
      </div>
    </div>
  </main>;
}

function PeopleDirectory({ adapter, canMessage, revision, openProfile, openDM, conversations, choose, onError }: DirectoryProps) {
  const [filters, setFilters] = useState<DirectoryFilters>({ q: "", availability: "", department_id: "", office_location: "", offset: 0 });
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ filters: DirectoryFilters; revision: number; retry: number; page?: Awaited<ReturnType<Adapter["employeeDirectory"]>>; error?: unknown }>();
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState<unknown>();
  useEffect(() => {
    const request = new AbortController();
    const timer = setTimeout(() => {
      adapter.employeeDirectory(filters, request.signal).then(page => {
        if (!request.signal.aborted) setResult({ filters, revision, retry, page });
      }, error => {
        if (!request.signal.aborted) { setResult({ filters, revision, retry, error }); onError(error); }
      });
    }, 180);
    return () => { clearTimeout(timer); request.abort(); };
  }, [adapter, filters, onError, revision, retry]);
  const current = result?.filters === filters && result.revision === revision && result.retry === retry ? result : undefined;
  const options = result?.revision === revision ? result.page : undefined;
  const departments = options?.departments ?? [];
  const locations = options?.locations ?? [];
  const people = current?.page?.people;
  const existing = new Map(conversations.flatMap(channel => channel.person ? [[channel.person.id, channel.id] as const] : []));

  function filter(change: Partial<DirectoryFilters>) {
    setFilters(previous => ({ ...previous, offset: 0, ...change }));
  }

  async function message(person: Person) {
    if (busy) return;
    const conversation = existing.get(person.id);
    if (conversation) { choose(conversation); return; }
    setBusy(person.id); setProblem(undefined);
    try { openDM(await adapter.createConversation({ kind: "dm", peer_id: person.id }), person); }
    catch (error) { onError(error); setProblem(error); }
    finally { setBusy(""); }
  }

  return <>
    <div className="library-tools directory-tools people-directory-tools">
      <LibrarySearch label="Search people" value={filters.q} change={q => filter({ q })} />
      <label className="library-filter">Availability<select value={filters.availability} onChange={event => filter({ availability: event.target.value })}>
        <option value="">All</option><option value="active">Active</option><option value="away">Away</option>
      </select></label>
      <label className="library-filter">Department<select value={filters.department_id} disabled={!departments.length && !filters.department_id} onChange={event => filter({ department_id: event.target.value })}>
        <option value="">{departments.length ? "All departments" : "No departments available"}</option>{departments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        {filters.department_id && !departments.some(item => item.id === filters.department_id) && <option value={filters.department_id}>Selected department unavailable</option>}
      </select></label>
      <label className="library-filter">Location<select value={filters.office_location} disabled={!locations.length && !filters.office_location} onChange={event => filter({ office_location: event.target.value })}>
        <option value="">{locations.length ? "All locations" : "No locations available"}</option>{locations.map(location => <option key={location}>{location}</option>)}
        {filters.office_location && !locations.includes(filters.office_location) && <option value={filters.office_location}>Selected location unavailable</option>}
      </select></label>
    </div>
    {problem !== undefined && <WorkspaceStatus error={problem} />}
    {current?.error instanceof ApiError && current.error.status === 403 ? <WorkspaceEmpty icon={LockPasswordIcon} title="Employee discovery is restricted">Your current permissions do not include the People directory.</WorkspaceEmpty>
      : current?.error !== undefined ? <WorkspaceStatus error={current.error} retry={() => setRetry(value => value + 1)} />
      : !people ? <WorkspaceLoading label="Loading people" />
      : !people.length ? <WorkspaceEmpty icon={UserMultiple02Icon} title="No employees match your filters">Try another name or adjust the filters.</WorkspaceEmpty>
      : <ul className="workspace-item-list directory-card-list">{people.map(person => <li key={person.id}>
        <div className="directory-person"><Avatar person={person} /><div>
          <h2>{person.name}</h2>
          {person.organization.designation && <p>{person.organization.designation}</p>}
          <div className="workspace-item-meta"><span className="library-tag directory-availability" data-availability={person.availability}>
            {person.availability === "active" ? "Active" : person.availability === "away" ? "Away" : "Availability unavailable"}
          </span>{Boolean(person.departments?.length) && <span>{person.departments?.join(", ")}</span>}{person.organization.office_location && <span>{person.organization.office_location}</span>}</div>
          {person.organization.manager && <p className="workspace-item-meta">Reports to {person.organization.manager.display_name}</p>}
        </div></div>
        <div className="workspace-item-actions">
          <WorkspaceAction icon={UserCircle02Icon} onClick={event => openProfile(person.id, event.currentTarget)}>View profile</WorkspaceAction>
          {(canMessage || existing.has(person.id)) && <WorkspaceAction icon={Chatting01Icon} tone="primary" disabled={Boolean(busy)} onClick={() => void message(person)}>Message</WorkspaceAction>}
        </div>
      </li>)}</ul>}
    {current?.page && (filters.offset > 0 || current.page.nextOffset !== null) && <nav className="section-subnav" aria-label="Employee directory pages">
      <button type="button" className="workspace-action" disabled={filters.offset === 0} onClick={() => filter({ offset: Math.max(0, filters.offset - 40) })}>Previous</button>
      <button type="button" className="workspace-action" disabled={current.page.nextOffset === null} onClick={() => filter({ offset: current.page?.nextOffset ?? filters.offset })}>Next</button>
    </nav>}
  </>;
}

function ChannelsDirectory({ adapter, conversations, revision, create, choose, onError, conversationsLoading }: DirectoryProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState<unknown>();
  const [result, setResult] = useState<{ revision: number; retry: number; channels?: ApiConversation[]; error?: unknown }>();
  useEffect(() => {
    const request = new AbortController();
    adapter.discoverChannels(request.signal).then(channels => {
      if (!request.signal.aborted) setResult({ revision, retry, channels });
    }, error => {
      if (!request.signal.aborted) { setResult({ revision, retry, error }); onError(error); }
    });
    return () => request.abort();
  }, [adapter, onError, revision, retry]);

  const current = result?.revision === revision && result.retry === retry ? result : undefined;
  const joined = conversations.filter(channel => !channel.person);
  const joinedIds = new Set(joined.map(channel => channel.id));
  const rows = [
    ...joined.map(channel => ({ id: channel.id, name: channel.name, description: channel.description, private: channel.private,
      count: channel.memberCount, joined: true, canJoin: false })),
    ...(current?.channels ?? []).flatMap(channel => channel.kind === "channel" && !joinedIds.has(channel.id) ?
      [{ id: channel.id, name: channel.name, description: channel.description, private: channel.visibility === "private",
        count: channel.member_count, joined: false, canJoin: Boolean(channel.can_join) }] : []),
  ].filter(channel => (filter === "all" || channel.joined === (filter === "joined")) &&
     (channel.name + " " + (channel.description ?? "")).toLowerCase().includes(query.trim().toLowerCase().replace(/^#/, "")));

  async function join(id: string) {
    if (busy) return;
    setBusy(id); setProblem(undefined);
    try { await adapter.changeChannel(id, "join"); choose(id); }
    catch (error) { onError(error); setProblem(error); }
    finally { setBusy(""); }
  }

  return <>
    <div className="library-tools directory-tools">
      <LibrarySearch label="Search channels" value={query} change={setQuery} />
      <label className="library-filter">Membership<select value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="all">All</option><option value="joined">Joined</option><option value="available">Available public channels</option>
      </select></label>
      {create && <WorkspaceAction icon={PlusSignIcon} tone="primary" onClick={create}>Create channel</WorkspaceAction>}
    </div>
    {problem !== undefined && <WorkspaceStatus error={problem} />}
    {current?.error !== undefined && <WorkspaceStatus error={current.error} retry={() => setRetry(value => value + 1)} />}
    {!rows.length && (!current || conversationsLoading) ? <WorkspaceLoading label="Loading channels" />
      : !rows.length ? current?.error === undefined && <WorkspaceEmpty icon={HashtagIcon} title="No channels match your filters">Try another search or change the membership filter.</WorkspaceEmpty>
      : <ul className="workspace-item-list directory-card-list">{rows.map(channel => <li key={channel.id}>
        <div className="workspace-item-copy">
          <h2 className="directory-channel-name"><span className="directory-channel-icon"><HugeiconsIcon icon={channel.private ? LockPasswordIcon : HashtagIcon} size={19} aria-hidden /></span>{channel.name}</h2>
          {channel.description && <p>{channel.description}</p>}
          <div className="workspace-item-meta"><span>{channel.private ? "Private" : "Public"}</span><span className="library-tag" data-completed={channel.joined}>{channel.joined ? "Joined" : "Not joined"}</span>
            {channel.count !== undefined && <span>{channel.count} {channel.count === 1 ? "member" : "members"}</span>}</div>
        </div>
        <div className="workspace-item-actions">
          {channel.joined ? <WorkspaceAction icon={ArrowRight01Icon} onClick={() => choose(channel.id)}>Open channel</WorkspaceAction>
            : channel.canJoin ? <WorkspaceAction icon={CheckmarkCircle02Icon} tone="accent" disabled={Boolean(busy)} onClick={() => void join(channel.id)}>Join channel</WorkspaceAction>
              : <small>Joining is unavailable</small>}
        </div>
      </li>)}</ul>}
  </>;
}

export function WorkspaceApps({ administration }: { administration?: { checking: boolean; open: () => void } }) {
  return <main className="workspace-page"><WorkspacePageHeading title="Apps" icon={GridViewIcon} />
    <div className="workspace-page-scroll"><div className="workspace-page-content">
      {administration && <section className="section-card"><h2>Administration</h2><p>Manage workspace settings and permissions available to your account.</p>
        <WorkspaceAction icon={SecurityCheckIcon} aria-label="Workspace Administration" aria-disabled={administration.checking || undefined}
          onClick={() => { if (!administration.checking) administration.open(); }}>Workspace Administration</WorkspaceAction></section>}
      <WorkspaceEmpty icon={GridViewIcon} title="No connected apps">App connections will be available when approved provider integrations are configured.</WorkspaceEmpty>
    </div></div>
  </main>;
}

