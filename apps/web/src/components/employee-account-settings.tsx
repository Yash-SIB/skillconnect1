import { useEffect, useId, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
import Chatting01Icon from "@hugeicons/core-free-icons/Chatting01Icon";
import CheckmarkCircle02Icon from "@hugeicons/core-free-icons/CheckmarkCircle02Icon";
import DashboardSquare01Icon from "@hugeicons/core-free-icons/DashboardSquare01Icon";
import HashtagIcon from "@hugeicons/core-free-icons/HashtagIcon";
import LockPasswordIcon from "@hugeicons/core-free-icons/LockPasswordIcon";
import Notification03Icon from "@hugeicons/core-free-icons/Notification03Icon";
import SecurityCheckIcon from "@hugeicons/core-free-icons/SecurityCheckIcon";
import Settings02Icon from "@hugeicons/core-free-icons/Settings02Icon";
import UserCircle02Icon from "@hugeicons/core-free-icons/UserCircle02Icon";
import type { EmployeeProfile, ProfileClient, ProfileRole, ProfileUpdate } from "@/lib/api/profile";
import { formatProfileTime } from "@/lib/workspace/profile-time";
import { organizationFields } from "@/lib/api/organization";
import { EmployeeContactSettings } from "./employee-contact-settings";
import { ProfileClose, ProfileDetails, ProfileSkeleton } from "./employee-profile-panel";
import { NotificationSettings, type NotificationControlsProps } from "./profile-notifications";
import { WorkspaceStatus } from "./workspace-status";

const sections = [
  { name: "Overview", icon: DashboardSquare01Icon },
  { name: "Contact & Personal", icon: UserCircle02Icon },
  { name: "Notifications", icon: Notification03Icon },
  { name: "Roles & Permissions", icon: SecurityCheckIcon },
] as const;
type Section = typeof sections[number]["name"];

export function EmployeeAccountSettings({ profile, startContact, api, accessRevision, capabilities, canAdmin, notifications, close, customPause, save, onError, error }: {
  profile?: EmployeeProfile; startContact?: boolean; api: ProfileClient; accessRevision: number; capabilities: string[];
  canAdmin: boolean; notifications: NotificationControlsProps; close: () => void; customPause: () => void;
  save: (patch: ProfileUpdate) => Promise<void>; onError: (error: unknown) => void; error?: string;
}) {
  const [section, setSection] = useState<Section>(startContact ? "Contact & Personal" : "Overview");
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  return <section className="employee-settings" aria-labelledby={title} onKeyDown={event => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.stopPropagation(); close(); }
  }}>
    <header className="employee-panel-header">
      <div><HugeiconsIcon icon={Settings02Icon} size={22} aria-hidden /><h1 id={title} ref={heading} tabIndex={-1}>Account settings</h1></div>
      <ProfileClose close={close} label="Close account settings" />
    </header>
    <div className="employee-settings-layout">
      <nav className="employee-settings-nav" aria-label="Account settings sections">{sections.map(({ name, icon }) =>
        <button key={name} type="button" aria-current={section === name ? "page" : undefined} onClick={() => {
          if (section !== name) { setSection(name); content.current?.scrollTo(0, 0); }
        }}><HugeiconsIcon icon={icon} size={19} aria-hidden /><span>{name}</span><HugeiconsIcon className="employee-nav-arrow" icon={ArrowRight01Icon} size={15} aria-hidden /></button>)}</nav>
      <div className="employee-settings-content" ref={content}>
        {error && (section !== "Contact & Personal" || !profile) && <p className="employee-form-feedback" data-error role="alert">{error}</p>}
        {!profile ? <ProfileSkeleton /> : <>
          {section === "Overview" && <section className="employee-settings-card">
            <h2>Overview</h2>
            <p className="employee-help">Organization information and account identity are read-only.</p>
            <ProfileDetails fields={[
              ["Employee name", profile.display_name], ["Internal employee identifier", profile.id], ["Account type", "Workspace employee"],
              ["Account status", "Active"], ["Workspace joined", formatProfileTime(profile.workspace_joined_at, profile.timezone, "date")],
              ["Departments", profile.departments.join(", ")], ...organizationFields(profile.organization),
            ]} />
          </section>}
          {/* Keep the contact form mounted across settings sections so drafts and local previews survive navigation. */}
          <div hidden={section !== "Contact & Personal"}><EmployeeContactSettings profile={profile} save={save} /></div>
          {section === "Notifications" && <NotificationSettings {...notifications} custom={customPause} />}
          {section === "Roles & Permissions" && <Roles api={api} revision={accessRevision} capabilities={capabilities} canAdmin={canAdmin} onError={onError} />}
        </>}
      </div>
    </div>
  </section>;
}

const featureGroups = [
  { name: "Messaging", icon: Chatting01Icon, features: [
    ["Send messages", "message.send"], ["Send direct messages", "dm.send"],
    ["Edit own messages", "message.edit_own"], ["Delete own messages", "message.delete_own"],
  ] },
  { name: "Channels", icon: HashtagIcon, features: [
    ["Create channels", "channel.create"], ["Join eligible channels", "channel.join"], ["Manage channels", "channel.manage"],
  ] },
  { name: "Administration", icon: SecurityCheckIcon, features: [
    ["Manage employees", "member.deactivate"], ["Manage roles and permissions", "role.update"],
  ] },
];
const roleScopeLabels = { workspace: "Workspace", department: "Department", channel: "Channel" };

function FeatureState({ granted, scoped }: { granted: boolean; scoped?: boolean }) {
  return <span className="employee-state" data-tone={granted ? "granted" : "muted"}>
    <HugeiconsIcon icon={granted ? CheckmarkCircle02Icon : LockPasswordIcon} size={15} aria-hidden />
    {scoped ? granted ? "Available within your scope" : "Not granted" : granted ? "Granted" : "Not granted workspace-wide"}
  </span>;
}

function Roles({ api, revision, capabilities, canAdmin, onError }: {
  api: ProfileClient; revision: number; capabilities: string[]; canAdmin: boolean; onError: (error: unknown) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ revision: number; attempt: number; roles?: ProfileRole[]; error?: unknown }>();
  useEffect(() => {
    const request = new AbortController();
    api.roles(request.signal).then(roles => {
      if (!request.signal.aborted) setResult({ revision, attempt, roles });
    }, error => {
      if (!request.signal.aborted) { setResult({ revision, attempt, error }); onError(error); }
    });
    return () => request.abort();
  }, [api, attempt, onError, revision]);
  const current = result?.revision === revision && result.attempt === attempt ? result : undefined;
  return <section className="employee-settings-card employee-roles">
    <h2>Roles &amp; Permissions</h2>
    <ProfileDetails fields={[["Account type", "Workspace employee"]]} />
    <section className="employee-assigned-roles">
      <h3>Assigned roles</h3>
      {current?.error ? <WorkspaceStatus error={current.error} retry={() => setAttempt(value => value + 1)} />
        : !current?.roles ? <ProfileSkeleton /> : current.roles.length ? <ul className="employee-role-list">
          {current.roles.map(role => <li key={role.assignment_id}>
            <HugeiconsIcon icon={SecurityCheckIcon} size={19} aria-hidden />
            <div><strong>{role.name}</strong><span>{roleScopeLabels[role.scope]}{role.scope_name && " · " + role.scope_name}</span></div>
          </li>)}
        </ul> : <p>No active role assignments.</p>}
    </section>
    <section className="employee-feature-access">
      <h3>Workspace feature access</h3>
      <p className="employee-help">Department and channel assignments apply within their scope. Effective access can vary by conversation.</p>
      <div className="employee-feature-groups">{featureGroups.map(({ name, icon, features }) => <section key={name}>
        <h4><HugeiconsIcon icon={icon} size={18} aria-hidden />{name}</h4>
        <ul>{features.map(([label, key]) => <li key={key}><span>{label}</span><FeatureState granted={capabilities.includes(key)} /></li>)}
          {name === "Channels" && <li><span>Access private channels</span><span className="employee-help">Requires membership and permission</span></li>}
          {name === "Administration" && <li><span>Workspace Administration</span><FeatureState granted={canAdmin} scoped /></li>}
        </ul>
      </section>)}</div>
    </section>
  </section>;
}
