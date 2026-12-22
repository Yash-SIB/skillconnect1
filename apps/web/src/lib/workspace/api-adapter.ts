import { isSocketId } from "../api/events.ts";
import { createMessageActions } from "../api/message-actions.ts";
import { createMessagingClient } from "../api/client.ts";
import type { ApiConversation, ApiMember, ApiMessage, ChannelVisibility, HistoryQuery, SendMessageRequest } from "../api/models.ts";
import type { Conversation, Message, Person } from "./models.ts";
import type { DirectoryFilters } from "../api/organization.ts";

type CreateConversation = { kind: "channel"; name: string; visibility: ChannelVisibility; description?: string; department_id?: string } | { kind: "dm"; peer_id: string };

export function displayMember(member: ApiMember): Person {
  const initials = member.display_name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase();
  return { id: member.id, name: member.display_name, initials: initials || "?", color: "violet", roles:member.roles, ...(member.departments ? { departments: member.departments } : {}), ...(member.availability ? { availability: member.availability } : {}) };
}

function unknownPerson(id: string, name: string): Person {
  return { id, name, initials: "?", color: "violet" };
}

export function displayConversation(item: ApiConversation, members?: ReadonlyMap<string, Person>): Conversation {
  if (item.kind === "channel") {
    return { id: item.id, name: item.name, description: item.description ?? "", private: item.visibility === "private", memberCount: item.member_count, canForwardTo: item.can_forward_to === true };
  }
  const person = members?.get(item.peer_id) ?? unknownPerson(item.peer_id, "Direct message");
  return { id: item.id, name: person.name, description: "", person, canForwardTo: item.can_forward_to === true };
}

export function displayMessage(item: ApiMessage, members: ReadonlyMap<string, Person>): Message {
  return {
    id: item.id,
    author: members.get(item.sender_id) ?? unknownPerson(item.sender_id, "Unavailable member"),
    text: item.body,
    time: new Date(item.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
    createdAt: item.created_at,
    parentId: item.parent_message_id,
    forwardedAuthor: item.forwarded_author,
    edited: Boolean(item.edited_at),
    deleted: Boolean(item.deleted_at),
  };
}

export function createApiWorkspace(workspaceId: string, client = createMessagingClient()) {
  const query = "?" + new URLSearchParams({ workspace_id: workspaceId });
  return {
    starred: (signal?: AbortSignal) => client.request("/api/v1/me/starred" + query,
      (value): value is string[] => Array.isArray(value) && value.every(isSocketId), signal),
    setStar: (id: string, starred: boolean) => client.request("/api/v1/me/starred/" + encodeURIComponent(id) + query,
      (value): value is undefined => value === undefined, undefined, undefined, starred ? "PUT" : "DELETE"),
    actions: createMessageActions(workspaceId, client),
    async employees(term: string, signal?: AbortSignal) {
      return (await client.employees(workspaceId, term, signal)).map(displayMember);
    },
    async employeeDirectory(filters: DirectoryFilters, signal?: AbortSignal) {
      const page = await client.employeeDirectory(workspaceId, filters, signal);
      return { people: page.employees.map(item => ({ ...displayMember(item), organization: item.organization })),
        departments: page.departments, locations: page.locations, nextOffset: page.next_offset };
    },
    conversations: (signal?: AbortSignal) => client.listConversations(workspaceId, signal),
    createConversation: (input: CreateConversation, signal?: AbortSignal) => client.createConversation({ ...input, workspace_id: workspaceId }, signal),
    discoverChannels: (signal?: AbortSignal) => client.discoverChannels(workspaceId, signal),
    channelSettings: client.channelSettings,
    changeChannel: client.changeChannel,
    activeMeeting: client.activeMeeting,
    startMeeting: client.startMeeting,
    meetingToken: client.meetingToken,
    endMeeting: client.endMeeting,
    async members(id: string, signal?: AbortSignal) {
      return (await client.listMembers(id, signal)).map(displayMember);
    },
    history: (id: string, query?: HistoryQuery, signal?: AbortSignal) => client.listMessages(id, query, signal),
    send: (id: string, input: SendMessageRequest, signal?: AbortSignal) => client.sendMessage(id, input, signal),
  };
}
