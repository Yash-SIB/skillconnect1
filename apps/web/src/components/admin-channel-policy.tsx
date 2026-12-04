import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api/client";
import type { AdminRole, ChannelPolicy, Department, Override, createAdministration } from "@/lib/api/administration";
import type { Conversation } from "@/lib/workspace/models";
import type { AdminMutation } from "./admin-role-editor";

type API = ReturnType<typeof createAdministration>;
type Policy = { id: string; value: ChannelPolicy };
const actions = [
  ["channel.view", "View channel"], ["channel.member.list", "View members"], ["message.read", "Read messages"],
  ["message.send", "Send messages"], ["channel.announcement.publish", "Publish announcements"],
  ["meeting.start", "Start meetings"], ["meeting.join", "Join meetings"], ["call.screen_share", "Share screen"],
];

export function AdminChannelPolicy({ api, conversations, initial, roles, departments, revision, checking, mutate, onError }: {
  api: API; conversations: Conversation[]; initial?: Policy; roles?: AdminRole[]; departments: Department[];
  revision: number; checking: boolean; mutate: AdminMutation; onError: (error: unknown) => void;
}) {
  const channels = conversations.filter(item => !item.person);
  const [selection, select] = useState<string>();
  const channel = selection ?? initial?.id ?? "";
  const [result, setResult] = useState<{ key: string; value?: ChannelPolicy }>();
  const key = revision + ":" + channel;
  const saved = channel && channel === initial?.id ? initial.value : result?.key === key ? result.value : undefined;
  const unavailable = result?.key === key && !result.value;
  const initialId = initial?.id;

  useEffect(() => {
    if (!channel || checking || channel === initialId) return;
    const controller = new AbortController();
    api.policy(channel, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ key, value });
    }, error => {
      if (controller.signal.aborted) return;
      setResult({ key });
      if (!(error instanceof ApiError) || ![403, 404].includes(error.status ?? 0)) onError(error);
    });
    return () => controller.abort();
  }, [api, channel, checking, initialId, key, onError]);

  return <section className="admin-card admin-flow">
    <div><h2>Channel access policy</h2><p className="admin-muted">Choose a channel you can see. The server checks whether you can manage its policy.</p></div>
    <label>Selected channel<select value={channel} onChange={event => select(event.target.value)}>
      <option value="">Choose a channel</option>
      {channels.map(item => <option value={item.id} key={item.id}>#{item.name}</option>)}
    </select></label>
    {!channel ? <p className="admin-empty">Select a channel to review its visibility and access rules.</p>
      : unavailable ? <p role="status">You cannot manage permissions for this channel, or it is no longer available.</p>
      : !saved ? <p role="status">Loading channel policy…</p>
      : <ChannelPolicyForm key={channel + ":" + saved.revision} saved={saved} roles={roles} departments={departments}
        save={draft => void mutate(() => api.savePolicy(channel, draft), "Channel policy saved.")} />}
  </section>;
}

function ChannelPolicyForm({ saved, roles, departments, save }: {
  saved: ChannelPolicy; roles?: AdminRole[]; departments: Department[]; save: (draft: ChannelPolicy) => void;
}) {
  const [draft, setDraft] = useState(saved);
  const nextOverride = useRef(0);
  const [overrideKeys, setOverrideKeys] = useState(() => saved.overrides.map((_, index) => "saved-" + index));
  const roleOptions = roles?.map(role => <option value={role.id} key={role.id}>{role.name}</option>);
  function updateOverride(index: number, change: Partial<Override>) {
    setDraft({ ...draft, overrides: draft.overrides.map((item, position) => position === index ? { ...item, ...change } : item) });
  }

  return <form className="channel-form" onSubmit={event => {
    event.preventDefault();
    if (window.confirm("Apply this channel policy? It may revoke existing channel and meeting access.")) save(draft);
  }}>
    <div className="admin-badges"><span className="admin-status">{saved.visibility === "private" ? "Private" : "Public"}</span>
      <span className="admin-status">{saved.required_roles.length ? "Role restricted" : "No role restriction"}</span>
      {saved.protected && <span className="admin-status">Protected</span>}{saved.archived && <span className="admin-status">Archived</span>}</div>
    <div className="admin-filter-grid">
      <label>Department<select value={draft.department_id} onChange={event => setDraft({ ...draft, department_id: event.target.value })}>
        <option value="">None</option>{departments.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      <label>Visibility<select value={draft.visibility} onChange={event => setDraft({ ...draft, visibility: event.target.value as ChannelPolicy["visibility"] })}>
        <option value="private">Private</option><option value="public">Public</option></select></label>
    </div>
    <fieldset>
      <legend>Membership requirements</legend>
      <p className="admin-muted">Role eligibility also requires existing channel membership. With no roles selected, the policy adds no role restriction.</p>
      {roles ? <div className="admin-permissions">{roles.map(role => <label key={role.id}><input type="checkbox"
        checked={draft.required_roles.includes(role.id)} onChange={event => setDraft({ ...draft, required_roles: event.target.checked
          ? [...draft.required_roles, role.id] : draft.required_roles.filter(id => id !== role.id) })} />{role.name}</label>)}</div>
        : <p>Eligible roles cannot be changed without access to the workspace role directory.</p>}
    </fieldset>
    <div className="admin-permissions">
      <label><input type="checkbox" checked={draft.announcement_only} onChange={event => setDraft({ ...draft, announcement_only: event.target.checked })} />Announcement posting only</label>
      <label><input type="checkbox" checked={draft.protected} onChange={event => setDraft({ ...draft, protected: event.target.checked })} />Protected channel</label>
      <label><input type="checkbox" checked={draft.archived} disabled={saved.archived || draft.protected} onChange={event => setDraft({ ...draft, archived: event.target.checked })} />Archive channel</label>
    </div>
    <fieldset className="admin-flow">
      <legend>Allowed actions and role overrides</legend>
      <p className="admin-muted">Use an override to allow or deny an action for an eligible role. Other actions follow the existing channel policy.</p>
      {!draft.overrides.length && <p className="admin-empty">No action overrides configured.</p>}
      {draft.overrides.map((item, index) => <div className="admin-row admin-policy-row" key={overrideKeys[index]}>
        <select aria-label="Override role" disabled={!roles} value={item.role_id} onChange={event => updateOverride(index, { role_id: event.target.value })}>
          {!roles && <option value={item.role_id}>Role unavailable</option>}{roleOptions}</select>
        <select aria-label="Override permission" disabled={!roles} value={item.permission} onChange={event => updateOverride(index, { permission: event.target.value })}>
          {actions.map(([permission, label]) => <option value={permission} key={permission}>{label}</option>)}</select>
        <select aria-label="Override effect" disabled={!roles} value={item.allowed ? "allow" : "deny"} onChange={event => updateOverride(index, { allowed: event.target.value === "allow" })}>
          <option value="deny">Deny</option><option value="allow">Allow</option></select>
        <button type="button" className="secondary-button" disabled={!roles} onClick={() => {
          setDraft({ ...draft, overrides: draft.overrides.filter((_, position) => position !== index) });
          setOverrideKeys(overrideKeys.filter((_, position) => position !== index));
        }}>Remove</button>
      </div>)}
      <div><button type="button" className="secondary-button" disabled={!roles?.some(item => !item.system)} onClick={() => {
        const first = roles?.find(item => !item.system);
        if (!first) return;
        setOverrideKeys([...overrideKeys, "added-" + ++nextOverride.current]);
        setDraft({ ...draft, overrides: [...draft.overrides, { role_id: first.id, permission: "message.send", allowed: false }] });
      }}>Add override</button></div>
    </fieldset>
    <div className="admin-row admin-actions"><button className="primary-button">Save channel policy</button>
      <button type="button" className="secondary-button" onClick={() => {
        setDraft(saved);
        setOverrideKeys(saved.overrides.map((_, index) => "saved-" + index));
      }}>Cancel</button></div>
  </form>;
}
