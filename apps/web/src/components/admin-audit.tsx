import { useEffect, useState } from "react";
import type { AdminMember, AdminRole, AuditEntry, Department, createAdministration } from "@/lib/api/administration";
import type { Conversation } from "@/lib/workspace/models";
import { AdminTable } from "./admin-directory";

type API = ReturnType<typeof createAdministration>;
type AuditPage = Awaited<ReturnType<API["audit"]>>;

function eventName(action: string) {
  return action.replace(/[._]+/g, " ").replace(/^./, initial => initial.toUpperCase());
}

export function AdminAudit({ api, workspaceAccess, departments, employees, roles, conversations, revision, checking, onError }: {
  api: API; workspaceAccess: boolean; departments: Department[]; employees?: AdminMember[]; roles?: AdminRole[];
  conversations: Conversation[]; revision: number; checking: boolean; onError: (error: unknown) => void;
}) {
  const [selectedScope, selectScope] = useState("");
  const available = departments.filter(item => item.can_read_audit);
  const scope = available.some(item => item.id === selectedScope) ? selectedScope : workspaceAccess ? "" : available[0]?.id ?? "";
  const [action, setAction] = useState("");
  const [date, setDate] = useState("");
  const [result, setResult] = useState<{ key: string; page: AuditPage }>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [errorKey, setErrorKey] = useState("");
  const key = revision + ":" + scope;
  const authorized = workspaceAccess || Boolean(scope);
  const page = !checking && authorized && result?.key === key ? result.page : undefined;

  useEffect(() => {
    if (checking || !authorized) return;
    const controller = new AbortController();
    api.audit("", scope, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ key, page: value });
    }, error => {
      if (!controller.signal.aborted) { setErrorKey(key); onError(error); }
    });
    return () => controller.abort();
  }, [api, authorized, checking, key, onError, scope]);

  const actors = new Map(employees?.map(item => [item.id, item.display_name]));
  const targets = new Map([
    ...actors, ...(roles ?? []).map(item => [item.id, item.name] as const),
    ...departments.map(item => [item.id, item.name] as const),
    ...conversations.filter(item => !item.person).map(item => [item.id, "#" + item.name] as const),
  ]);
  const actions = [...new Set(page?.entries.map(item => item.action) ?? [])].sort();
  const entries = page?.entries.filter(item => {
    const created = new Date(item.created_at);
    const localDate = [created.getFullYear(), String(created.getMonth() + 1).padStart(2, "0"), String(created.getDate()).padStart(2, "0")].join("-");
    return (!action || item.action === action) && (!date || date === localDate);
  });

  async function loadOlder() {
    if (!page?.next_cursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const older = await api.audit(page.next_cursor, scope);
      setResult(current => current?.key === key && current.page === page
        ? { key, page: { ...older, entries: [...page.entries, ...older.entries] } }
        : current);
    } catch (error) { onError(error); }
    finally { setLoadingOlder(false); }
  }

  return <section className="admin-card admin-flow">
    <div><h2>Audit activity</h2><p className="admin-muted">Review administrative changes in the scopes you can access.</p></div>
    <div className="admin-filter-grid">
      <label>Scope<select value={scope} onChange={event => { selectScope(event.target.value); setResult(undefined); setAction(""); }}>
        {workspaceAccess && <option value="">Workspace</option>}
        {available.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Action<select value={action} onChange={event => setAction(event.target.value)}>
        <option value="">All actions</option>{actions.map(item => <option value={item} key={item}>{eventName(item)}</option>)}</select></label>
      <label>Date<input type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
    </div>
    <p className="admin-muted">Action and date filter the loaded events. Load older events to extend the results.</p>
    {!page ? errorKey !== key && <p role="status">Loading audit events…</p> :
      !entries?.length ? <p className="admin-empty">{action || date ? "No loaded events match these filters." : "No audit events in this scope."}</p> :
      <AdminTable name="Audit events" columns={["Action", "Actor", "Target", "Date and time", "Scope", "Details"]}>
        {entries.map(item => {
          const department = item.details?.department_id ?? scope;
          const scopeLabel = department ? departments.find(entry => entry.id === department)?.name ?? "Department" : "Workspace";
          return <tr key={item.id}><th scope="row">{eventName(item.action)}</th>
            <td>{actors.get(item.actor_id) || item.actor_id || "Unavailable"}</td>
            <td>{targets.get(item.target_id) || item.target_id || "—"}</td>
            <td><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time></td>
            <td>{scopeLabel}</td><td><details><summary>Details</summary><AuditDetails entry={item} /></details></td>
          </tr>;
        })}
      </AdminTable>}
    {page?.next_cursor && <div><button type="button" className="secondary-button" disabled={loadingOlder}
      onClick={() => void loadOlder()}>{loadingOlder ? "Loading older events…" : "Load older events"}</button></div>}
  </section>;
}

function AuditDetails({ entry }: { entry: AuditEntry }) {
  const change = entry.details?.change;
  const values = Object.entries(change?.after ?? {}).filter(([, value]) => typeof value === "number" || typeof value === "boolean");
  return <div className="admin-audit-details">
    {values.length > 0 && <dl>{values.map(([name, value]) => {
      const previous = change?.before?.[name];
      return <div key={name}><dt>{name.replaceAll("_", " ")}</dt>
        <dd>{typeof previous === "number" || typeof previous === "boolean" ? String(previous) + " → " : ""}{String(value)}</dd></div>;
    })}</dl>}
    {entry.request_id ? <small>Request {entry.request_id}</small> : values.length === 0 && <small>No additional details.</small>}
  </div>;
}
