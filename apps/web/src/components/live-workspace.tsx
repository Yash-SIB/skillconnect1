"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { createAdministration, type ChannelPolicy, type Department } from "@/lib/api/administration";
import { Administration, adminSections, RoleBadge, type AdministrationHandle } from "./administration";
import { ApiError } from "@/lib/api/client";
import { workspaceChildKey } from "@/lib/workspace/administration-form";
import type { ApiConversation, ApiMessage, ApiMessagePage, SendMessageRequest } from "@/lib/api/models";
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
import { MessageComposer } from "./composer";
import { Modal } from "./dialogs";
import { NavigationRail, WorkspaceSidebar } from "./navigation";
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
  const [conversationPermissions,setConversationPermissions] = useState<{id:string;value:string[]}>();
  const [selected, setSelected] = useState("");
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
  const [pendingSends, setPendingSends] = useState(() => new Map<string, SendMessageRequest>());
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
      setPeople({});
      setItems({ status: "loading" });
      setExpired(true);
    }
  }, [socket]);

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
  }, [adapter, checkSession, expired, items]);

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


  const conversations = items.status === "ready" ? items.value.map((item) => displayConversation(item, people[item.id]?.size ? people[item.id] : dmNames)) : [];
  const conversation = conversations.find(({ id }) => id === selected) ?? conversations[0];
  const channelId = conversation && !conversation.person ? conversation.id : "";
  const meetings = useChannelMeeting(adapter, channelId, realtimeEnabled && !expired, checkSession);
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
      if(!controller.signal.aborted)setConversationPermissions({id:selectedConversationId,value});
    },error=>{
      if(!controller.signal.aborted){setConversationPermissions(undefined);checkSession(error);}
    });
    return ()=>controller.abort();
  },[administration,attempt,checkSession,expired,selectedConversationId]);
  const permission=conversationPermissions && conversationPermissions.id===selectedConversationId ? conversationPermissions.value : [];
  const capabilities = adminAccess?.capabilities ?? noCapabilities;
  const departments = adminAccess?.departments ?? noDepartments;
  const policy = adminAccess?.policy?.id === channelId ? adminAccess.policy : undefined;
  const checkingAdmin = adminAccess?.attempt !== attempt || adminAccess.channel !== channelId;
  const createScopes={workspace:capabilities.includes("channel.create"),departments:departments.filter(item=>item.can_create_channels)};
  const canAdmin=adminSections(capabilities,departments,Boolean(policy)).length>0;
  const showingAdmin = adminOpen && canAdmin;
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
    if (leaveAdmin()) requestAnimationFrame(() => title.current?.focus({ preventScroll: true }));
  }

  function choose(id: string) {
    if (!leaveAdmin()) return;
    setSelected(id);
    setMobileOpen(false);
    requestAnimationFrame(() => title.current?.focus({ preventScroll: true }));
  }

  function goHome() {
    const home = conversations.find(item => !item.person && item.name === "general")
      ?? conversations.find(item => !item.person) ?? conversations[0];
    if (home) choose(home.id);
    else closeAdmin();
  }

  return (
    <div className={'workspace live-workspace' + (mobileOpen ? " mobile-navigation-open" : "") + (desktopCollapsed ? " sidebar-collapsed" : "")}>
      <LiveWorkspaceBar conversations={conversations} choose={choose} callId={calls.call?.id}
        connection={{ label: realtimeEnabled ? "Realtime " + connectionLabels[connection].toLowerCase() : "Realtime unavailable",
          active: realtimeEnabled && connection === "connected" }}
        signOut={signOut && (() => { if (leaveAdmin()) signOut(); })} signOutError={signOutError}
        navigation={{ expanded: mobileOpen, toggle: toggleMobile }} navigationButtonRef={toggle} />
      <NavigationRail home={goHome} sidebar={{
        expanded: narrow ? mobileOpen : !desktopCollapsed,
        toggle: narrow ? toggleMobile : () => setDesktopCollapsed(value => !value),
      }} administration={canAdmin ? { active: showingAdmin, checking: checkingAdmin,
        open: () => { setMobileOpen(false); setAdminOpen(true); } } : undefined} />
      <WorkspaceSidebar conversations={conversations} activeId={conversation?.id ?? ""} choose={choose}
        newDirectMessage={capabilities.includes("dm.create") ? () => setDmPicker(true) : undefined}
        channelActions={{create: createScopes.workspace || createScopes.departments.length ? () => setChannelPanel("create") : undefined,
          browse: capabilities.includes("channel.discover") ? () => setChannelPanel("browse") : undefined, inProgress: meetings.activeChannels}} live ready={items.status === "ready"}
        hidden={desktopCollapsed && !mobileOpen} mobileOpen={mobileOpen} closeMobile={closeNavigation} closeButtonRef={closeButton} />
      <div className="live-conversation-slot" hidden={showingAdmin}>
      {conversation ? <LiveConversation key={workspaceChildKey("conversation", conversation.id)} conversation={conversation} adapter={adapter}
        title={title} people={people[conversation.id] ?? emptyPeople}
        rememberMembers={rememberMembers} checkSession={checkSession} pendingSend={pendingSends.get(conversation.id)}
        permissions={permission} updateChannel={permission.includes("channel.update") ? async(name,description) => { await administration.updateChannel(conversation.id,name,description); refreshConversations(); } : undefined} archive={permission.includes("channel.archive") ? async () => { await administration.archive(conversation.id); refreshConversations(); } : undefined} rememberSend={rememberSend} calls={calls} meetingBusy={Boolean(meetings.joined) || meetings.busy}
        meetingControls={!conversation.person && <MeetingActions conversation={conversation} meetings={meetings} blocked={dmBusy} canStart={permission.includes("meeting.start")} canJoin={permission.includes("meeting.join")} />}
        memberRevision={attempt} onLeave={() => { setSelected(""); refreshConversations(); }} socket={realtimeEnabled ? socket : undefined} /> :
        <main className="chat">
          {items.status === "loading" && <WorkspaceStatus loading="Loading conversations…" />}
          {items.status === "error" && <WorkspaceStatus error={items.error} retry={() => {
            setItems({ status: "loading" });
            setAttempt((value) => value + 1);
          }} />}
          {items.status === "ready" && <p className="workspace-state">You don’t belong to any conversations in this workspace yet.</p>}
        </main>}
      </div>
      {channelPanel && <ChannelDirectory mode={channelPanel} adapter={adapter} createScopes={createScopes} close={() => setChannelPanel(undefined)}
        select={id => { setChannelPanel(undefined); choose(id); refreshConversations(); }} failure={checkSession} />}
      {dmPicker && <DirectMessagePicker adapter={adapter} close={() => setDmPicker(false)} failure={checkSession}
        select={(dm, person) => {
          setDmNames(current => new Map(current).set(person.id, person));
          setItems(current => ({ status: "ready", value: [
            dm, ...(current.status === "ready" ? current.value.filter(item => item.id !== dm.id) : []),
          ] }));
          setDmPicker(false);
          choose(dm.id);
          refreshConversations();
        }} />}
      {showingAdmin && <Administration key={workspaceChildKey("administration")} ref={adminPanel} api={administration}
        capabilities={capabilities} departments={departments} conversations={conversations} policy={policy}
        checking={checkingAdmin} accessRevision={attempt} sidebarOpen={narrow && mobileOpen} close={closeAdmin}
        refresh={refreshConversations} failure={checkSession} />}
      <CallSurface calls={calls} mediaBusy={Boolean(meetings.joined) || meetings.busy} />
      <MeetingSurface meetings={meetings} adapter={adapter} failure={checkSession} />
    </div>
  );
}

function LiveConversation({ conversation, adapter, title, people, rememberMembers, checkSession, pendingSend, rememberSend, socket, calls, meetingBusy, meetingControls, memberRevision, onLeave, permissions, archive, updateChannel }: {
  conversation: Conversation;
  adapter: Adapter;
  title: React.Ref<HTMLHeadingElement>;
  people: ReadonlyMap<string, Person>;
  rememberMembers: (id: string, members: Person[]) => void;
  checkSession: (error: unknown) => void;
  pendingSend?: SendMessageRequest;
  rememberSend: (id: string, input?: SendMessageRequest) => void;
  socket?: WorkspaceSocket;
  calls: ReturnType<typeof useCalls>;
  meetingBusy: boolean;
  permissions: string[];
  archive?: () => Promise<void>;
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
  const [draft, setDraft] = useState(() => pendingSend?.body ?? "");
  const [sending, setSending] = useState(false);
  const [sentId, setSentId] = useState<string>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<{ error: unknown }>();
  const [sendError, setSendError] = useState<{ error: unknown }>();
  const controller = useRef<AbortController>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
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

  useEffect(() => {
    restBoundary.current = boundary;
  }, [boundary]);

  useEffect(() => {
    if (!socket || !ready) return;
    let recovery: AbortController | undefined;
    const unsubscribe = socket.subscribe({
      id,
      message(entry) {
        if (entry.conversation_id === id) setArrivals((current) => mergeMessages(current, [entry]));
      },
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
      unsubscribe();
    };
  }, [adapter, checkSession, id, ready, socket]);

  const messages = useMemo(() => mergeMessages(page?.messages ?? [], arrivals).map((entry) =>
    displayMessage(entry, people)).reverse(), [page, arrivals, people]);

  function reload() {
    setHistory({ status: "loading" });
    setMembers({ status: "loading" });
    setOlderError(undefined);
    setRecoveryNotice("");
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
    if (!signal || !page || !permissions.includes("send") || !draft.trim() || sendingNow.current) return;
    sendingNow.current = true;
    setSending(true);
    setSendError(undefined);
    try {
      const input = prepareMessage(draft, pendingSend);
      rememberSend(id, input);
      const message = await adapter.send(id, input, signal);
      if (signal.aborted) return;
      rememberSend(id);
      setDraft((current) => current === input.body ? "" : current);
      if (message.conversation_id === id) {
        setSentId(message.id);
        setArrivals((current) => mergeMessages(current, [message]));
      }
      composer.current?.focus();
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
      <ChatHeader conversation={conversation} titleRef={title} showMembers={permissions.includes("channel.member.list") ? () => setShowMembers(true) : undefined} memberCount={!conversation.person && members.status === "ready" ? members.value.length : undefined} callControls={conversation.person ? calls.ready && permissions.includes("call.start") && <div className="chat-call-controls" role="group" aria-label="Direct message calls">
        <IconButton icon="phone" label="Start voice call" disabled={meetingBusy} onClick={() => calls.start(id,"voice")} />
        <IconButton icon="video" label="Start video call" disabled={meetingBusy} onClick={() => calls.start(id,"video")} />
      </div> : meetingControls} />
      {history.status === "loading" && <WorkspaceStatus loading="Loading message history…" />}
      {history.status === "error" && <WorkspaceStatus error={history.error} retry={reload} />}
      {page && <>
        <MessageList conversation={conversation} messages={messages} live showBeginning={!page.next_cursor} sentId={sentId} historyControl={<>
          {recoveryNotice && <div className="workspace-state" role="status">
            <p>{recoveryNotice}</p>
            {!recoveryNotice.startsWith("Checking") && <button className="primary-button" type="button" onClick={reload}>Reload history</button>}
          </div>}
          {olderError ? <WorkspaceStatus error={olderError.error} retry={() => { void loadOlder(); }} /> :
            page.next_cursor && <button className="history-button" type="button" disabled={loadingOlder} onClick={() => { void loadOlder(); }}>{loadingOlder ? "Loading earlier messages…" : "Load earlier messages"}</button>
          }
        </>} />
        <div>
          {sendError && <WorkspaceStatus error={sendError.error} retry={mayRetrySend(sendError.error) && !sending && draft.trim()
            ? () => { void send(); } : undefined} />}
          {permissions.includes("send") ? <MessageComposer conversation={conversation} draft={draft} change={setDraft} send={() => { void send(); }} busy={sending} inputRef={composer} compact /> : <p className="workspace-state">Read-only conversation</p>}
        </div>
      </>}
      {showMembers && permissions.includes("channel.member.list") && <Modal title="Conversation members" close={() => setShowMembers(false)}>
        {members.status === "loading" && <WorkspaceStatus loading="Loading members…" />}
        {members.status === "error" && <WorkspaceStatus error={members.error} retry={reload} />}
        {members.status === "ready" && (members.value.length ?
          <ul className="conversation-members">{members.value.map((person) => <li key={person.id}><Avatar person={person} />{person.name}{person.roles?.slice(0,1).map(role=><RoleBadge key={role.name} {...role} />)}</li>)}</ul> :
          <p>No active members to display.</p>)}
        {!conversation.person && <ChannelMemberControls id={id} members={members.status === "ready" ? members.value : []}
          adapter={adapter} changed={refreshMembers} left={onLeave} failure={checkSession} archive={archive} updateChannel={updateChannel} channel={conversation} />}
      </Modal>}
    </main>
  );
}
