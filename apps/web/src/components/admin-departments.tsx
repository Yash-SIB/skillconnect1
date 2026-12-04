import { useState } from "react";
import type { AdminMember, Department, createAdministration } from "@/lib/api/administration";
import { type AdminMutation } from "./admin-role-editor";
import { AdminPagination, AdminPerson, AdminRoleSummary, AdminStatus, AdminTable, directoryPageSize, useAssignmentRows, useDepartmentOverviews } from "./admin-directory";
import { Icon } from "./icon";

export function AdminDepartments({ api, departments, employees, capabilities, revision, mutate, onError }: {
  api: ReturnType<typeof createAdministration>; departments: Department[]; employees?: AdminMember[];
  capabilities: string[]; revision: number; mutate: AdminMutation; onError: (error: unknown) => void;
}) {
  const [selected, select] = useState("");
  const [editing, edit] = useState(false);
  const [page, setPage] = useState(0);
  const [memberPage, setMemberPage] = useState(0);
  const department = departments.find(item => item.id === selected);
  const start = page * directoryPageSize;
  const cards = departments.slice(start, start + directoryPageSize);
  const lookups = department && !cards.some(item => item.id === department.id) ? [department, ...cards] : cards;
  const overviews = useDepartmentOverviews(api, lookups, revision, true, onError);
  const overview = overviews?.[selected];
  const canRead = capabilities.includes("role.list");
  const canAdd = capabilities.includes("department.member.add");
  const canRemove = capabilities.includes("department.member.remove");
  const members = overview?.members ?? [];
  const activePage = Math.min(memberPage, Math.max(0, Math.ceil(members.length / directoryPageSize) - 1));
  const memberRows = members.slice(activePage * directoryPageSize, (activePage + 1) * directoryPageSize);
  const roles = useAssignmentRows(api, memberRows, canRead, revision, onError);

  return <div className="admin-flow">
    <section className="admin-card">
      <div className="admin-section-title"><div><h2>Departments</h2><p className="admin-muted">Organize employees and review department channels.</p></div>
        <button type="button" className="primary-button" onClick={() => { select(""); edit(true); }}>Create department</button>
      </div>
      {!departments.length && <p className="admin-empty">No departments yet.</p>}
      <div className="admin-card-grid">{cards.map(item => <button type="button" key={item.id} className="admin-list-button"
        aria-pressed={selected === item.id} onClick={() => { select(item.id); edit(false); setMemberPage(0); }}>
        <strong>{item.name}</strong>
        <span>{item.description || "No description"}</span>
        <small>{overviews?.[item.id] ? overviews[item.id]?.members.length + " members" : overviews?.[item.id] === null ? "Member count unavailable" : "Loading member count…"}</small>
      </button>)}</div>
      <AdminPagination page={page} total={departments.length} setPage={setPage} />
    </section>
    {editing && <section className="admin-card"><h2>{department ? "Edit " + department.name : "New department"}</h2>
      <form className="channel-form" key={selected} onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void mutate(async () => {
          const result = await api.saveDepartment(selected, { name: String(data.get("name")), description: String(data.get("description")) });
          if (result) select(result.id);
          setMemberPage(0);
          edit(false);
        }, selected ? "Department updated." : "Department created.");
      }}>
        <label>Name<input name="name" defaultValue={department?.name} maxLength={80} required /></label>
        <label>Description<textarea name="description" defaultValue={department?.description} maxLength={500} /></label>
        <div className="admin-row"><button className="primary-button">Save department</button>
          <button type="button" className="secondary-button" onClick={() => edit(false)}>Cancel</button></div>
      </form>
    </section>}
    {department && <section className="admin-card admin-flow" aria-labelledby="admin-department-name">
      <div className="admin-section-title"><div><h2 id="admin-department-name">{department.name}</h2>
        {department.description && <p className="admin-muted">{department.description}</p>}</div>
        <button type="button" className="secondary-button" onClick={() => edit(true)}>Edit department</button></div>
      <h3>Department members</h3>
      {overview === undefined ? <p role="status">Loading department members…</p> : overview === null ? <p>Department details are unavailable.</p> : <>
        {!members.length ? <p className="admin-empty">No members yet.</p> : <AdminTable name="Department members" columns={["Employee", "Roles", "Status", "Actions"]}>
          {memberRows.map(item => <tr key={item.id}><th scope="row"><AdminPerson employee={item} /></th>
            <td><AdminRoleSummary assignments={roles?.[item.id]} department={selected} canRead={canRead} /></td>
            <td><AdminStatus active={item.active} /></td>
            <td>{canRemove && <button type="button" className="secondary-button" aria-label={"Remove " + item.display_name}
              onClick={() => {
                if (window.confirm("Remove " + item.display_name + " and their role assignments in this department?")) {
                  void mutate(() => api.departmentMember(selected, item.id, false), "Department membership removed.");
                }
              }}>Remove</button>}</td></tr>)}
        </AdminTable>}
        <AdminPagination page={activePage} total={members.length} setPage={setMemberPage} />
        {canAdd && <form className="admin-row admin-inline-form" onSubmit={event => {
          event.preventDefault();
          const target = new FormData(event.currentTarget).get("employee");
          if (typeof target === "string" && target) void mutate(() => api.departmentMember(selected, target, true), "Department membership added.");
        }}>
          <label>Employee<select name="employee" required defaultValue=""><option value="">Choose an employee</option>
            {employees?.filter(item => item.active && !members.some(member => member.id === item.id)).map(item =>
              <option key={item.id} value={item.id}>{item.display_name}</option>)}</select></label>
          <button className="secondary-button">Add member</button>
        </form>}
        <div className="admin-department-channels"><h3>Visible department channels</h3>
          {overview.channels.length ? <ul>{overview.channels.map(item =>
            <li key={item.id}><Icon name="hash" />{item.name}</li>)}</ul> : <p className="admin-empty">No visible channels in this department.</p>}</div>
      </>}
    </section>}
  </div>;
}
