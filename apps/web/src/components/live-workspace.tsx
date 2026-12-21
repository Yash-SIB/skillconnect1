"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { createAdministration, type ChannelPolicy, type Department } from "@/lib/api/administration";
import { Administration, adminSections, RoleBadge, type AdministrationHandle } from "./administration";
import { ApiError } from "@/lib/api/client";
import { workspaceChildKey } from "@/lib/workspace/administration-form";
import type { ApiConversation, ApiMessage, ApiMessagePage, PersonalItem, SendMessageRequest, UnreadMarker } from "@/lib/api/models";
import { createApiWorkspace, displayConversation, displayMessage } from "@/lib/workspace/api-adapter";
import { appendOlder, mergeMessages, reconcileRecovery, recoverHistory } from "@/lib/workspace/history";
import type { Conversation, Person } from "@/lib/workspace/models";
import { mayRetrySend, type Resource } from "@/lib/workspace/resource";
import { prepareMessage } from "@/lib/workspace/sending";
import { createWorkspaceSocket, type SocketStatus } from "@/lib/workspace/socket";
import { ChatHeader, MessageList } from "./chat";
import { DirectMessagePicker } from "./direct-message-picker";
import { CallSurface, useCalls } from "./direct-call";
import { ChannelDirectory, ChannelMemberControls } from "./channel-tools";
import { MeetingActions, MeetingSurface, useChannelMeeting } from "./channel-meeting";
import { RichComposer } from "./rich-composer";
import { messageCanSend, messagePlainText } from "@/lib/rich-message";
import { isSocketId } from "@/lib/api/events";
import { MessageActions, MessageEditForm, messageActionError } from "./message-actions";
import { PersonalMessages } from "./message-personal";
import { EmployeeMenu } from "./employee-menu";
import { EmployeeProfilePanel, EditEmployeeStatus, type ProfileTarget } from "./employee-profile-panel";
import { EmployeeAccountSettings } from "./employee-account-settings";
import { CustomPause } from "./profile-notifications";
import { WorkspaceNotifications } from "./notification-inbox";
import { useEmployeeAccount } from "./use-employee-account";
import { MessageContent } from "./message-content";
import { Modal } from "./dialogs";
import { WorkspaceApps, WorkspaceDirectories } from "./workspace-directories";
import { WorkspaceLibrary } from "./workspace-library";
import { useWorkspaceStars } from "./use-workspace-stars";
import { NavigationRail, WorkspaceSidebar } from "./navigation";
import { workspaceSections, toolSection, type WorkspaceSection, type WorkspaceTool } from "@/lib/workspace/sections";
import { WorkspaceHome, WorkspaceMe, type NotificationSummary } from "./workspace-sections";
import { LiveWorkspaceBar } from "./live-workspace-bar";
import { Avatar, BrandMark, IconButton } from "./ui";
import { WorkspaceStatus } from "./workspace-status";

type Access =
  | { status: "configuration-pending" | "login-required" }
  | { status: "ready"; workspaceId: string; realtime: "configuration-pending" | "gateway-ready" };

export function LiveWorkspaceEntry({ access, signOut, signOutError }: { access: Access; signOut?: () => void; signOutError?: string }) {
  if (access.status === "ready") return <LiveWorkspace key={access.workspaceId + access.realtime}
    workspaceId={access.workspaceId} signOut={signOut} signOutError={signOutError} realtimeEnabled={access.realtime === "gateway-ready"} />;
  return <LiveGate loginRequired={access.status === "login-required"} />;
}

function LiveGate({ loginRequired }: { loginRequired: boolean }) {
  return (
    <main className="live-gate">
      <section className="live-gate-card" aria-labelledby="live-title">
        <BrandMark />
        <h1 id="live-title">{loginRequired ? "Sign in to SkillConnect" : "SkillConnect live workspace"}</h1>
        <p>{loginRequired ? "A current employee session is required." : "Employee sign-in is pending configuration."}</p>
        <Link href="/login">Open sign-in</Link>
      </section>
    </main>
  );
}

type Adapter = ReturnType<typeof createApiWorkspace>;
type WorkspaceSocket = ReturnType<typeof createWorkspaceSocket>;
const emptyPersonal: PersonalItem[] = [];
type LiveDraft = { body: string; parent?: string };
const noMentionMembers: Person[] = [];
const emptyPeople = new Map<string, Person>();
const narrowWorkspace = "(max-width: 920px)";
const isNarrow = () => window.matchMedia(narrowWorkspace).matches;
function watchWidth(change: () => void) {
  const query = window.matchMedia(narrowWorkspace);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}

type AdminAccess = {
  attempt: number;
  channel: string;
  capabilities: string[];
  departments: Department[];
  policy?: { id: string; value: ChannelPolicy };
};
const noCapabilities: string[] = [];
const noDepartments: Department[] = [];

const connectionLabels: Record<SocketStatus, string> = {
  connecting: "Connecting",
  connected: "Connected",
  reconnecting: "Reconnecting",
  disconnected: "Disconnected",
  failed: "Failed",
};

function LiveWorkspace({ workspaceId, realtimeEnabled, signOut, signOutError }: { workspaceId: string; realtimeEnabled: boolean; signOut?: () => void; signOutError?: string }) {
  const adapter = useMemo(() => createApiWorkspace(workspaceId), [workspaceId]);
  const [items, setItems] = useState<Resource<ApiConversation[]>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const administration = useMemo(() => createAdministration(workspaceId),[workspaceId]);
  const [adminAccess, setAdminAccess] = useState<AdminAccess>();
  const [adminOpen, setAdminOpen] = useState(false);
  const adminPanel = useRef<AdministrationHandle>(null);
  const narrow = useSyncExternalStore(watchWidth, isNarrow, () => false);
  const [conversationPermissions,setConversationPermissions] = useState<{id:string;value:string[];revision:number}>();
  const [selected, setSelected] = useState("");
  const [target, setTarget] = useState<{ conversation: string; id: string }>();
  const [personalOpen, setPersonalOpen] = useState(false);
  const [tool, setTool] = useState<WorkspaceTool | undefined>("home");
  const [accountView, setAccountView] = useState<{ type: "profile"; target?: ProfileTarget } | { type: "settings"; contact?: boolean }>();
  const [accountDialog, setAccountDialog] = useState<"status" | "pause">();
  const [profileRevision, setProfileRevision] = useState(0);
  const refreshProfiles = useCallback(() => setProfileRevision(value => value + 1), []);
  const employeeMenuTrigger = useRef<HTMLButtonElement>(null);
  const notificationTrigger = useRef<HTMLButtonElement>(null);
  const [notificationSummary, setNotificationSummary] = useState<NotificationSummary>({ failed: false });
  const profileOpener = useRef<HTMLElement | null>(null);
  const [personal, setPersonal] = useState<PersonalItem[]>();
  const [personalFailed, setPersonalFailed] = useState(false);
  const [unread, setUnread] = useState<UnreadMarker[]>([]);
  const [unreadStatus, setUnreadStatus] = useState<"loading" | "ready" | "error">("loading");
  const [messageStateRevision, setMessageStateRevision] = useState(0);
  const [now, setNow] = useState(0);
  const refreshMessageState = useCallback(() => setMessageStateRevision(value => value + 1), []);
  const [dmPicker, setDmPicker] = useState(false);
  const [channelPanel, setChannelPanel] = useState<"create" | "browse">();
  const [people, setPeople] = useState<Record<string, ReadonlyMap<string, Person>>>({});
  const [expired, setExpired] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const [dmNames, setDmNames] = useState<ReadonlyMap<string, Person>>(emptyPeople);
  const toggle = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const captureTimeline = useRef<(() => void) | null>(null);
  const [pendingSends, setPendingSends] = useState(() => new Map<string, SendMessageRequest>());
  const [drafts, setDrafts] = useState(() => new Map<string, LiveDraft>());
  const updateDraft = useCallback((id: string, change: (value: LiveDraft) => LiveDraft) => {
    setDrafts(current => {
      const next = new Map(current);
      const value = change(current.get(id) ?? { body: "" });
      if (value.body || value.parent) next.set(id, value);
      else next.delete(id);
      return next;
    });
  }, []);
  const [connection, setConnection] = useState<SocketStatus>("disconnected");
  const [socket] = useState(() => createWorkspaceSocket({ enabled: realtimeEnabled, onStatus: setConnection }));

  useEffect(() => {
    if (!expired) socket.start();
    return () => socket.stop();
  }, [socket, expired]);

  const checkSession = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.status === 401) {
      socket.stop();
      setPendingSends(new Map());
      setDrafts(new Map());
      setPeople({});
      setItems({ status: "loading" });
      setExpired(true);
    }
  }, [socket]);

  const stars = useWorkspaceStars(adapter, attempt, expired, checkSession);
  const account = useEmployeeAccount(workspaceId, connection, socket, expired, checkSession, refreshProfiles);
  const notificationControls = {
    timezone: account.profile?.timezone ?? "Asia/Kolkata", until: account.profile?.notifications.paused_until,
    now: account.now, busy: account.busy, pause: account.pause, resume: account.resume,
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const conversation = params.get("conversation");
      const id = params.get("message");
      if (isSocketId(conversation) && isSocketId(id)) {
        setTool(undefined);
        setSelected(conversation.toLowerCase());
        setTarget({ conversation: conversation.toLowerCase(), id: id.toLowerCase() });
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 15_000);
    const initial = window.setTimeout(update, 0);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, []);
  useEffect(() => socket.watchMessageState(refreshMessageState), [refreshMessageState, socket]);
  useEffect(() => {
    if (expired) return;
    const controller = new AbortController();
    const fail = (error: unknown) => { if (!controller.signal.aborted) checkSession(error); };
    adapter.actions.personal(controller.signal).then(items => {
      if (!controller.signal.aborted) { setPersonal(items); setPersonalFailed(false); }
    }, error => {
      if (!controller.signal.aborted) { setPersonal(undefined); setPersonalFailed(true); }
      fail(error);
    });
    adapter.actions.unread(controller.signal).then(markers => {
      if (!controller.signal.aborted) { setUnread(markers); setUnreadStatus("ready"); }
    }, error => { if (!controller.signal.aborted) setUnreadStatus("error"); fail(error); });
    return () => controller.abort();
  }, [adapter, attempt, checkSession, connection, expired, messageStateRevision]);
  useEffect(() => {
    if (expired) return;
    const controller = new AbortController();
    adapter.conversations(controller.signal).then(
      (value) => { if (!controller.signal.aborted) setItems({ status: "ready", value }); },
      (error) => {
        if (controller.signal.aborted) return;
        checkSession(error);
        setItems({ status: "error", error });
      },
    );
    return () => controller.abort();
  }, [adapter, attempt, checkSession, expired]);

  useEffect(() => {
    if (items.status !== "ready" || expired) return;
    const request = new AbortController();
    const directMessages = items.value.filter(item => item.kind === "dm");
    // The conversation list supplies peer IDs. Resolve display names through the
    // existing authorized members endpoint without creating a socket subscription.
    async function loadNames() {
      for (const dm of directMessages) {
        if (request.signal.aborted || dm.kind !== "dm") return;
        try {
          const peer = (await adapter.members(dm.id, request.signal)).find(member => member.id === dm.peer_id);
          if (peer && !request.signal.aborted) setDmNames(current => new Map(current).set(peer.id, peer));
        } catch (error) {
          if (!request.signal.aborted) checkSession(error);
        }
      }
    }
    void loadNames();
    return () => request.abort();
  }, [adapter, checkSession, expired, items, profileRevision]);

  const callUnauthorized = useCallback(() => checkSession(new ApiError("http", 401)), [checkSession]);
  const calls = useCalls(realtimeEnabled && !expired, callUnauthorized);
  const refreshCalls = calls.refresh;
  useEffect(() => socket.watchCalls(refreshCalls), [socket, refreshCalls]);
  useEffect(() => {
    if (connection !== "connected" || expired) return;
    const timer = setTimeout(() => { void refreshCalls(); }, 0);
    return () => clearTimeout(timer);
  }, [connection, expired, refreshCalls]);

  const rememberMembers = useCallback((id: string, members: Person[]) => {
    setPeople((previous) => ({ ...previous, [id]: new Map(members.map((member) => [member.id, member])) }));
  }, []);

  function rememberSend(id: string, input?: SendMessageRequest) {
    setPendingSends((previous) => {
      const next = new Map(previous);
      if (input) next.set(id, input);
      else next.delete(id);
      return next;
    });
  }


  const conversations = useMemo(() => items.status === "ready"
    ? items.value.map(item => displayConversation(item, people[item.id]?.size ? people[item.id] : dmNames)) : [], [dmNames, items, people]);
  const conversation = conversations.find(({ id }) => id === selected) ?? conversations[0];
  const channelId = conversation && !conversation.person ? conversation.id : "";
  const meetings = useChannelMeeting(adapter, channelId, realtimeEnabled && !expired, account.profile?.id, checkSession);
  const refreshMeeting = meetings.refresh;
  const refreshConversations = useCallback(() => setAttempt(value => value + 1), []);
  const dmBusy = calls.call?.status === "ringing" || calls.call?.status === "accepted";
  useEffect(() => socket.watchChannels(refreshConversations), [refreshConversations, socket]);
  useEffect(() => socket.watchPermissions(() => {
    setConversationPermissions(undefined);
    refreshConversations();
    void refreshCalls();
  }),[refreshCalls,refreshConversations,socket]);
  useEffect(() => socket.watchMeetings(refreshMeeting), [refreshMeeting, socket]);
  useEffect(() => {
    if ((connection !== "connected" && connection !== "failed") || expired) return;
    const timer = setTimeout(refreshConversations, 0);
    return () => clearTimeout(timer);
  }, [connection, expired, refreshConversations]);

  useEffect(() => {
    if (expired) return;
    const request = new AbortController();
    void Promise.allSettled([
      administration.capabilities(request.signal),
      administration.departments(request.signal),
      channelId ? administration.policy(channelId, request.signal) : Promise.resolve(undefined),
    ]).then(([permissions, directory, channel]) => {
      if (request.signal.aborted) return;
      for (const result of [permissions, directory, channel]) {
        if (result.status === "rejected") checkSession(result.reason);
      }
      const capabilities = permissions.status === "fulfilled" ? permissions.value : noCapabilities;
      const departments = directory.status === "fulfilled" ? directory.value : noDepartments;
      const policy = channel.status === "fulfilled" && channel.value ? { id: channelId, value: channel.value } : undefined;
      setAdminAccess({ attempt, channel: channelId, capabilities, departments, policy });
      if (!adminSections(capabilities, departments, Boolean(policy)).length) setAdminOpen(false);
    });
    return () => request.abort();
  }, [administration, attempt, channelId, checkSession, expired]);
  const selectedConversationId=conversation?.id;
  useEffect(()=>{
    if(!selectedConversationId||expired)return;
    const controller=new AbortController();
    administration.conversation(selectedConversationId,controller.signal).then(value=>{
      if(!controller.signal.aborted)setConversationPermissions({id:selectedConversationId,value,revision:attempt});
    },error=>{
      if(!controller.signal.aborted){setConversationPermissions(undefined);checkSession(error);}
    });
    return ()=>controller.abort();
  },[administration,attempt,checkSession,expired,selectedConversationId]);
  const permission=conversationPermissions && conversationPermissions.id===selectedConversationId && conversationPermissions.revision===attempt ? conversationPermissions.value : [];
  const capabilities = adminAccess?.capabilities ?? noCapabilities;
  const departments = adminAccess?.departments ?? noDepartments;
  const policy = adminAccess?.policy?.id === channelId ? adminAccess.policy : undefined;
  const checkingAdmin = adminAccess?.attempt !== attempt || adminAccess.channel !== channelId;
  const createScopes={workspace:capabilities.includes("channel.create"),departments:departments.filter(item=>item.can_create_channels)};
  const canAdmin=adminSections(capabilities,departments,Boolean(policy)).length>0;
  const showingAdmin = adminOpen && canAdmin;
  const activeSection: WorkspaceSection = showingAdmin ? "more" : accountView?.type === "settings" || (accountView?.type === "profile" && !accountView.target) ? "me" : tool ? toolSection[tool] : "chat";
  const unreadIds = new Set(unread.filter(marker => conversations.some(item => item.id === marker.conversation_id)).map(marker => marker.conversation_id));
  const dueReminders = personal?.filter(item => item.kind === "reminder" && item.available && item.due_at && now >= Date.parse(item.due_at)).length;
  const currentMeetingChannel = meetings.joined?.meeting.conversation_id;
  useEffect(() => {
    if (connection !== "connected" || expired) return;
    const timer = setTimeout(() => {
      if (channelId) void refreshMeeting(channelId);
      if (currentMeetingChannel && currentMeetingChannel !== channelId) void refreshMeeting(currentMeetingChannel);
    }, 0);
    return () => clearTimeout(timer);
  }, [channelId, connection, currentMeetingChannel, expired, refreshMeeting]);

  if (expired) return <LiveGate loginRequired />;

  function closeNavigation() {
    setMobileOpen(false);
    toggle.current?.focus();
  }

  function toggleMobile() {
    if (mobileOpen) closeNavigation();
    else {
      captureTimeline.current?.();
      setMobileOpen(true);
      requestAnimationFrame(() => closeButton.current?.focus());
    }
  }

  function leaveAdmin() {
    if (showingAdmin && adminPanel.current?.confirmLeave() === false) return false;
    setAdminOpen(false);
    return true;
  }

  function closeAdmin() {
    if (leaveAdmin()) requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('[data-section="more"]')?.focus({ preventScroll: true }));
  }

  function choose(id: string, message?: string) {
    if (!leaveAdmin()) return;
    setAccountView(undefined);
    setTool(undefined);
    setSelected(id);
    setTarget(message ? { conversation: id, id: message } : undefined);
    if (window.location.search) window.history.replaceState(window.history.state, "", window.location.pathname);
    setMobileOpen(false);
    requestAnimationFrame(() => title.current?.focus({ preventScroll: true }));
  }

  function showWorkspaceTool(next?: WorkspaceTool) {
    if (!leaveAdmin()) return;
    captureTimeline.current?.();
    setAccountView(undefined);
    setMobileOpen(false);
    setTool(next);
    if (next === "saved" || next === "todo" || next === "reminder") refreshMessageState();
    if (!next) requestAnimationFrame(() => title.current?.focus({ preventScroll: true }));
  }

  function selectSection(section: WorkspaceSection) {
    showWorkspaceTool(workspaceSections.find(item => item.id === section)?.destination);
  }

  function selectDM(dm: ApiConversation, person: Person) {
    setDmNames(current => new Map(current).set(person.id, person));
    setItems(current => ({ status: "ready", value: [
      dm, ...(current.status === "ready" ? current.value.filter(item => item.id !== dm.id) : []),
    ] }));
    setDmPicker(false);
    choose(dm.id);
    refreshConversations();
  }

  function showProfile(target?: ProfileTarget, opener?: HTMLElement) {
    if (!leaveAdmin()) return;
    if (narrow) captureTimeline.current?.();
    profileOpener.current = opener ?? employeeMenuTrigger.current;
    setMobileOpen(false);
    setAccountView(target && target.id !== account.profile?.id ? { type: "profile", target } : { type: "profile" });
  }

  function showAccountSettings(contact = false, opener?: HTMLElement) {
    if (!leaveAdmin()) return;
    captureTimeline.current?.();
    profileOpener.current = opener ?? employeeMenuTrigger.current;
    setMobileOpen(false);
    setAccountView({ type: "settings", contact });
  }

  function closeAccount() {
    setAccountView(undefined);
    requestAnimationFrame(() => {
      if (profileOpener.current?.isConnected) profileOpener.current.focus({ preventScroll: true });
      else employeeMenuTrigger.current?.focus({ preventScroll: true });
    });
  }

  function goHome() {
    selectSection("home");
  }

  return (
    <div className={'workspace live-workspace' + (mobileOpen ? " mobile-navigation-open" : "") + (desktopCollapsed ? " sidebar-collapsed" : "")} data-active-section={activeSection}>
      <LiveWorkspaceBar conversations={conversations} choose={choose} callId={calls.call?.id}
        openPersonal={() => { refreshMessageState(); setPersonalOpen(true); }}
        notifications={<WorkspaceNotifications workspace={workspaceId} trigger={notificationTrigger} onSummary={setNotificationSummary}
          revision={[attempt, messageStateRevision, connection, now].join(":")} paused={account.paused}
          timezone={notificationControls.timezone} openMessage={choose} onError={checkSession} />}
        due={account.paused ? 0 : dueReminders}
        connection={{ label: realtimeEnabled ? "Realtime " + connectionLabels[connection].toLowerCase() : "Realtime unavailable",
          active: realtimeEnabled && connection === "connected" }}
        signOutError={signOutError}
        navigation={{ expanded: mobileOpen, toggle: toggleMobile }} navigationButtonRef={toggle} />
      <NavigationRail home={goHome} sections={{ active: activeSection, select: selectSection, unread: unreadIds.size }} employeeMenu={<EmployeeMenu profile={account.profile} trigger={employeeMenuTrigger}
        notifications={notificationControls} onAvailability={value => { void account.availability(value).catch(() => {}); }}
        onStatus={() => setAccountDialog("status")} onProfile={() => showProfile()} onSettings={() => showAccountSettings()}
        onCustomPause={() => setAccountDialog("pause")} onLogout={signOut && (() => { if (leaveAdmin()) signOut(); })}
        error={account.error} retry={account.retry} />} sidebar={{
        expanded: narrow ? mobileOpen : !desktopCollapsed,
        toggle: narrow ? toggleMobile : () => setDesktopCollapsed(value => !value),
      }} />
      <WorkspaceSidebar conversations={conversations} unread={unreadIds} activeId={tool ? "" : conversation?.id ?? ""} choose={choose}
        starred={stars.ids?.flatMap(id => conversations.filter(item => item.id === id))} starError={stars.error} retryStars={stars.retry}
        liveTools={{ active: accountView?.type === "settings" || showingAdmin ? undefined : tool, select: showWorkspaceTool }}
        newDirectMessage={capabilities.includes("dm.create") ? () => setDmPicker(true) : undefined}
        channelActions={{create: createScopes.workspace || createScopes.departments.length ? () => setChannelPanel("create") : undefined,
          browse: capabilities.includes("channel.discover") ? () => setChannelPanel("browse") : undefined, inProgress: meetings.activeChannels}} live ready={items.status === "ready"}
        hidden={desktopCollapsed && !mobileOpen} mobileOpen={mobileOpen} closeMobile={closeNavigation} closeButtonRef={closeButton} />
      <div className={accountView?.type === "profile" ? "live-conversation-slot employee-profile-layout" : "live-conversation-slot"} hidden={showingAdmin}>
      <div className="employee-conversation" inert={narrow && accountView?.type === "profile"} hidden={accountView?.type === "settings"}>
      <div className="employee-conversation" hidden={Boolean(tool)}>
      {conversation ? <LiveConversation key={workspaceChildKey("conversation", conversation.id)} conversation={conversation} adapter={adapter}
        visible={!tool && !showingAdmin && accountView?.type !== "settings" && !(narrow && (mobileOpen || accountView?.type === "profile"))}
        captureScroll={captureTimeline}
        title={title} people={people[conversation.id] ?? emptyPeople}
        destinations={conversations} personal={personal ?? emptyPersonal} refreshMessageState={refreshMessageState}
        target={target?.conversation === conversation.id ? target.id : undefined}
        unread={unread.find(marker => marker.conversation_id === conversation.id)}
        rememberMembers={rememberMembers} checkSession={checkSession} pendingSend={pendingSends.get(conversation.id)}
        savedDraft={drafts.get(conversation.id)} updateDraft={updateDraft}
        permissions={permission} updateChannel={permission.includes("channel.update") ? async(name,description) => { await administration.updateChannel(conversation.id,name,description); refreshConversations(); } : undefined} archive={permission.includes("channel.archive") ? async () => { await administration.archive(conversation.id); refreshConversations(); } : undefined} rememberSend={rememberSend} calls={calls} meetingBusy={Boolean(meetings.joined) || meetings.busy}
        meetingControls={!conversation.person && <MeetingActions conversation={conversation} meetings={meetings} blocked={dmBusy} canStart={permission.includes("meeting.start")} canJoin={permission.includes("meeting.join")} />}
        star={{ selected: stars.ids?.includes(conversation.id) === true, disabled: !stars.ids || Boolean(stars.busy), toggle: () => { void stars.toggle(conversation.id); } }}
        onProfile={(id, source) => showProfile({ id, conversation: conversation.id }, source)}
        socketRead={conversationPermissions?.id === conversation.id && conversationPermissions.value.includes("read")}
        memberRevision={attempt + profileRevision} onLeave={() => { setSelected(""); refreshConversations(); }} socket={realtimeEnabled ? socket : undefined} /> :
        <main className="chat">
          {items.status === "loading" && <WorkspaceStatus loading="Loading conversations…" />}
          {items.status === "error" && <WorkspaceStatus error={items.error} retry={() => {
            setItems({ status: "loading" });
            setAttempt((value) => value + 1);
          }} />}
          {items.status === "ready" && <p className="workspace-state">You don’t belong to any conversations in this workspace yet.</p>}
        </main>}
      </div>
      {tool === "home" && <WorkspaceHome profile={account.profile} profileError={account.error} retryProfile={account.retry}
        conversations={conversations} unread={unreadIds} unreadStatus={unreadStatus} conversationsState={items.status} retryConversations={refreshConversations}
        notifications={notificationSummary} paused={account.paused} openInbox={() => notificationTrigger.current?.click()} due={dueReminders}
        personalFailed={personalFailed} retryPersonal={refreshMessageState} openReminders={() => showWorkspaceTool("reminder")} select={selectSection} choose={choose} />}
      {(tool === "saved" || tool === "todo" || tool === "reminder") && <WorkspaceLibrary key={tool} mode={tool} selectMode={showWorkspaceTool} api={adapter.actions} items={personal}
        failed={personalFailed} refresh={refreshMessageState} conversations={conversations} timezone={notificationControls.timezone} now={now} openMessage={choose} onError={checkSession} />}
      {tool === "directories" && <WorkspaceDirectories adapter={adapter} conversations={conversations} conversationsLoading={items.status === "loading"} revision={attempt + profileRevision}
        canMessage={capabilities.includes("dm.create")}
        create={createScopes.workspace || createScopes.departments.length ? () => setChannelPanel("create") : undefined}
        choose={id => { choose(id); refreshConversations(); }} openProfile={(id, source) => showProfile({ id }, source)} openDM={selectDM} onError={checkSession} />}
      {tool === "me" && <WorkspaceMe profile={account.profile} error={account.error} retry={account.retry} busy={account.busy} paused={account.paused}
        profileOpen={source => showProfile(undefined, source)} settingsOpen={source => showAccountSettings(false, source)}
        toggleAvailability={() => { if (account.profile) void account.availability(account.profile.availability === "active" ? "away" : "active").catch(() => {}); }}
        updateStatus={() => setAccountDialog("status")} signOut={signOut && (() => { if (leaveAdmin()) signOut(); })} />}
      {tool === "apps" && <WorkspaceApps administration={canAdmin ? { checking: checkingAdmin,
        open: () => { setAccountView(undefined); setMobileOpen(false); setAdminOpen(true); } } : undefined} />}
      </div>
      {accountView?.type === "profile" && <EmployeeProfilePanel own={account.profile} target={accountView.target}
        api={account.api} revision={profileRevision + attempt} now={account.now} close={closeAccount} edit={() => showAccountSettings(true)} onError={checkSession} />}
      {accountView?.type === "settings" && <EmployeeAccountSettings profile={account.profile} startContact={accountView.contact}
        api={account.api} accessRevision={attempt} canAdmin={canAdmin} capabilities={capabilities} notifications={notificationControls}
        close={closeAccount} customPause={() => setAccountDialog("pause")} save={account.save} onError={checkSession} error={account.error} />}
      </div>
      {accountDialog === "status" && account.profile && <EditEmployeeStatus profile={account.profile} save={account.save} close={() => {
        setAccountDialog(undefined);
        requestAnimationFrame(() => employeeMenuTrigger.current?.focus({ preventScroll: true }));
      }} />}
      {accountDialog === "pause" && account.profile && <CustomPause {...notificationControls} close={() => setAccountDialog(undefined)} />}
      {target && items.status === "ready" && !conversations.some(item => item.id === target.conversation) &&
        <Modal title="Message unavailable" close={() => setTarget(undefined)}><p>You cannot open this message in the current workspace.</p></Modal>}
      {personalOpen && <PersonalMessages api={adapter.actions} items={personal} failed={personalFailed} refresh={refreshMessageState}
        close={() => setPersonalOpen(false)} openMessage={(id, message) => { setPersonalOpen(false); choose(id, message); }} onError={checkSession} />}
      {channelPanel && <ChannelDirectory mode={channelPanel} adapter={adapter} createScopes={createScopes} close={() => setChannelPanel(undefined)}
        select={id => { setChannelPanel(undefined); choose(id); refreshConversations(); }} failure={checkSession} />}
      {dmPicker && <DirectMessagePicker adapter={adapter} close={() => setDmPicker(false)} failure={checkSession}
        select={selectDM} />}
      {showingAdmin && <Administration key={workspaceChildKey("administration")} ref={adminPanel} api={administration}
        capabilities={capabilities} departments={departments} conversations={conversations} policy={policy}
        checking={checkingAdmin} accessRevision={attempt} sidebarOpen={narrow && mobileOpen} close={closeAdmin}
        refresh={refreshConversations} failure={checkSession} />}
      <CallSurface calls={calls} mediaBusy={Boolean(meetings.joined) || meetings.busy} />
      <MeetingSurface meetings={meetings} adapter={adapter} failure={checkSession} />
    </div>
  );
}

function LiveConversation({ conversation, adapter, visible, captureScroll, title, people, rememberMembers, checkSession, pendingSend, rememberSend, savedDraft, updateDraft, socket, socketRead, calls, meetingBusy, meetingControls, memberRevision, onLeave, permissions, archive, updateChannel, destinations, personal, refreshMessageState, target, unread, onProfile, star }: {
  visible: boolean;
  captureScroll: React.Ref<() => void>;
  conversation: Conversation;
  adapter: Adapter;
  title: React.Ref<HTMLHeadingElement>;
  people: ReadonlyMap<string, Person>;
  rememberMembers: (id: string, members: Person[]) => void;
  checkSession: (error: unknown) => void;
  pendingSend?: SendMessageRequest;
  savedDraft?: LiveDraft;
  updateDraft: (id: string, change: (value: LiveDraft) => LiveDraft) => void;
  rememberSend: (id: string, input?: SendMessageRequest) => void;
  socket?: WorkspaceSocket;
  socketRead: boolean;
  calls: ReturnType<typeof useCalls>;
  meetingBusy: boolean;
  permissions: string[];
  archive?: () => Promise<void>;
  destinations: Conversation[];
  personal: PersonalItem[];
  refreshMessageState: () => void;
  unread?: UnreadMarker;
  target?: string;
  onProfile: (id: string, source: HTMLElement) => void;
  star: NonNullable<React.ComponentProps<typeof ChatHeader>["star"]>;
  updateChannel?: (name:string,description:string)=>Promise<void>;
  meetingControls?: React.ReactNode;
  memberRevision: number;
  onLeave: () => void;
}) {
  const { id } = conversation;
  const [history, setHistory] = useState<Resource<ApiMessagePage>>({ status: "loading" });
  const [arrivals, setArrivals] = useState<ApiMessage[]>([]);
  const [recoveryNotice, setRecoveryNotice] = useState("");
  const [members, setMembers] = useState<Resource<Person[]>>({ status: "loading" });
  const [showMembers, setShowMembers] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const draft = savedDraft?.body ?? "";
  const replyId = savedDraft?.parent;
  const mentionMembers = permissions.includes("channel.member.list") && members.status === "ready" ? members.value : noMentionMembers;
  const [editId, setEditId] = useState<string>();
  const [jumped, setJumped] = useState<{ id: string; source?: string }>();
  const [linked, setLinked] = useState<{ id: string; message?: ApiMessage; failed?: boolean }>();
  const [actionProblem, setActionProblem] = useState("");
  const [changes, setChanges] = useState(() => new Map<string, ApiMessage>());
  const targetSelection = useMemo(() => jumped && jumped.source === target ? jumped : target ? { id: target } : undefined, [jumped, target]);
  const apply = useCallback((message: ApiMessage) => {
    if (message.conversation_id !== id) return;
    setChanges(current => {
      const previous = current.get(message.id);
      if ((previous?.action_version ?? 0) > (message.action_version ?? 0)) return current;
      return new Map(current).set(message.id, message);
    });
  }, [id]);
  const replyTo = useCallback((message: string) => {
    updateDraft(id, current => ({ ...current, parent: message }));
    composer.current?.focus();
  }, [id, updateDraft]);
  const [sending, setSending] = useState(false);
  const [sentId, setSentId] = useState<string>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<{ error: unknown }>();
  const [sendError, setSendError] = useState<{ error: unknown }>();
  const controller = useRef<AbortController>(null);
  const composer = useRef<HTMLElement>(null);
  const sendingNow = useRef(false);
  const pagingNow = useRef(false);
  const restBoundary = useRef<string>(undefined);

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    const rejected = (error: unknown, report: (error: unknown) => void) => {
      if (request.signal.aborted) return;
      checkSession(error);
      report(error);
    };
    adapter.history(id, {}, request.signal).then(
      (value) => { if (!request.signal.aborted) setHistory({ status: "ready", value }); },
      (error) => rejected(error, (failure) => setHistory({ status: "error", error: failure })),
    );
    return () => request.abort();
  }, [adapter, attempt, checkSession, id]);

  const refreshMembers = useCallback(async (signal?: AbortSignal) => {
    try {
      const value = await adapter.members(id, signal);
      if (signal?.aborted) return;
      setMembers({ status: "ready", value });
      rememberMembers(id, value);
    } catch (failure) {
      if (signal?.aborted) return;
      checkSession(failure);
      setMembers({ status: "error", error: failure });
    }
  }, [adapter, checkSession, id, rememberMembers]);

  useEffect(() => {
    const request = new AbortController();
    const timer = setTimeout(() => { void refreshMembers(request.signal); }, 0);
    return () => { clearTimeout(timer); request.abort(); };
  }, [attempt, memberRevision, refreshMembers]);

  const page = history.status === "ready" && permissions.includes("read") ? history.value : undefined;
  const boundary = page?.messages.at(-1)?.id;
  const ready = page !== undefined;
  // Retain the subscription during ordinary refetches. The socket enforces read
  // access itself, and a permission invalidation clears socketRead immediately.
  const subscriptionReady = history.status === "ready" && socketRead;

  useEffect(() => {
    restBoundary.current = boundary;
  }, [boundary]);

  useEffect(() => {
    if (!socket || !subscriptionReady) return;
    let recovery: AbortController | undefined;
    const updates = new AbortController();
    const pending = new Map<string, number>();
    const refreshMessage = (message: string, version: number) => {
      if ((pending.get(message) ?? 0) >= version) return;
      pending.set(message, version);
      adapter.actions.get(id, message, updates.signal).then(entry => {
        if (!updates.signal.aborted) apply(entry);
      }, error => { if (!updates.signal.aborted) checkSession(error); }).finally(() => {
        if (pending.get(message) === version) pending.delete(message);
      });
    };
    const unsubscribe = socket.subscribe({
      id,
      message(entry) {
        if (entry.conversation_id !== id) return;
        setArrivals(current => mergeMessages(current, [entry]));
        refreshMessage(entry.id, entry.action_version ?? 1);
      },
      changed: refreshMessage,
      rejected() {
        setRecoveryNotice("Live updates are unavailable for this conversation.");
      },
      subscribed() {
        recovery?.abort();
        const request = new AbortController();
        recovery = request;
        setRecoveryNotice("Checking for missed messages…");
        recoverHistory((cursor, signal) => adapter.history(id, { cursor, limit: 100 }, signal), restBoundary.current, request.signal)
          .then((result) => {
            if (request.signal.aborted) return;
            setHistory((current) => current.status === "ready" ? { status: "ready", value: reconcileRecovery(current.value, result) } : current);
            setRecoveryNotice(result.coverage === "incomplete" ? "History may have gaps. Reload to browse from the newest page." : "");
          }, (error) => {
            if (request.signal.aborted) return;
            checkSession(error);
            if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
              setHistory({ status: "error", error });
              setArrivals([]);
            } else setRecoveryNotice("Could not check for missed messages. Reload to try again.");
          });
      },
    });
    return () => {
      recovery?.abort();
      updates.abort();
      unsubscribe();
    };
  }, [adapter, apply, checkSession, id, socket, subscriptionReady]);

  const entries = useMemo(() => mergeMessages(page?.messages ?? [], arrivals).map(entry => {
    const change = changes.get(entry.id);
    return change && (change.action_version ?? 0) >= (entry.action_version ?? 0) ? change : entry;
  }), [arrivals, changes, page]);
  const byId = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries]);
  const messages = useMemo(() => entries.map(entry => displayMessage(entry, people)).reverse(), [entries, people]);
  const targetLoaded = Boolean(targetSelection && byId.has(targetSelection.id));
  useEffect(() => {
    if (!ready || !targetSelection || targetLoaded) return;
    const request = new AbortController();
    const targetId = targetSelection.id;
    adapter.actions.get(id, targetId, request.signal).then(message => {
      if (!request.signal.aborted) setLinked({ id: targetId, message });
    }, error => {
      if (!request.signal.aborted) { checkSession(error); setLinked({ id: targetId, failed: true }); }
    });
    return () => request.abort();
  }, [adapter, checkSession, id, memberRevision, ready, targetLoaded, targetSelection]);

  function reload() {
    setHistory({ status: "loading" });
    setMembers({ status: "loading" });
    setOlderError(undefined);
    setRecoveryNotice("");
    setChanges(new Map());
    setArrivals([]);
    setAttempt((value) => value + 1);
  }

  async function loadOlder() {
    const signal = controller.current?.signal;
    if (!signal || !page?.next_cursor || pagingNow.current) return;
    pagingNow.current = true;
    setLoadingOlder(true);
    setOlderError(undefined);
    try {
      const older = await adapter.history(id, { cursor: page.next_cursor }, signal);
      if (!signal.aborted) setHistory((current) => current.status === "ready" && current.value.next_cursor === page.next_cursor
        ? { status: "ready", value: appendOlder(current.value, older) } : current);
    } catch (error) {
      if (signal.aborted) return;
      checkSession(error);
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
        setHistory({ status: "error", error });
        setArrivals([]);
      } else setOlderError({ error });
    } finally {
      pagingNow.current = false;
      setLoadingOlder(false);
    }
  }

  async function send() {
    const signal = controller.current?.signal;
    if (!signal || !page || !permissions.includes("send") || !messageCanSend(draft) || sendingNow.current) return;
    sendingNow.current = true;
    setSending(true);
    setSendError(undefined);
    try {
      const input = prepareMessage(draft, pendingSend, undefined, replyId);
      rememberSend(id, input);
      const message = await adapter.send(id, input, signal);
      if (signal.aborted) return;
      rememberSend(id);
      updateDraft(id, current => current.body === input.body && current.parent === input.parent_message_id ? { body: "" } : current);
      if (message.conversation_id === id) {
        apply(message);
        setSentId(message.id);
        setArrivals((current) => mergeMessages(current, [message]));
      }
      requestAnimationFrame(() => composer.current?.focus());
    } catch (error) {
      if (signal.aborted) return;
      checkSession(error);
      // Keep the key after a conflict too, so another click cannot silently create a duplicate.
      setSendError({ error });
    } finally {
      sendingNow.current = false;
      setSending(false);
    }
  }

  return (
    <main className="chat">
      <ChatHeader conversation={conversation} titleRef={title} star={star} openProfile={conversation.person ? source => onProfile(conversation.person!.id, source) : undefined} showMembers={permissions.includes("channel.member.list") ? () => setShowMembers(true) : undefined} memberCount={!conversation.person && members.status === "ready" ? members.value.length : undefined} callControls={conversation.person ? calls.ready && permissions.includes("call.start") && <div className="chat-call-controls" role="group" aria-label="Direct message calls">
        <IconButton icon="phone" label="Start voice call" disabled={meetingBusy} onClick={() => calls.start(id,"voice")} />
        <IconButton icon="video" label="Start video call" disabled={meetingBusy} onClick={() => calls.start(id,"video")} />
      </div> : meetingControls} />
      {history.status === "loading" && <WorkspaceStatus loading="Loading message history…" />}
      {history.status === "error" && <WorkspaceStatus error={history.error} retry={reload} />}
      {page && <>
        <MessageList conversation={conversation} messages={messages} live visible={visible} captureScroll={captureScroll} showBeginning={!page.next_cursor} sentId={sentId}
          target={targetSelection} openProfile={onProfile} jump={messageId => setJumped({ id: messageId, source: target })} unreadId={unread?.message_id}
          actions={message => {
            const entry = byId.get(message.id);
            return entry ? <MessageActions entry={entry} api={adapter.actions} conversation={conversation}
              destinations={destinations} personal={personal} canSend={permissions.includes("send")}
              editAllowed={permissions.includes("message.edit_own")} deleteAllowed={permissions.includes("message.delete_own")} apply={apply}
              refresh={refreshMessageState} reply={replyTo} edit={setEditId} onError={checkSession} /> : null;
          }}
          edit={message => {
            const entry = byId.get(message.id);
            return entry?.can_edit && permissions.includes("message.edit_own") && editId === message.id ? <MessageEditForm entry={entry} members={mentionMembers} key={entry.id} cancel={() => setEditId(undefined)}
              save={async (body, version) => {
                try {
                  apply(await adapter.actions.change(id, entry.id, version, body));
                  setEditId(undefined);
                } catch (error) {
                  checkSession(error);
                  if (error instanceof ApiError && error.status === 409) {
                    await adapter.actions.get(id, entry.id).then(apply, checkSession);
                  }
                  throw error;
                }
              }} /> : null;
          }} historyControl={<>
          {targetSelection && !targetLoaded && <div className="workspace-state message-linked">
            {linked?.id !== targetSelection.id ? <p role="status">Loading linked message…</p> : linked.failed || !linked.message
              ? <p role="status">This message is unavailable.</p>
              : <><strong>Linked message outside the loaded history</strong>
                {(() => {
                  const message = changes.get(linked.id) ?? linked.message;
                  return message.deleted_at ? <p>Message deleted</p> : <MessageContent text={message.body} />;
                })()}</>}
          </div>}
          {unread && <button className="history-button" type="button" onClick={() => {
            setActionProblem("");
            void adapter.actions.markUnread(id, unread.message_id, unread.version).then(refreshMessageState, error => {
              checkSession(error); setActionProblem(messageActionError(error));
            });
          }}>Mark conversation read</button>}
          {actionProblem && <p role="alert">{actionProblem}</p>}
          {recoveryNotice && <div className="workspace-state" role="status">
            <p>{recoveryNotice}</p>
            {!recoveryNotice.startsWith("Checking") && <button className="primary-button" type="button" onClick={reload}>Reload history</button>}
          </div>}
          {olderError ? <WorkspaceStatus error={olderError.error} retry={() => { void loadOlder(); }} /> :
            page.next_cursor && <button className="history-button" type="button" disabled={loadingOlder} onClick={() => { void loadOlder(); }}>{loadingOlder ? "Loading earlier messages…" : "Load earlier messages"}</button>
          }
        </>} />
        <div>
          {sendError && <WorkspaceStatus error={sendError.error} retry={mayRetrySend(sendError.error) && !sending && messageCanSend(draft)
            ? () => { void send(); } : undefined} />}
          {replyId && permissions.includes("send") && <div className="reply-composer-context">
            <span><strong>Replying to {messages.find(message => message.id === replyId)?.author.name ?? "a message"}</strong><small>
              {byId.get(replyId)?.deleted_at ? "Message deleted" : messagePlainText(byId.get(replyId)?.body ?? "").slice(0, 120)}
            </small></span><IconButton icon="close" label="Cancel reply" disabled={sending} onClick={() => updateDraft(id, current => ({ body: current.body }))} />
          </div>}
          {permissions.includes("send") ? <RichComposer conversation={conversation} body={draft} change={body => updateDraft(id, current => ({ ...current, body }))} send={() => { void send(); }} busy={sending} members={mentionMembers} inputRef={composer} /> : <p className="workspace-state">Read-only conversation</p>}
        </div>
      </>}
      {showMembers && permissions.includes("channel.member.list") && <Modal title="Conversation members" close={() => setShowMembers(false)}>
        {members.status === "loading" && <WorkspaceStatus loading="Loading members…" />}
        {members.status === "error" && <WorkspaceStatus error={members.error} retry={reload} />}
        {members.status === "ready" && (members.value.length ?
          <ul className="conversation-members">{members.value.map((person) => <li key={person.id}><button type="button" className="employee-member-link" onClick={event => { setShowMembers(false); onProfile(person.id, event.currentTarget); }}><Avatar person={person} />{person.name}</button>{person.roles?.slice(0,1).map(role=><RoleBadge key={role.name} {...role} />)}</li>)}</ul> :
          <p>No active members to display.</p>)}
        {!conversation.person && <ChannelMemberControls id={id} members={members.status === "ready" ? members.value : []}
          adapter={adapter} changed={refreshMembers} left={onLeave} failure={checkSession} archive={archive} updateChannel={updateChannel} channel={conversation} />}
      </Modal>}
    </main>
  );
}
