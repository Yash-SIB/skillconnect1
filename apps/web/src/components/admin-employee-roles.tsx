import { useEffect, useState } from "react";
import type { AdminMember, AdminRole, Assignment, Department, createAdministration } from "@/lib/api/administration";
import { assignmentScopes, type AssignmentScope } from "@/lib/workspace/administration-form";
import type { Conversation } from "@/lib/workspace/models";
import { RoleBadge, type AdminMutation } from "./admin-role-editor";
import { AdminPerson, AdminStatus } from "./admin-directory";
import { organizationFields } from "@/lib/api/organization";
import { ProfileDetails } from "./employee-profile-panel";

export function EmployeeRoles({ api, employee, roles, departments, conversations, capabilities, revision, mutate, onError, close }: {
  api: ReturnType<typeof createAdministration>;
  employee: AdminMember;
  roles?: AdminRole[];
  departments: Department[];
  conversations: Conversation[];
  capabilities: string[];
  revision: number;
  mutate: AdminMutation;
  onError: (error: unknown) => void;
  close: () => void;
}) {
  const [assignmentResult, setAssignments] = useState<{ revision: number; value: Assignment[] }>();
  const assignments = assignmentResult?.revision === revision ? assignmentResult.value : undefined;
  const [roleId, setRole] = useState("");
  const [scope, setScope] = useState<AssignmentScope>("workspace");
  const [scopeId, setScopeId] = useState("");
  const [membership, setMembership] = useState<{ id: string; revision: number; result: boolean | "unavailable" }>();
  const [preview, setPreview] = useState<{ key: string; allowed: boolean }>();
  const canRead = capabilities.includes("role.list");
  const canGrant = capabilities.includes("role.assign") && employee.active;
  const canRevoke = capabilities.includes("role.revoke");
  const role = roles?.find(item => item.id === roleId);
  const department = scope === "department" ? scopeId : "";
  const channel = scope === "channel" ? scopeId : "";
  const key = [roleId, scope, scopeId, revision].join(":");
  const scopeSelected = scope === "workspace" || Boolean(scopeId);
  const currentMembership = membership?.id === department && membership.revision === revision ? membership.result : undefined;
  const departmentVerified = !department || currentMembership === true;
  const allowed = canGrant && scopeSelected && departmentVerified && preview?.key === key && preview.allowed;

  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    api.assignments(employee.id, controller.signal).then(value => {
      if (!controller.signal.aborted) setAssignments({ revision, value });
    }, error => { if (!controller.signal.aborted) onError(error); });
    return () => controller.abort();
  }, [api, canRead, employee.id, onError, revision]);

  useEffect(() => {
    if (!department || !canGrant) return;
    const controller = new AbortController();
    api.department(department, controller.signal).then(value => {
      if (!controller.signal.aborted) setMembership({ id: department, revision, result: value.members.some(member => member.id === employee.id && member.active) });
    }, error => {
      if (!controller.signal.aborted) { setMembership({ id: department, revision, result: "unavailable" }); onError(error); }
    });
    return () => controller.abort();
  }, [api, canGrant, department, employee.id, onError, revision]);

  useEffect(() => {
    if (!roleId || !scopeSelected || !canGrant || !departmentVerified) return;
    const controller = new AbortController();
    api.canAssign(employee.id, roleId, department, channel, controller.signal).then(value => {
      if (!controller.signal.aborted) setPreview({ key, allowed: value });
    }, error => {
      if (!controller.signal.aborted) { setPreview({ key, allowed: false }); onError(error); }
    });
    return () => controller.abort();
  }, [api, canGrant, channel, department, departmentVerified, employee.id, key, onError, roleId, scopeSelected]);

  function selectRole(id: string) {
    setRole(id);
    const definition = roles?.find(item => item.id === id);
    setScope(definition ? assignmentScopes(definition)[0] ?? "workspace" : "workspace");
    setScopeId("");
    setMembership(undefined);
    setPreview(undefined);
  }

  function scopeLabel(item: Assignment) {
    if (item.department_id) return "Department · " + (departments.find(d => d.id === item.department_id)?.name ?? "Unavailable");
    if (item.channel_id) return "Channel · " + (conversations.find(c => c.id === item.channel_id)?.name ?? "Unavailable");
    return "Workspace";
  }

  return <section className="admin-card admin-employee-details" aria-label={employee.display_name + " role details"}>
    <div className="admin-section-title"><div><h2><AdminPerson employee={employee} /></h2><AdminStatus active={employee.active} /></div>
      <button type="button" className="secondary-button" onClick={close}>Close details</button></div>
    {employee.organization && capabilities.includes("member.view") && <section className="admin-flow" aria-label="Read-only organization information">
      <h4>Organization information</h4><p className="admin-muted">Read-only. Organization-field editing is pending approval.</p>
      <ProfileDetails fields={organizationFields(employee.organization)} />
    </section>}
    {canRead && <>
      <h4>Assigned roles</h4>
      {assignments === undefined ? <p role="status">Loading assigned roles…</p> : assignments.length === 0 ? <p>No roles assigned.</p> :
        <ul className="channel-list">{assignments.map(item => {
          const definition = roles?.find(candidate => candidate.id === item.role_id);
          return <li key={item.id}>
            <div><RoleBadge name={item.name} color={item.color} /><small>{scopeLabel(item)}</small>
              {definition && <details><summary>Permissions granted by this role</summary>
                <p>{definition.permissions.length ? definition.permissions.join(", ") : "This role grants no permissions."}</p>
              </details>}
            </div>
            {canRevoke && definition && assignmentScopes(definition).length > 0 &&
              <button type="button" className="secondary-button" aria-label={"Revoke " + item.name + " (" + scopeLabel(item) + ")"}
                onClick={() => {
                  if (window.confirm("Revoke " + item.name + " from " + employee.display_name + "?")) {
                    void mutate(() => api.revoke(employee.id, item.id), "Role revoked.");
                  }
                }}>Revoke</button>}
          </li>;
        })}</ul>}
      <p className="admin-muted">Assignments are cumulative. Adding a role leaves existing assignments in place. Effective access also depends on each scope, membership, and channel policy.</p>
    </>}
    {canGrant && <form className="channel-form" onSubmit={event => {
      event.preventDefault();
      if (allowed && window.confirm("Assign " + role?.name + " to " + employee.display_name + "? Existing roles will remain assigned.")) void mutate(async () => {
        await api.assign(employee.id, roleId, department, channel);
        selectRole("");
      }, "Role assigned.");
    }}>
      <h3>Assign role</h3>
      <label>Role to assign<select required value={roleId} onChange={event => selectRole(event.target.value)}>
        <option value="">Choose a role</option>
        {roles?.filter(item => assignmentScopes(item).length > 0).map(item => <option key={item.id} value={item.id}>{item.name} · {item.rank}</option>)}
      </select></label>
      {role && <label>Assignment scope<select value={scope} onChange={event => {
        setScope(event.target.value as AssignmentScope);
        setScopeId("");
        setMembership(undefined);
        setPreview(undefined);
      }}>
        {assignmentScopes(role).map(item => <option key={item} value={item}>{item[0].toUpperCase() + item.slice(1)}</option>)}
      </select></label>}
      {role && scope === "department" && <>
        <label>Department scope<select required value={scopeId} onChange={event => {
          setScopeId(event.target.value); setMembership(undefined); setPreview(undefined);
        }}>
          <option value="">Choose a department</option>
          {departments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        {!departments.length && <p>Create the department in the Departments tab, then return to this employee.</p>}
        {department && currentMembership === undefined && <p role="status">Checking department membership…</p>}
        {department && currentMembership === true && <p role="status">
          {employee.display_name} is a member of {departments.find(item => item.id === department)?.name}.
        </p>}
        {department && currentMembership === "unavailable" && <p>Department membership could not be verified.</p>}
        {department && currentMembership === false && <>
          <p>{employee.display_name} must be an active member of the selected department before assignment.</p>
          {capabilities.includes("department.member.add") && <button type="button" className="secondary-button"
            onClick={() => void mutate(() => api.departmentMember(department, employee.id, true), "Department membership added.")}>
            Add {employee.display_name} to {departments.find(item => item.id === department)?.name}
          </button>}
        </>}
      </>}
      {role && scope === "channel" && <label>Channel scope<select required value={scopeId} onChange={event => {
        setScopeId(event.target.value); setPreview(undefined);
      }}>
        <option value="">Choose a channel</option>
        {conversations.filter(item => !item.person).map(item => <option key={item.id} value={item.id}>#{item.name}</option>)}
      </select></label>}
      {role && scopeSelected && departmentVerified && preview?.key !== key && <p role="status">Checking whether you can assign this role…</p>}
      {role && scopeSelected && departmentVerified && preview?.key === key && !preview.allowed && <p>You cannot assign this role to this employee in the selected scope.</p>}
      {allowed && <p className="admin-preview" role="status">The server confirmed you can delegate this role in the selected scope.</p>}
      <div><button className="primary-button" disabled={!allowed}>Assign role</button></div>
    </form>}
    {capabilities.includes(employee.active ? "member.deactivate" : "member.activate") &&
      assignments && !assignments.some(item => roles?.some(definition => definition.id === item.role_id && definition.system && definition.rank === 100)) &&
      <button type="button" className="secondary-button" onClick={() => {
        if (window.confirm(employee.active ? "Deactivate this employee and revoke current sessions?" : "Activate this employee?")) {
          void mutate(() => api.setActive(employee.id, !employee.active));
        }
      }}>{employee.active ? "Deactivate employee" : "Activate employee"}</button>}
  </section>;
}
