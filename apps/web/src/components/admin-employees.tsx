import { useState, type ComponentProps } from "react";
import type { AdminMember, AdminRole, Department } from "@/lib/api/administration";
import { EmployeeRoles } from "./admin-employee-roles";
import { AdminPagination, AdminPerson, AdminRoleSummary, AdminStatus, AdminTable, directoryPageSize, useAssignmentRows, useDepartmentOverviews } from "./admin-directory";

export type EmployeeFilters = { search: string; department_id: string; role_id: string; status: string };
export const noEmployeeFilters = { search: "", department_id: "", role_id: "", status: "" };

export function AdminEmployees({ employees, roles, departments, filters, setFilters, ...detail }: {
  employees?: AdminMember[]; roles?: AdminRole[]; departments: Department[]; filters: EmployeeFilters;
  setFilters: (value: EmployeeFilters) => void;
} & Omit<ComponentProps<typeof EmployeeRoles>, "employee" | "roles" | "departments" | "close">) {
  const [selected, select] = useState("");
  const [page, setPage] = useState(0);
  const activePage = Math.min(page, Math.max(0, Math.ceil((employees?.length ?? 0) / directoryPageSize) - 1));
  const rows = employees?.slice(activePage * directoryPageSize, (activePage + 1) * directoryPageSize) ?? [];
  const employee = employees?.find(item => item.id === selected);
  const canRead = detail.capabilities.includes("role.list");
  const managesDepartments = detail.capabilities.includes("department.manage");
  const visibleDepartments = departments.filter(item => managesDepartments || item.can_create_channels);
  const assignments = useAssignmentRows(detail.api, rows, canRead, detail.revision, detail.onError);
  const overviews = useDepartmentOverviews(detail.api, visibleDepartments, detail.revision, rows.length > 0 && !filters.department_id, detail.onError);
  const filteredDepartment = departments.find(item => item.id === filters.department_id);
  function update(value: Partial<EmployeeFilters>) {
    setPage(0);
    setFilters({ ...filters, ...value });
  }
  function departmentNames(id: string) {
    if (filteredDepartment) return filteredDepartment.name;
    if (!visibleDepartments.length) return departments.length ? "Unavailable" : "—";
    if (!overviews) return "Loading…";
    const names = visibleDepartments.filter(item => overviews[item.id]?.members.some(member => member.id === id)).map(item => item.name);
    const complete = visibleDepartments.length === departments.length && visibleDepartments.every(item => overviews[item.id]);
    return names.join(", ") || (complete ? "—" : "Unavailable");
  }

  return <div className="admin-flow">
    <section className="admin-card admin-flow" aria-labelledby="admin-employee-list">
      <div><h2 id="admin-employee-list">Employee directory</h2><p className="admin-muted">Find an employee to review status and scoped role assignments.</p></div>
      <div className="admin-filter-grid">
        <label>Search by name<input type="search" maxLength={100} value={filters.search} onChange={event => update({ search: event.target.value })} /></label>
        <label>Department<select value={filters.department_id} onChange={event => update({ department_id: event.target.value })}>
          <option value="">All departments</option>{departments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Role<select value={filters.role_id} disabled={!canRead} onChange={event => update({ role_id: event.target.value })}>
          <option value="">All roles</option>{roles?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Status<select value={filters.status} onChange={event => update({ status: event.target.value })}>
          <option value="">Any status</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
      </div>
      {!employees ? <p role="status">Loading employees…</p> : !employees.length ? <p className="admin-empty">No employees match these filters.</p> :
        <AdminTable name="Employee directory" columns={["Employee", "Department", "Assigned roles", "Status", "Actions"]}>
          {rows.map(item => <tr key={item.id}><th scope="row"><AdminPerson employee={item} /></th>
            <td>{departmentNames(item.id)}</td><td><AdminRoleSummary assignments={assignments?.[item.id]} canRead={canRead} /></td>
            <td><AdminStatus active={item.active} /></td><td>
              <button type="button" className="secondary-button" aria-label={"Manage " + item.display_name}
                aria-pressed={selected === item.id} onClick={() => select(item.id)}>Manage</button>
            </td></tr>)}
        </AdminTable>}
      <AdminPagination page={activePage} total={employees?.length ?? 0} setPage={setPage} />
    </section>
    {employee ? <EmployeeRoles key={employee.id} employee={employee} roles={roles} departments={departments} {...detail}
      close={() => select("")} /> : <p className="admin-empty">Select Manage to review an employee’s roles.</p>}
  </div>;
}
