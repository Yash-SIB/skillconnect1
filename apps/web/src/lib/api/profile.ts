import { createMessagingClient } from "./client.ts";
import { isDirectoryOrganization, isEmployeeOrganization, type DirectoryOrganization, type EmployeeOrganization } from "./organization.ts";

export type Availability = "active" | "away";
export type PublicProfile = { id: string; display_name: string; availability: Availability; status: string };
export type DirectoryProfile = PublicProfile & { departments: string[]; organization: DirectoryOrganization };
export type NotificationPause = { paused_until: string | null };
export type EmployeeProfile = PublicProfile & {
  email: string; phone: string; biography: string; timezone: string; departments: string[];
  workspace_joined_at: string; notifications: NotificationPause;
  organization: EmployeeOrganization;
};
export type ProfileUpdate = Partial<Pick<EmployeeProfile, "display_name" | "status" | "phone" | "biography" | "timezone">>;
export type ProfileRole = { assignment_id: string; name: string; scope: "workspace" | "department" | "channel"; scope_name: string };

const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const strings = (value: Record<string, unknown>, keys: string[]) => keys.every(key => typeof value[key] === "string");
const timestamp = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));

function publicProfile(value: unknown): value is PublicProfile {
  return record(value) && strings(value, ["id", "display_name", "status"]) && (value.availability === "active" || value.availability === "away");
}

function notifications(value: unknown): value is NotificationPause {
  return record(value) && (value.paused_until === null || timestamp(value.paused_until));
}

function employeeProfile(value: unknown): value is EmployeeProfile {
  return record(value) && strings(value, ["email", "phone", "biography", "timezone"]) &&
    timestamp(value.workspace_joined_at) && notifications(value.notifications) &&
    Array.isArray(value.departments) && value.departments.every(department => typeof department === "string") && isEmployeeOrganization(value.organization) && publicProfile(value);
}

export function isDirectoryProfile(value: unknown): value is DirectoryProfile {
  return record(value) && isDirectoryOrganization(value.organization) && Array.isArray(value.departments) && value.departments.every(department => typeof department === "string") && publicProfile(value);
}

function roles(value: unknown): value is ProfileRole[] {
  return Array.isArray(value) && value.every(role => record(role) && strings(role, ["assignment_id", "name", "scope_name"]) &&
    (role.scope === "channel" || role.scope === "department" || role.scope === "workspace"));
}

export function createProfileClient(workspace: string, fetcher?: typeof fetch) {
  const { request } = createMessagingClient(fetcher);
  const path = (route: string, query: Record<string, string> = {}) =>
    "/api/v1/" + route + "?" + new URLSearchParams({ workspace_id: workspace, ...query });
  return {
    own: (signal?: AbortSignal) => request(path("me/profile"), employeeProfile, signal),
    update: (input: ProfileUpdate) => request(path("me/profile"), employeeProfile, undefined, input, "PATCH"),
    directoryMember: (id: string, signal: AbortSignal) =>
      request(path("employees/" + encodeURIComponent(id) + "/profile", { view: "organization" }), isDirectoryProfile, signal),
    member: (id: string, conversation: string, signal: AbortSignal) =>
      request(path("members/" + encodeURIComponent(id) + "/profile", { conversation_id: conversation }), publicProfile, signal),
    availability: (availability: Availability) => request(path("me/availability"), employeeProfile, undefined, { availability }, "PUT"),
    notifications: (signal?: AbortSignal) => request(path("me/notifications"), notifications, signal),
    pause: (paused_until: string) => request(path("me/notifications/pause"), notifications, undefined, { paused_until }, "PUT"),
    resume: () => request(path("me/notifications/pause"), notifications, undefined, undefined, "DELETE"),
    roles: (signal: AbortSignal) => request(path("me/roles"), roles, signal),
  };
}

export type ProfileClient = ReturnType<typeof createProfileClient>;
