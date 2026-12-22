import type {
  ApiConversation, ApiErrorResponse, ApiMember, ApiMessage, ApiMessagePage,
  ConversationRequest, HistoryQuery, SendMessageRequest, ApiMeeting, ChannelAction, ChannelSettings, MeetingKind, MeetingSnapshot,
} from "./models.ts";
import { isDirectoryOrganization, type DirectoryEmployee, type DirectoryFilters, type DirectoryPage, type DepartmentOption } from "./organization.ts";

export class ApiError extends Error {
  readonly kind: "http" | "network" | "invalid_response" | "invalid_request";
  readonly status?: number;
  readonly code?: string;
  readonly detail?: string;

  constructor(kind: ApiError["kind"], status?: number, code?: string, detail?: string) {
    super(status === undefined ? kind : `HTTP ${status}`);
    this.name = "ApiError";
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function timestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function conversation(value: unknown): value is ApiConversation {
  if (!record(value) || typeof value.id !== "string" || typeof value.workspace_id !== "string" || !timestamp(value.created_at)) return false;
  if ((value.can_join !== undefined && typeof value.can_join !== "boolean") || (value.member_count !== undefined && (!Number.isSafeInteger(value.member_count) || Number(value.member_count) < 0))) return false;
  if (value.kind === "dm") return typeof value.peer_id === "string";
  return value.kind === "channel" && typeof value.name === "string" &&
    (value.description === undefined || typeof value.description === "string") && (value.visibility === "public" || value.visibility === "private");
}

function member(value: unknown): value is ApiMember {
  return record(value) && typeof value.id === "string" && typeof value.display_name === "string" && (value.availability === undefined || value.availability === "active" || value.availability === "away") && (value.departments === undefined || Array.isArray(value.departments) && value.departments.every(department => typeof department === "string")) && (value.roles === undefined || (Array.isArray(value.roles) &&
    value.roles.every(role => record(role) && typeof role.name === "string" && typeof role.color === "string" && /^#[0-9a-f]{6}$/i.test(role.color))));
}

export function isApiMessage(value: unknown): value is ApiMessage {
  return record(value) && typeof value.id === "string" && typeof value.conversation_id === "string" &&
    typeof value.sender_id === "string" && typeof value.client_id === "string" && typeof value.body === "string" && timestamp(value.created_at) &&
    (value.parent_message_id === undefined || (typeof value.parent_message_id === "string" && uuid.test(value.parent_message_id))) &&
    (value.forwarded_author === undefined || typeof value.forwarded_author === "string") &&
    (value.edited_at === undefined || timestamp(value.edited_at)) &&
    (value.deleted_at === undefined || (timestamp(value.deleted_at) && value.body === "")) &&
    (value.action_version === undefined || (typeof value.action_version === "number" && Number.isSafeInteger(value.action_version) && value.action_version > 0)) &&
    (value.can_edit === undefined || typeof value.can_edit === "boolean") && (value.can_delete === undefined || typeof value.can_delete === "boolean") &&
    (value.reactions === undefined || arrayOf(value.reactions, (item): item is NonNullable<ApiMessage["reactions"]>[number] =>
      record(item) && typeof item.emoji === "string" && typeof item.count === "number" && Number.isSafeInteger(item.count) &&
      item.count > 0 && typeof item.mine === "boolean"));
}

function arrayOf<T>(value: unknown, guard: (item: unknown) => item is T): value is T[] {
  return Array.isArray(value) && value.every(guard);
}

function errorResponse(value: unknown): value is ApiErrorResponse {
  return record(value) && record(value.error) && typeof value.error.code === "string" && typeof value.error.message === "string";
}

const base = "/api/v1/conversations";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function meeting(value: unknown, channel: string): value is ApiMeeting {
  return record(value) && typeof value.id === "string" && uuid.test(value.id) &&
    value.conversation_id === channel.toLowerCase() && (value.kind === "voice" || value.kind === "video") &&
    typeof value.created_by === "string" && typeof value.organizer === "string" &&
    timestamp(value.created_at) && typeof value.can_end === "boolean";
}

export function createMessagingClient(fetcher: typeof fetch = fetch) {
  async function request<T>(url: string, guard: (value: unknown) => value is T, signal?: AbortSignal, body?: object, method = body ? "POST" : "GET"): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(url, {
        method,
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        signal,
        headers: body ? { Accept: "application/json", "Content-Type": "application/json" } : { Accept: "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ApiError("network");
    }
    let value: unknown;
    try {
      value = response.status === 204 ? undefined : await response.json();
    } catch (error) {
      if (signal?.aborted) throw error;
      if (response.ok) throw new ApiError("invalid_response");
    }
    if (!response.ok) {
      const problem = errorResponse(value) ? value.error : undefined;
      throw new ApiError("http", response.status, problem?.code, problem?.message);
    }
    if (!guard(value)) throw new ApiError("invalid_response");
    return value;
  }

  const detail = (id: string) => {
    if (!uuid.test(id)) throw new ApiError("invalid_request");
    return `${base}/${id.toLowerCase()}`;
  };

  return {
    request,
    async employees(workspaceId: string, term: string, signal?: AbortSignal) {
      const search = new URLSearchParams({ workspace_id: workspaceId, q: term });
      const response = await request("/api/v1/employees?" + search, (value): value is { employees: ApiMember[] } =>
        record(value) && arrayOf(value.employees, member), signal);
      return response.employees;
    },
    employeeDirectory(workspaceId: string, filters: DirectoryFilters, signal?: AbortSignal) {
      const search = new URLSearchParams({ workspace_id: workspaceId, view: "organization", department_id: filters.department_id,
        office_location: filters.office_location, availability: filters.availability, offset: String(filters.offset), q: filters.q });
      return request("/api/v1/employees?" + search, (value): value is DirectoryPage => record(value) &&
        arrayOf(value.employees, (item): item is DirectoryEmployee => record(item) && member(item) && isDirectoryOrganization((item as Record<string, unknown>).organization)) &&
        arrayOf(value.departments, (item): item is DepartmentOption => record(item) && typeof item.id === "string" && typeof item.name === "string") &&
        arrayOf(value.locations, (item): item is string => typeof item === "string") &&
        (value.next_offset === null || (Number.isSafeInteger(value.next_offset) && Number(value.next_offset) > filters.offset)), signal);
    },
    async listConversations(workspaceId: string, signal?: AbortSignal) {
      const search = new URLSearchParams({ workspace_id: workspaceId });
      const result = await request(`${base}?${search}`, (value): value is { conversations: ApiConversation[] } =>
        record(value) && arrayOf(value.conversations, (item): item is ApiConversation => conversation(item) && item.workspace_id === workspaceId.toLowerCase()), signal);
      return result.conversations;
    },
    createConversation(input: ConversationRequest, signal?: AbortSignal) {
      const body = input.kind === "channel"
        ? { workspace_id: input.workspace_id, kind: input.kind, name: input.name, visibility: input.visibility, description: input.description, department_id: input.department_id }
        : { workspace_id: input.workspace_id, kind: input.kind, peer_id: input.peer_id };
      return request(base, (item): item is ApiConversation =>
        conversation(item) && item.workspace_id === input.workspace_id.toLowerCase() && item.kind === input.kind, signal, body);
    },
    async discoverChannels(workspaceId: string, signal?: AbortSignal) {
      const query = new URLSearchParams({ workspace_id: workspaceId });
      const result = await request("/api/v1/channels/discover?" + query, (value): value is { channels: ApiConversation[] } =>
        record(value) && arrayOf(value.channels, (item): item is ApiConversation =>
          conversation(item) && item.kind === "channel" && item.visibility === "public" && item.workspace_id === workspaceId), signal);
      return result.channels;
    },
    channelSettings(id: string, signal?: AbortSignal) {
      return request(detail(id) + "/channel-settings", (value): value is ChannelSettings => record(value) &&
        typeof value.can_manage === "boolean" && typeof value.can_leave === "boolean" &&
        (value.creator_id === undefined || typeof value.creator_id === "string") && arrayOf(value.employees, member), signal);
    },
    changeChannel(id: string, action: ChannelAction, employee?: string, signal?: AbortSignal) {
      return request(detail(id) + "/channel-membership/" + action, (value): value is undefined => value === undefined,
        signal, employee ? { employee_id: employee } : undefined, "POST");
    },
    activeMeeting(id: string, signal?: AbortSignal) {
      return request(detail(id) + "/meetings/active", (value): value is MeetingSnapshot => record(value) &&
        typeof value.available === "boolean" && (value.meeting === null || meeting(value.meeting, id)), signal);
    },
    startMeeting(id: string, kind: MeetingKind) {
      return request(detail(id) + "/meetings", (value): value is ApiMeeting => meeting(value, id), undefined, { kind });
    },
    meetingToken<T>(id: string, guard: (value: unknown) => value is T, signal: AbortSignal) {
      if (!uuid.test(id)) throw new ApiError("invalid_request");
      return request("/api/v1/meetings/" + id + "/token", guard, signal, undefined, "POST");
    },
    endMeeting(id: string) {
      if (!uuid.test(id)) throw new ApiError("invalid_request");
      return request("/api/v1/meetings/" + id + "/end", (value): value is { room_closed: boolean } =>
        record(value) && typeof value.room_closed === "boolean", undefined, undefined, "POST");
    },
    async listMembers(id: string, signal?: AbortSignal) {
      const result = await request(`${detail(id)}/members`, (value): value is { members: ApiMember[] } =>
        record(value) && arrayOf(value.members, member), signal);
      return result.members;
    },
    async listMessages(id: string, { limit, cursor }: HistoryQuery = {}, signal?: AbortSignal) {
      const search = new URLSearchParams();
      if (limit !== undefined) search.set("limit", String(limit));
      if (cursor !== undefined) search.set("cursor", cursor);
      return request(`${detail(id)}/messages${search.size ? `?${search}` : ""}`, (value): value is ApiMessagePage =>
        record(value) && arrayOf(value.messages, (item): item is ApiMessage => isApiMessage(item) && item.conversation_id === id.toLowerCase()) &&
        (value.next_cursor === undefined || typeof value.next_cursor === "string"), signal);
    },
    async sendMessage(id: string, input: SendMessageRequest, signal?: AbortSignal) {
      const body = { client_id: input.client_id, body: input.body, parent_message_id: input.parent_message_id };
      return request(`${detail(id)}/messages`, (item): item is ApiMessage =>
        isApiMessage(item) && item.conversation_id === id.toLowerCase() && item.client_id === input.client_id.toLowerCase() &&
        item.parent_message_id === input.parent_message_id, signal, body);
    },
  };
}
