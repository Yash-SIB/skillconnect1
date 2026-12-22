import { useEffect, useRef } from "react";
import type { EmployeeProfile } from "@/lib/api/profile";
import type { Conversation } from "@/lib/workspace/models";
import { conversationLabel } from "@/lib/workspace/models";
import { workspaceSections, type WorkspaceSection } from "@/lib/workspace/sections";
import { Icon } from "./icon";
import { WorkspaceStatus } from "./workspace-status";

export type NotificationSummary = { unread?: number; failed: boolean };

function SectionHeading({ title }: { title: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [title]);
  return <header className="workspace-page-heading"><h1 ref={heading} tabIndex={-1}>{title}</h1></header>;
}

export function WorkspaceHome({ profile, profileError, retryProfile, conversations, unread, unreadStatus, conversationsState, retryConversations,
  notifications, paused, openInbox, due, personalFailed, retryPersonal, openReminders, select, choose }: {
  profile?: EmployeeProfile; profileError?: string; retryProfile: () => void;
  conversations: Conversation[]; unread: ReadonlySet<string>; unreadStatus: "loading" | "ready" | "error"; conversationsState: "loading" | "ready" | "error"; retryConversations: () => void;
  notifications: NotificationSummary; paused: boolean; openInbox: () => void; due?: number; personalFailed: boolean; retryPersonal: () => void;
  openReminders: () => void; select: (section: WorkspaceSection) => void; choose: (id: string) => void;
}) {
  const unreadConversations = conversations.filter(item => unread.has(item.id));
  return <main className="workspace-page section-home" aria-label="Home">
    <SectionHeading title="Home" />
    <div className="workspace-page-scroll"><div className="workspace-page-content section-content">
      <section className="section-greeting">
        <h2>{profile ? `Welcome, ${profile.display_name}` : "Welcome to SkillConnect"}</h2>
        <p>Skillinabox team workspace</p>
        {profile && (profile.organization.designation || profile.departments.length > 0) &&
          <p>{[profile.organization.designation, profile.departments.join(", ")].filter(Boolean).join(" · ")}</p>}
        {!profile && (profileError ? <p role="alert">{profileError} <button className="workspace-action" onClick={retryProfile}>Retry</button></p>
          : <p role="status">Loading your profile…</p>)}
      </section>
      <section aria-labelledby="workspace-shortcuts-heading"><h2 id="workspace-shortcuts-heading">Workspace shortcuts</h2>
        <div className="section-shortcut-grid">{workspaceSections.filter(item => item.id !== "home" && item.id !== "more").map(item =>
          <button key={item.id} className="section-shortcut" onClick={() => select(item.id)}><Icon name={item.icon} /><strong>{item.label}</strong><Icon name="arrow" /></button>)}</div>
      </section>
      <div className="section-summary-grid">
        <section className="section-card" aria-labelledby="home-conversations"><h2 id="home-conversations">Conversations</h2>
          {conversationsState === "loading" ? <WorkspaceStatus loading="Loading conversations…" /> : conversationsState === "error" ? <WorkspaceStatus error="Could not load conversations" retry={retryConversations} />
            : <>{unreadStatus === "loading" ? <p role="status">Loading unread conversations…</p> : unreadStatus === "error" ? <p role="alert">Could not load unread conversations. <button className="workspace-action" onClick={retryPersonal}>Retry</button></p>
              : <p>{unreadConversations.length ? `${unreadConversations.length} unread ${unreadConversations.length === 1 ? "conversation" : "conversations"}` : "No unread conversations"}</p>}
              {conversations.length > 0 ? <ul className="section-conversation-list">{(unreadConversations.length ? unreadConversations : conversations).slice(0, 5).map(item =>
                <li key={item.id}><button className="side-row" onClick={() => choose(item.id)}><Icon name={item.person ? "chat" : item.private ? "lock" : "hash"} /><span>{conversationLabel(item)}</span><Icon name="arrow" /></button></li>)}</ul> : <p>No conversations yet.</p>}
              <button className="workspace-action" onClick={() => select("chat")}>Open Chat</button></>}
        </section>
        <section className="section-card" aria-labelledby="home-activity"><h2 id="home-activity">Your activity</h2>
          <div className="section-activity-row"><Icon name="bell" /><div><strong>Notifications</strong><p>{notifications.failed ? "Could not load notifications" : notifications.unread === undefined ? "Loading notifications…" : `${notifications.unread} unread`}{paused && " · Paused"}</p></div>
            <button className="workspace-action" onClick={openInbox}>Open inbox</button></div>
          <div className="section-activity-row"><Icon name="book" /><div><strong>Reminders</strong><p>{personalFailed ? "Could not load reminders" : due === undefined ? "Loading reminders…" : `${due} due`}</p></div>
            <button className="workspace-action" onClick={personalFailed ? retryPersonal : openReminders}>{personalFailed ? "Retry" : "Open reminders"}</button></div>
        </section>
      </div>
    </div></div>
  </main>;
}

export function WorkspaceMe({ profile, error, retry, busy, paused, profileOpen, settingsOpen, toggleAvailability, updateStatus, signOut }: {
  profile?: EmployeeProfile; error?: string; retry: () => void; busy: boolean; paused: boolean;
  profileOpen: (source: HTMLElement) => void; settingsOpen: (source: HTMLElement) => void;
  toggleAvailability: () => void; updateStatus: () => void; signOut?: () => void;
}) {
  return <main className="workspace-page section-me" aria-label="Me">
    <SectionHeading title="Me" />
    <div className="workspace-page-scroll"><div className="workspace-page-content section-content">
      <section className="section-card"><h2>{profile?.display_name ?? "Your account"}</h2>
        {profile ? <><p>{profile.availability === "active" ? "Active" : "Away"}{profile.status && ` · ${profile.status}`}</p>
          {(profile.organization.designation || profile.departments.length > 0 || profile.organization.office_location) &&
            <p>{[profile.organization.designation, profile.departments.join(", "), profile.organization.office_location].filter(Boolean).join(" · ")}</p>}
          {error && <p role="alert">{error}</p>}
          <div className="section-actions"><button className="workspace-action" onClick={event => profileOpen(event.currentTarget)}>View my profile</button>
            <button className="workspace-action" disabled={busy} onClick={toggleAvailability}>Set yourself as {profile.availability === "active" ? "away" : "active"}</button>
            <button className="workspace-action" disabled={busy} onClick={updateStatus}>Update your status</button></div>
        </> : error ? <p role="alert">{error} <button className="workspace-action" onClick={retry}>Retry</button></p> : <p role="status">Loading your account…</p>}
      </section>
      <section className="section-card"><h2>Account settings</h2><p>Notifications {paused ? "paused" : "on"}</p>
        <div className="section-actions"><button className="workspace-action" disabled={!profile} onClick={event => settingsOpen(event.currentTarget)}>Open account settings</button>
          {signOut && <button className="workspace-action" onClick={signOut}>Sign out of SkillConnect</button>}</div>
      </section>
    </div></div>
  </main>;
}
