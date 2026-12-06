import { createMessagingClient, isApiMessage } from "./client.ts";
import { isSocketId } from "./events.ts";
import type { ApiMessage, PersonalInput, PersonalItem, PersonalKind, UnreadMarker } from "./models.ts";

const noContent = (value: unknown): value is undefined => value === undefined;
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const personal = (value: unknown): value is PersonalItem =>
  record(value) && isSocketId(value.id) && typeof value.kind === "string" &&
  ["saved", "reminder", "todo", "muted"].includes(value.kind) && typeof value.available === "boolean" &&
  (value.available ? isSocketId(value.message_id) && isSocketId(value.conversation_id) : value.message_id === "" && value.conversation_id === "") &&
  typeof value.title === "string" && typeof value.completed === "boolean" &&
  (value.preview === undefined || value.available && typeof value.preview === "string") &&
  (value.sender === undefined || value.available && typeof value.sender === "string") &&
  typeof value.created_at === "string" && typeof value.updated_at === "string" &&
  (value.due_at === undefined || (typeof value.due_at === "string" && Number.isFinite(Date.parse(value.due_at))));
const marker = (value: unknown): value is UnreadMarker => record(value) &&
  isSocketId(value.conversation_id) && isSocketId(value.message_id) && isSocketId(value.version);
const list = <T>(guard: (value: unknown) => value is T) => (value: unknown): value is T[] => Array.isArray(value) && value.every(guard);

export function createMessageActions(workspace: string, { request } = createMessagingClient()) {
  const base = (conversation: string, message: string) =>
    "/api/v1/conversations/" + encodeURIComponent(conversation) + "/messages/" + encodeURIComponent(message);
  const scoped = (route: string) => "/api/v1/" + route + "?" + new URLSearchParams({ workspace_id: workspace });
  const inConversation = (conversation: string, id?: string) => (value: unknown): value is ApiMessage =>
    isApiMessage(value) && value.conversation_id === conversation && (!id || value.id === id);

  return {
    get: (conversation: string, id: string, signal?: AbortSignal) =>
      request(base(conversation, id), inConversation(conversation, id), signal),
    change: (conversation: string, id: string, version: number, body?: string) =>
      request(base(conversation, id), inConversation(conversation, id), undefined,
        { action_version: version, body }, body === undefined ? "DELETE" : "PATCH"),
    react: (conversation: string, id: string, emoji: string, add: boolean) =>
      request(base(conversation, id) + "/reactions/" + encodeURIComponent(emoji), inConversation(conversation, id),
        undefined, undefined, add ? "PUT" : "DELETE"),
    forward: (conversation: string, id: string, destination: string, client: string) =>
      request(base(conversation, id) + "/forward", inConversation(destination), undefined, { destination_id: destination, client_id: client }),
    personal: (signal?: AbortSignal) => request(scoped("message-personal"), list(personal), signal),
    setPersonal: (conversation: string, id: string, kind: PersonalKind, input?: PersonalInput) =>
      request(base(conversation, id) + "/personal/" + kind, noContent, undefined, input, input ? "PUT" : "DELETE"),
    removePersonal: (id: string) => request(scoped("message-personal/" + encodeURIComponent(id)), noContent, undefined, undefined, "DELETE"),
    clearSaved: () => request(scoped("message-personal/saved"), noContent, undefined, undefined, "DELETE"),
    moveSaved: (id: string) => request(scoped("message-personal/" + encodeURIComponent(id) + "/move-to-todo"),
      noContent, undefined, undefined, "POST"),
    unread: (signal?: AbortSignal) => request(scoped("message-unread"), list(marker), signal),
    markUnread: (conversation: string, id: string, version?: string) => request(
      base(conversation, id) + "/unread" + (version ? "?" + new URLSearchParams({ version }) : ""), noContent, undefined,
      undefined, version ? "DELETE" : "PUT"),
  };
}
