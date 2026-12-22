import { createMessagingClient } from "./client";
import { isEmployeeOrganization, type EmployeeOrganization } from "./organization";

export type AdminRole = { id: string; revision:string; name: string; description: string; color: string; rank: number; assigned_members:number; system: boolean; permissions: string[]; can_assign?: boolean };
export type AdminMember = { id: string; display_name: string; active: boolean; organization?: EmployeeOrganization };
export type Department = { id: string; name: string; description: string; can_create_channels: boolean; can_read_audit: boolean };
export type Assignment = { id: string; role_id: string; name: string; color: string; department_id: string | null; channel_id: string | null };
export type Override = { role_id: string; permission: string; allowed: boolean };
export type ChannelPolicy = { revision:string; department_id: string; visibility: "public" | "private"; protected: boolean; announcement_only: boolean; archived: boolean; required_roles: string[]; overrides: Override[] };
export type Permission = { key: string; category: string; enabled: boolean };
export type AuditEntry = { id: string; created_at: string; action: string; actor_id: string; target_id: string; request_id: string; details?: {department_id?: string; change?: {before?:Record<string,boolean|number>;after?:Record<string,boolean|number>}} };
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const stringFields = (record: Record<string, unknown>, fields: string[]) => fields.every(field => typeof record[field] === "string");
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every(key => typeof key === "string");
const list = <T>(guard: (value: unknown) => value is T) => (value: unknown): value is T[] => Array.isArray(value) && value.every(guard);
const isRole = (value: unknown): value is AdminRole => isRecord(value) && stringFields(value, ["id", "revision", "name", "description", "color"]) &&
  typeof value.rank === "number" && typeof value.assigned_members === "number" && typeof value.system === "boolean" && isStrings(value.permissions) &&
  (value.can_assign === undefined || typeof value.can_assign === "boolean");
const isDepartment = (value: unknown): value is Department => isRecord(value) && stringFields(value, ["id", "name", "description"]) &&
  typeof value.can_create_channels === "boolean" && typeof value.can_read_audit === "boolean";
const isMember = (value: unknown): value is AdminMember => isRecord(value) && stringFields(value, ["id", "display_name"]) && typeof value.active === "boolean" &&
  (value.organization === undefined || isEmployeeOrganization(value.organization));
const isPermission = (value: unknown): value is Permission => isRecord(value) && stringFields(value, ["key", "category"]) && typeof value.enabled === "boolean";
const isAssignment = (value: unknown): value is Assignment => isRecord(value) && stringFields(value, ["id", "role_id", "name", "color"]) &&
  [value.department_id, value.channel_id].every(id => id === null || typeof id === "string");
const isOverride = (value: unknown): value is Override => isRecord(value) && stringFields(value, ["role_id", "permission"]) && typeof value.allowed === "boolean";
const isPolicy = (value: unknown): value is ChannelPolicy => isRecord(value) && typeof value.revision === "string" && typeof value.department_id === "string" &&
  (value.visibility === "public" || value.visibility === "private") &&
  [value.protected, value.announcement_only, value.archived].every(flag => typeof flag === "boolean") &&
  isStrings(value.required_roles) && list(isOverride)(value.overrides);
const isAudit = (value: unknown): value is AuditEntry => isRecord(value) && stringFields(value, ["id", "created_at", "action", "actor_id", "target_id", "request_id"]);
const voidOrID = (value: unknown): value is { id: string } | undefined => value === undefined || (isRecord(value) && typeof value.id === "string");

export function createAdministration(workspace: string) {
  const { request } = createMessagingClient();
  const path = (route: string, filters: Record<string, string> = {}) => "/api/v1/" + route + "?" + new URLSearchParams({ workspace_id: workspace, ...filters });
  const id = (value: string) => encodeURIComponent(value);
  return {
    capabilities: (signal?: AbortSignal) => request(path("me/permissions"), isStrings, signal),
    conversation: (channel: string,signal?: AbortSignal) => request(path("conversations/" + id(channel) + "/capabilities"),isStrings,signal),
    roles: (signal?: AbortSignal) => request(path("roles"), list(isRole), signal),
    async role(role: string, signal?: AbortSignal) {
      return (await request(path("roles/" + id(role)), list(isRole), signal))[0];
    },
    async canAssign(employee: string, role: string, department: string, channel: string, signal: AbortSignal) {
      const filters = { assignment_employee_id: employee, department_id: department, channel_id: channel };
      const [preview] = await request(path("roles/" + id(role), filters), list(isRole), signal);
      return preview?.can_assign === true;
    },
    permissions: (signal?: AbortSignal) => request(path("permissions"), list(isPermission), signal),
    departments: (signal?: AbortSignal) => request(path("departments"), list(isDepartment), signal),
    members: (q: string, signal?: AbortSignal, filters?: {department_id:string;role_id:string;status:string}) => request(path("members", { q, ...filters }), list(isMember), signal),
    department: (department:string, signal?:AbortSignal) => request(path("departments/"+id(department)+"/overview"),
      (value):value is {members:AdminMember[];channels:{id:string;name:string}[]} => isRecord(value) && list(isMember)(value.members) &&
        Array.isArray(value.channels) && value.channels.every(ch=>isRecord(ch)&&stringFields(ch,["id","name"])),signal),
    assignments: (employee: string, signal?: AbortSignal) => request(path("members/" + id(employee) + "/roles"), list(isAssignment), signal),
    policy: (channel: string, signal?: AbortSignal) => request(path("channels/" + id(channel) + "/permissions"), isPolicy, signal),
    audit: (before: string, department: string, signal?: AbortSignal) => request(path("audit-logs", { before, department_id: department }),
      (value): value is { entries: AuditEntry[]; next_cursor: string } => isRecord(value) && list(isAudit)(value.entries) && typeof value.next_cursor === "string", signal),
    saveRole: (role: string, input: Omit<AdminRole, "id" | "system" | "assigned_members" | "can_assign">) => request(path("roles" + (role ? "/" + id(role) : "")), voidOrID,
      undefined, input, role ? "PATCH" : "POST"),
    disableRole: (role: string) => request(path("roles/" + id(role)), voidOrID, undefined, undefined, "DELETE"),
    saveDepartment: (department: string, input: Pick<Department, "name" | "description">) => request(path("departments" + (department ? "/" + id(department) : "")),
      voidOrID, undefined, input, department ? "PATCH" : "POST"),
    departmentMember: (department: string, employee: string, add: boolean) =>
      request(path("departments/" + id(department) + "/members/" + id(employee)), voidOrID, undefined, undefined, add ? "PUT" : "DELETE"),
    setActive: (employee: string, active: boolean) =>
      request(path("members/" + id(employee) + (active ? "/activate" : "/deactivate")), voidOrID, undefined, undefined, "POST"),
    assign: (employee: string, role: string, department: string, channel: string) =>
      request(path("members/" + id(employee) + "/roles"), voidOrID, undefined, { role_id: role, department_id: department, channel_id: channel }),
    revoke: (employee: string, assignment: string) =>
      request(path("members/" + id(employee) + "/roles/" + id(assignment)), voidOrID, undefined, undefined, "DELETE"),
    updateChannel: (channel:string, name:string, description:string) => request(path("channels/" + id(channel)),voidOrID,undefined,{name,description},"PATCH"),
    archive: (channel: string) => request(path("channels/" + id(channel) + "/archive"),voidOrID,undefined,undefined,"POST"),
    savePolicy: (channel: string, policy: ChannelPolicy) =>
      request(path("channels/" + id(channel) + "/permissions"), voidOrID, undefined, policy, "PUT"),
  };
}
