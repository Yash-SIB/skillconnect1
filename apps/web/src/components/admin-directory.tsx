import { useEffect, useState, type ReactNode } from "react";
import type { AdminMember, Assignment, Department, createAdministration } from "@/lib/api/administration";
import { RoleBadge } from "./admin-role-editor";

type API = ReturnType<typeof createAdministration>;
type Overview = Awaited<ReturnType<API["department"]>>;
type AssignmentResults = Record<string, Assignment[] | null>;
export const directoryPageSize = 12;

export function AdminPerson({ employee }: { employee: AdminMember }) {
  const initials = employee.display_name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase();
  return <span className="admin-person"><span className="admin-avatar" aria-hidden="true">{initials || "?"}</span>{employee.display_name}</span>;
}

export function AdminTable({ name, columns, children }: { name: string; columns: string[]; children: ReactNode }) {
  return <div className="admin-table-scroll" tabIndex={0} role="region" aria-label={name}>
    <table className="admin-table"><thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}

export function useAssignmentRows(api: API, employees: AdminMember[], canRead: boolean, revision: number, onError: (error: unknown) => void) {
  const ids = employees.map(item => item.id).join(",");
  const [result, setResult] = useState<{ key: string; rows: AssignmentResults }>();
  const key = revision + ":" + ids;
  useEffect(() => {
    if (!ids || !canRead) return;
    const controller = new AbortController();
    void Promise.all(ids.split(",").map(async id => {
      try { return [id, await api.assignments(id, controller.signal)] as const; }
      catch (error) {
        if (!controller.signal.aborted) onError(error);
        return [id, null] as const;
      }
    })).then(rows => { if (!controller.signal.aborted) setResult({ key, rows: Object.fromEntries(rows) }); });
    return () => controller.abort();
  }, [api, canRead, ids, key, onError]);
  return canRead && result?.key === key ? result.rows : undefined;
}

export function useDepartmentOverviews(api: API, departments: Department[], revision: number, enabled: boolean, onError: (error: unknown) => void) {
  const ids = departments.map(item => item.id).join(",");
  const key = revision + ":" + ids;
  const [result, setResult] = useState<{ key: string; rows: Record<string, Overview | null> }>();
  useEffect(() => {
    if (!ids || !enabled) return;
    const controller = new AbortController();
    async function load() {
      const rows: Record<string, Overview | null> = {};
      for (const id of ids.split(",")) {
        if (controller.signal.aborted) return;
        try { rows[id] = await api.department(id, controller.signal); }
        catch (error) {
          if (controller.signal.aborted) return;
          rows[id] = null;
          onError(error);
        }
      }
      if (!controller.signal.aborted) setResult({ key, rows });
    }
    void load();
    return () => controller.abort();
  }, [api, enabled, ids, key, onError]);
  return enabled && result?.key === key ? result.rows : undefined;
}

export function AdminRoleSummary({ assignments, department, canRead }: {
  assignments: Assignment[] | null | undefined; department?: string; canRead: boolean;
}) {
  if (!canRead || assignments === null) return <small>Unavailable</small>;
  if (!assignments) return <small>Loading roles…</small>;
  const visible = department ? assignments.filter(item => item.department_id === department || (!item.department_id && !item.channel_id)) : assignments;
  return visible.length ? <div className="admin-badges">{visible.map(item => <RoleBadge key={item.id} name={item.name} color={item.color} />)}</div>
    : <small>No assigned roles</small>;
}

export function AdminPagination({ page, total, setPage }: { page: number; total: number; setPage: (page: number) => void }) {
  const last = Math.max(0, Math.ceil(total / directoryPageSize) - 1);
  if (last === 0) return null;
  return <div className="admin-row admin-pagination">
    <button type="button" className="secondary-button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
    <span>Page {page + 1} of {last + 1}</span>
    <button type="button" className="secondary-button" disabled={page >= last} onClick={() => setPage(page + 1)}>Next</button>
  </div>;
}

export function AdminStatus({ active }: { active: boolean }) {
  return <span className={"admin-status" + (active ? " admin-status-active" : "")}><span aria-hidden="true" />{active ? "Active" : "Inactive"}</span>;
}
