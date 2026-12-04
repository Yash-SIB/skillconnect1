"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { AdminMember, AdminRole, ChannelPolicy, Department, Permission, createAdministration } from "@/lib/api/administration";
import { ApiError } from "@/lib/api/client";
import type { Conversation } from "@/lib/workspace/models";
import { AdminAudit } from "./admin-audit";
import { AdminChannelPolicy } from "./admin-channel-policy";
import { AdminDepartments } from "./admin-departments";
import { AdminEmployees, noEmployeeFilters } from "./admin-employees";
import { RoleEditor, type RoleEditorHandle } from "./admin-role-editor";
import { Icon, type IconName } from "./icon";
import { WorkspaceStatus } from "./workspace-status";

export { RoleBadge } from "./admin-role-editor";

type API = ReturnType<typeof createAdministration>;
const tabs = {
  "Roles & Permissions": "shield",
  Employees: "users",
  Departments: "grid",
  "Channel Permissions": "hash",
  "Audit Logs": "files",
} satisfies Record<string, IconName>;
type Section = keyof typeof tabs;

export function adminSections(capabilities: string[], departments: Department[], hasChannel: boolean): Section[] {
  return (Object.keys(tabs) as Section[]).filter(label => ({
    "Roles & Permissions": capabilities.includes("role.list"),
    Employees: capabilities.includes("member.list"),
    Departments: capabilities.includes("department.manage"),
    "Channel Permissions": hasChannel || capabilities.includes("channel.manage_permissions"),
    "Audit Logs": capabilities.includes("audit.read") || departments.some(department => department.can_read_audit),
  })[label]);
}

export type AdministrationHandle = { confirmLeave: () => boolean };

export function Administration({ api, capabilities, departments, conversations, policy, close, refresh, failure, checking, sidebarOpen, accessRevision, ref }: {
  api: API; capabilities: string[]; departments: Department[]; conversations: Conversation[];
  policy?: { id: string; value: ChannelPolicy }; close: () => void; refresh: () => void; failure: (error: unknown) => void;
  checking: boolean; sidebarOpen: boolean; accessRevision: number; ref: Ref<AdministrationHandle>;
}) {
  const sections = adminSections(capabilities, departments, Boolean(policy));
  const [chosen, choose] = useState<Section>();
  const section = chosen && sections.includes(chosen) ? chosen : sections[0];
  const [loadedRoles, setRoles] = useState<AdminRole[]>();
  const [loadedPermissions, setPermissions] = useState<Permission[]>();
  const [directory, setDirectory] = useState<{ key: string; members: AdminMember[] }>();
  const [filters, setFilters] = useState(noEmployeeFilters);
  const [problem, setProblem] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const mutating = useRef(false);
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const dataRevision = revision + accessRevision;
  const canRoles = capabilities.includes("role.list");
  const canMembers = capabilities.includes("member.list");
  const roles = canRoles ? loadedRoles : undefined;
  const permissions = canRoles ? loadedPermissions : undefined;
  const { search, department_id, role_id, status } = section === "Employees" ? filters : noEmployeeFilters;
  const employeeKey = JSON.stringify([search, department_id, role_id, status]);
  const employees = canMembers && directory?.key === employeeKey ? directory.members : undefined;
  const editor = useRef<RoleEditorHandle>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const confirmLeave = () => !mutating.current && (editor.current?.confirmDiscard() ?? true);
  useImperativeHandle(ref, () => ({ confirmLeave }));

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && !sidebarOpen
        && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        close();
      }
    }
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [close, sidebarOpen]);

  const reportError = useCallback((error: unknown) => {
    failure(error);
    setProblem(error);
  }, [failure]);

  useEffect(() => {
    if (checking || !canRoles) return;
    const controller = new AbortController();
    const onError = (error: unknown) => { if (!controller.signal.aborted) reportError(error); };
    api.roles(controller.signal).then(value => { if (!controller.signal.aborted) setRoles(value); }, onError);
    api.permissions(controller.signal).then(value => { if (!controller.signal.aborted) setPermissions(value); }, onError);
    return () => controller.abort();
  }, [api, canRoles, checking, dataRevision, reportError]);

  useEffect(() => {
    if (!canMembers || checking || !section || section === "Roles & Permissions" || section === "Channel Permissions") return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.members(search, controller.signal, { department_id, role_id, status }).then(members => {
        if (!controller.signal.aborted) setDirectory({ key: employeeKey, members });
      }, error => { if (!controller.signal.aborted) reportError(error); });
    }, 160);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, canMembers, checking, dataRevision, department_id, employeeKey, reportError, role_id, search, section, status]);

  async function mutate(operation: () => Promise<unknown>, message = "Changes saved.") {
    if (mutating.current) return;
    mutating.current = true;
    setBusy(true);
    clearFeedback();
    try {
      await operation();
      setRevision(value => value + 1);
      refresh();
      setNotice(message);
    } catch (error) { reportError(error); }
    finally { mutating.current = false; setBusy(false); }
  }

  function clearFeedback() { setNotice(""); setProblem(undefined); }

  return <main className="admin-panel" id="workspace-administration" aria-labelledby="admin-heading" aria-busy={checking}>
    <div className="admin-panel-inner">
      <header className="admin-panel-header">
        <div className="admin-header-title">
          <span className="admin-header-icon" aria-hidden="true"><Icon name="shield" /></span>
          <div><h1 id="admin-heading" ref={heading} tabIndex={-1}>Workspace Administration</h1>
            <p>Manage access, employees, and activity across your Skillinabox workspace.</p></div>
        </div>
        <button type="button" className="secondary-button" disabled={busy} onClick={close}>Back to workspace</button>
      </header>
      {checking && <p className="admin-feedback" role="status">Checking administration access…</p>}
      <div hidden={checking}>
        <nav className="admin-tabs" aria-label="Administration sections">{sections.map(label =>
          <button type="button" className="admin-tab" key={label} aria-current={section === label ? "page" : undefined}
            disabled={busy} onClick={() => {
              if (label !== section && confirmLeave()) { choose(label); clearFeedback(); }
            }}><Icon name={tabs[label]} />{label}</button>)}
        </nav>
        {(busy || notice) && <p className="admin-feedback" role="status">{busy ? "Saving changes…" : notice}</p>}
        {problem !== undefined && (problem instanceof ApiError && [400, 409].includes(problem.status ?? 0) && problem.detail
          ? <div className="workspace-state" role="alert"><p>{problem.detail}</p></div> : <WorkspaceStatus error={problem} />)}
        <fieldset className="admin-fields" disabled={busy} aria-label={section}>
          {section === "Roles & Permissions" && <RoleEditor api={api} roles={roles} permissions={permissions}
            mutate={mutate} capabilities={capabilities} ref={editor} onReset={clearFeedback} />}
          {section === "Employees" && <AdminEmployees api={api} employees={employees} roles={roles} departments={departments}
            conversations={conversations} filters={filters} setFilters={setFilters} capabilities={capabilities}
            revision={dataRevision} mutate={mutate} onError={reportError} />}
          {section === "Departments" && <AdminDepartments api={api} departments={departments} employees={employees}
            capabilities={capabilities} revision={dataRevision} mutate={mutate} onError={reportError} />}
          {section === "Channel Permissions" && <AdminChannelPolicy api={api} conversations={conversations} initial={policy}
            roles={roles} departments={departments} revision={dataRevision} checking={checking} mutate={mutate} onError={reportError} />}
          {section === "Audit Logs" && <AdminAudit api={api} workspaceAccess={capabilities.includes("audit.read")}
            departments={departments} employees={employees} roles={roles} conversations={conversations}
            revision={dataRevision} checking={checking} onError={reportError} />}
        </fieldset>
      </div>
    </div>
  </main>;
}
