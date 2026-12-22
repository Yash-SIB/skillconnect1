import { useEffect, useId, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import Briefcase01Icon from "@hugeicons/core-free-icons/Briefcase01Icon";
import Clock01Icon from "@hugeicons/core-free-icons/Clock01Icon";
import Mail01Icon from "@hugeicons/core-free-icons/Mail01Icon";
import Note01Icon from "@hugeicons/core-free-icons/Note01Icon";
import PencilEdit02Icon from "@hugeicons/core-free-icons/PencilEdit02Icon";
import UserCircle02Icon from "@hugeicons/core-free-icons/UserCircle02Icon";
import { EmployeeProfileResize } from "./employee-profile-resize";
import type { DirectoryProfile, EmployeeProfile, ProfileClient, ProfileUpdate, PublicProfile } from "@/lib/api/profile";
import { isDirectoryProfile } from "@/lib/api/profile";
import { organizationFields } from "@/lib/api/organization";
import { displayMember } from "@/lib/workspace/api-adapter";
import { formatProfileTime } from "@/lib/workspace/profile-time";
import { Avatar } from "./ui";
import { Modal } from "./dialogs";
import { WorkspaceStatus } from "./workspace-status";

export type ProfileTarget = { id: string; conversation?: string };

export function ProfileDetails({ fields }: { fields: [string, string][] }) {
  return <dl className="employee-details">{fields.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value || "Not provided"}</dd></div>)}</dl>;
}

export function ProfileClose({ close, label }: { close: () => void; label: string }) {
  return <button className="icon-button" type="button" aria-label={label} onClick={close}><HugeiconsIcon icon={Cancel01Icon} size={20} aria-hidden /></button>;
}

export function ProfileSkeleton() {
  return <div className="employee-skeleton" role="status" aria-label="Loading employee account"><i /><i /><i /></div>;
}

export function EmployeeProfilePanel({ own, target, api, revision, now, close, edit, onError }: {
  own?: EmployeeProfile; target?: ProfileTarget; api: ProfileClient; revision: number;
  now: number; close: () => void; edit: () => void; onError: (error: unknown) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useId();
  const panelId = useId();
  const [attempt, setAttempt] = useState(0);
  const requestKey = target ? target.id + "/" + target.conversation + "/" + revision + "/" + attempt : "";
  const [{ key, value, error }, setPublic] = useState<{ key?: string; value?: PublicProfile | DirectoryProfile; error?: unknown }>({});
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    if (!target) return;
    const request = new AbortController();
    const load = target.conversation ? api.member(target.id, target.conversation, request.signal) : api.directoryMember(target.id, request.signal);
    load.then(value => {
      if (!request.signal.aborted) setPublic({ key: requestKey, value });
    }, error => {
      if (!request.signal.aborted) { setPublic({ key: requestKey, error }); onError(error); }
    });
    return () => request.abort();
  }, [api, onError, requestKey, target]);

  const profile = target ? (key === requestKey ? value : undefined) : own;
  const directory = target && !target.conversation && isDirectoryProfile(profile) ? profile : undefined;
  const organization = target ? directory?.organization : own?.organization;
  return <aside id={panelId} className="employee-profile-panel" aria-labelledby={title} onKeyDown={event => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.stopPropagation(); close(); }
  }}>
    <EmployeeProfileResize panelId={panelId} />
    <header className="employee-panel-header">
      <div><HugeiconsIcon icon={UserCircle02Icon} size={22} aria-hidden /><h2 ref={heading} id={title} tabIndex={-1}>Profile</h2></div>
      <ProfileClose close={close} label="Close profile" />
    </header>
    {profile ? <div className="employee-panel-content">
      <div className="employee-identity">
        <div className="employee-portrait"><Avatar person={displayMember(profile)} /></div>
        <div className="employee-identity-copy">
          <h3>{profile.display_name}</h3>
          {(!target || organization?.designation) && <p className="employee-designation">{organization?.designation || "Designation not provided"}</p>}
        </div>
        <p className="employee-availability" data-availability={profile.availability}>{profile.availability === "active" ? "Active" : "Away"}</p>
        {profile.status && <p className="employee-status-text">{profile.status}</p>}
        {!target && own && now > 0 && <p className="employee-local-time"><HugeiconsIcon icon={Clock01Icon} size={16} aria-hidden />{formatProfileTime(now, own.timezone, "clock")} local time</p>}
        {!target && <button type="button" className="secondary-button employee-edit-profile" onClick={edit}><HugeiconsIcon icon={PencilEdit02Icon} size={16} aria-hidden />Edit profile</button>}
      </div>
      {!target && own && <>
        <section><h3><HugeiconsIcon icon={Briefcase01Icon} size={18} aria-hidden />Work information</h3><p className="employee-help">Organization information is read-only.</p><ProfileDetails fields={[
          ["Internal employee identifier", own.id], ["Departments", own.departments.join(", ")],
          ["Workspace joined", formatProfileTime(own.workspace_joined_at, own.timezone, "date")], ...organizationFields(own.organization),
        ]} /></section>
        <section><h3><HugeiconsIcon icon={Mail01Icon} size={18} aria-hidden />Contact information</h3><ProfileDetails fields={[["Work email", own.email], ["Phone", own.phone]]} /></section>
        <section><h3><HugeiconsIcon icon={Note01Icon} size={18} aria-hidden />About me</h3><p className="employee-about">{own.biography || "Not provided"}</p></section>
      </>}
      {directory && <section>
        <h3><HugeiconsIcon icon={Briefcase01Icon} size={18} aria-hidden />Work information</h3>
        <ProfileDetails fields={[["Departments", directory.departments.join(", ")], ...organizationFields(directory.organization)]} />
      </section>}
    </div> : key === requestKey && error ? <WorkspaceStatus error={error} retry={() => setAttempt(value => value + 1)} /> : <ProfileSkeleton />}
  </aside>;
}

export function EditEmployeeStatus({ profile, save, close }: { profile: EmployeeProfile; save: (value: ProfileUpdate) => Promise<void>; close: () => void }) {
  const [status, setStatus] = useState(profile.status);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const dismiss = () => { if (!submitting.current) close(); };
  return <Modal title="Update your status" close={dismiss} className="employee-status-dialog">
    <div className="employee-status-intro">
      <span><HugeiconsIcon icon={PencilEdit02Icon} size={24} aria-hidden /></span>
      <p>Share a short note with the teammates you work with. Your status is separate from your availability.</p>
    </div>
    <form className="channel-form employee-status-form" aria-busy={busy} onSubmit={async event => {
      event.preventDefault();
      if (submitting.current || status === profile.status) return;
      submitting.current = true;
      setBusy(true);
      setError("");
      try { await save({ status }); close(); }
      catch { setError("Could not save your status. Try again."); }
      finally { submitting.current = false; setBusy(false); }
    }}>
      <label>Custom status<input data-initial-focus maxLength={120} disabled={busy} value={status} onChange={event => {
        setStatus(event.target.value); setError("");
      }} placeholder="What are you up to?" /></label>
      {error && <p className="employee-form-feedback" data-error role="alert">{error}</p>}
      <div className="employee-form-actions">
        <button type="button" className="secondary-button employee-clear-status" disabled={busy || !status} onClick={() => setStatus("")}>Clear</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={dismiss}>Cancel</button>
        <button className="primary-button" disabled={busy || status === profile.status}>{busy ? "Saving…" : "Save status"}</button>
      </div>
    </form>
  </Modal>;
}
