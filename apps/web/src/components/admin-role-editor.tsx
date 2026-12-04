import { useImperativeHandle, useState, type Ref } from "react";
import type { AdminRole, Permission, createAdministration } from "@/lib/api/administration";
import { normalizeRank, parseRank, roleDraft, roleDraftIsDirty } from "@/lib/workspace/administration-form";

const categories: Record<string, string> = {
  workspace: "Workspace", member: "Employee administration", role: "Role administration", department: "Departments",
  channel: "Channels", message: "Messages", dm: "Direct messages", call: "Calls and screen sharing", meeting: "Meetings",
  attachment: "Attachments", audit: "Audit logs",
};

export type AdminMutation = (operation: () => Promise<unknown>, message?: string) => Promise<void>;

export type RoleEditorHandle = { confirmDiscard: () => boolean };

export function RoleEditor({ api, roles, permissions, capabilities, mutate, ref, onReset }: {
  api: ReturnType<typeof createAdministration>;
  roles?: AdminRole[];
  permissions?: Permission[];
  capabilities: string[];
  mutate: AdminMutation;
  ref: Ref<RoleEditorHandle>;
  onReset: () => void;
}) {
  const [roleId, setRoleId] = useState("");
  const [saved, setSaved] = useState(() => roleDraft());
  const [draft, setDraft] = useState(() => roleDraft());
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [created, setCreated] = useState<{id:string; name:string}>();
  const [rankError, setRankError] = useState(false);
  const [reloadId, setReloadId] = useState("");
  const role = roles?.find(item => item.id === roleId);
  const can = (key: string) => capabilities.includes(key);
  const canCreate = can("role.create") && can("role.manage_permissions");
  const editable = roleId ? !!role && !role.system && can("role.update") && can("role.manage_permissions") : canCreate;
  const groups = new Map<string, Permission[]>();
  for (const item of permissions ?? []) {
    const group = groups.get(item.category) ?? [];
    group.push(item);
    groups.set(item.category, group);
  }
  const rank = parseRank(draft.rank);
  const ownedRoleChanged = reloadId === roleId && Boolean(reloadId);
  const label = draft.name.trim();

  const dirty = editable && roleDraftIsDirty(draft, saved);
  const confirmDiscard = () => !dirty || window.confirm("Discard unsaved role changes?");
  useImperativeHandle(ref, () => ({ confirmDiscard }));

  function select(id = "") {
    const next = roleDraft(roles?.find(item => item.id === id));
    setRoleId(id);
    setDraft(next);
    setSaved(next);
    setRankError(false);
    setReloadId("");
  }

  function changeRole(id: string) {
    if (!confirmDiscard()) return;
    select(id);
    onReset();
  }

  function cancel() {
    if (!confirmDiscard()) return;
    setDraft(saved);
    setRankError(false);
    onReset();
  }

  const matching = roles?.filter(item => item.name.toLowerCase().includes(search.trim().toLowerCase()));
  const grantable = (item: Permission) => editable && item.enabled && can(item.key)
    && !/^(role|member)\./.test(item.key) && item.key !== "channel.manage_permissions";

  return <div className="admin-master-detail">
    <section className="admin-card admin-role-list" aria-labelledby="admin-role-list">
      <div className="admin-section-title"><h2 id="admin-role-list">Roles</h2>
        {canCreate && <button type="button" className="primary-button" onClick={() => changeRole("")}>Create new role</button>}
      </div>
      <label>Search roles<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
      {!roles && <p role="status">Loading roles…</p>}
      {matching?.length === 0 && <p className="admin-empty">No matching roles.</p>}
      <div className="admin-role-options">{matching?.map(item =>
        <button type="button" key={item.id} className="admin-list-button" aria-pressed={roleId === item.id}
          aria-label={(item.system ? "View " : "Edit ") + item.name} onClick={() => { if (roleId !== item.id) changeRole(item.id); }}>
          <RoleBadge name={item.name} color={item.color} />
          <small>{item.system ? "Protected system role" : "Custom role"} · Rank {item.rank} · {item.assigned_members} assigned</small>
        </button>)}</div>
    </section>
    <section className="admin-card admin-role-detail" aria-labelledby="admin-role-detail">
      <h2 id="admin-role-detail">{role?.name ?? (editable ? "New custom role" : "Role details")}</h2>
      <p className="admin-muted">{role ? "Review this role’s workspace permissions." : "Choose a role to inspect or configure a new one."}</p>
    {created && !roleId && <button type="button" className="secondary-button" disabled={!roles?.some(item => item.id === created.id)}
      onClick={() => changeRole(created.id)}>Open {created.name}</button>}
    {(role || editable) && <form className="channel-form" onSubmit={event => {
      event.preventDefault();
      if (!editable || ownedRoleChanged || !label) return;
      if (rank === undefined) { setRankError(true); return; }
      const id = roleId;
      void mutate(async () => {
        const saved = await api.saveRole(id, { ...draft, name: label, rank });
        if (!id) {
          setCreated(saved && { id: saved.id, name: label });
          select();
          return;
        }
        const committed = { ...draft, name: label, rank: String(rank) };
        setSaved(committed);
        setDraft(committed);
        try {
          const updated = await api.role(id);
          if (!updated) throw new Error("Role unavailable");
          const next = roleDraft(updated);
          setSaved(next);
          setDraft(next);
        } catch {
          // The write succeeded. Keep the saved values and require a fresh revision before another update.
          setReloadId(id);
        }
      }, id ? "Role updated." : "Role created. The form is ready for another role.");
    }}>
      {role?.system && <div className="admin-protected">
        <strong>System role — protected</strong>
        <p>SkillConnect protects this built-in role. Its details and permissions are read-only, so Save Role is unavailable.</p>
        {role.rank === 100 && <p>Workspace Owner is provisioned by an authorized database operator.</p>}
      </div>}
      <label>Name<input value={draft.name} maxLength={80} required readOnly={!editable}
        onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
      <label>Description<textarea value={draft.description} maxLength={500} readOnly={!editable}
        onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
      <div className="admin-row">
        <label>Color<input type="color" value={draft.color} disabled={!editable}
          onChange={event => setDraft({ ...draft, color: event.target.value })} /></label>
        <label>Hierarchy rank<input type="text" inputMode="numeric" value={draft.rank} readOnly={!editable}
          aria-invalid={rankError} aria-describedby={editable ? "admin-rank-hint" : undefined}
          onChange={event => { setDraft({ ...draft, rank: normalizeRank(event.target.value) }); setRankError(false); }} /></label>
      </div>
      {editable && <p id="admin-rank-hint" role={rankError ? "alert" : undefined}>
        {rankError ? "Enter a whole number from 1 to 99." : "Custom roles use a whole-number rank from 1 to 99."}
      </p>}
      {role && <p><RoleBadge name={role.name} color={role.color} /> · {role.assigned_members} active assignments</p>}
      {editable && roleId && <p>Saving changes affects everyone assigned this role.</p>}
      {!permissions && <p role="status">Loading permissions…</p>}
      {[...groups].map(([category, items]) => {
        const visible = items.filter(item => category === "attachment" || item.enabled || draft.permissions.includes(item.key));
        if (!visible.length) return null;
        const selected = visible.filter(item => draft.permissions.includes(item.key)).length;
        const keys = visible.filter(grantable).map(item => item.key);
        const open = !collapsed.includes(category);
        return <fieldset key={category} className="admin-permission-group">
          <legend>{categories[category] ?? category}</legend>
          <button type="button" className="admin-group-toggle" aria-expanded={open} aria-controls={"permissions-" + category}
            onClick={() => setCollapsed(current => open ? [...current, category] : current.filter(item => item !== category))}>
            <span>{open ? "Hide permissions" : "Show permissions"}</span><small>{selected} of {visible.length} selected</small>
          </button>
          <div id={"permissions-" + category} hidden={!open}>
            {category === "attachment" && <p><strong>Not yet implemented.</strong> These permissions are reserved for future file access.</p>}
            {keys.length > 0 && <div className="admin-row admin-group-actions">
              <button type="button" className="secondary-button" disabled={keys.every(key => draft.permissions.includes(key))}
                onClick={() => setDraft({ ...draft, permissions: [...new Set([...draft.permissions, ...keys])] })}>Select all</button>
              <button type="button" className="secondary-button" disabled={keys.every(key => !draft.permissions.includes(key))}
                onClick={() => setDraft({ ...draft, permissions: draft.permissions.filter(key => !keys.includes(key)) })}>Clear all</button>
            </div>}
            <div className="admin-permissions">{visible.map(item =>
              <label key={item.key}><input type="checkbox" checked={draft.permissions.includes(item.key)} disabled={!grantable(item)}
                onChange={event => setDraft({ ...draft, permissions: event.target.checked
                  ? [...draft.permissions, item.key] : draft.permissions.filter(key => key !== item.key) })} />{item.key}</label>)}</div>
          </div>
        </fieldset>;
      })}
      {ownedRoleChanged && <p role="alert">The role was saved. Select it again to load the latest revision before making more changes.</p>}
      <div className="admin-row admin-actions">
        {editable && <button className="primary-button" disabled={ownedRoleChanged}>Save Role</button>}
        {(roleId || editable) && <button type="button" className="secondary-button" onClick={editable ? cancel : () => changeRole("")}>{editable ? "Cancel" : "Back to roles"}</button>}
        {role && !role.system && can("role.delete") && <button type="button" className="secondary-button" onClick={() => {
          if (confirmDiscard() && window.confirm("Disable this role and remove its grants from all assigned employees?")) {
            void mutate(async () => { await api.disableRole(role.id); select(); }, "Role disabled.");
          }
        }}>Disable role</button>}
      </div>
    </form>}
    </section>
  </div>;
}

export function RoleBadge({ name, color }: { name: string; color: string }) {
  return <span className="role-badge"><i style={{ backgroundColor: color }} aria-hidden="true" />{name}</span>;
}
