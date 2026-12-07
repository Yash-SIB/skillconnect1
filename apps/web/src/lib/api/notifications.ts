import { createMessagingClient } from "./client.ts";
import { isSocketId } from "./events.ts";

export type Notification = {
  id: string;
  kind: "mention" | "reply" | "reminder";
  conversation_id: string;
  message_id: string;
  created_at: string;
  read_at: string | null;
};

export type NotificationInbox = { items: Notification[]; unread: number };

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const date = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));

function notification(value: unknown): value is Notification {
  return record(value) && isSocketId(value.id) && isSocketId(value.conversation_id) && isSocketId(value.message_id)
    && (value.kind === "mention" || value.kind === "reply" || value.kind === "reminder")
    && date(value.created_at) && (value.read_at === null || date(value.read_at));
}

function inbox(value: unknown): value is NotificationInbox {
  return record(value) && Array.isArray(value.items) && value.items.every(notification)
    && typeof value.unread === "number" && Number.isSafeInteger(value.unread) && value.unread >= 0;
}

export function createNotificationClient(workspace: string, fetcher?: typeof fetch) {
  const { request } = createMessagingClient(fetcher);
  const path = (suffix: string) => "/api/v1/me/notification-inbox" + suffix + "?" + new URLSearchParams({ workspace_id: workspace });

  return {
    list: (signal: AbortSignal) => request(path(""), inbox, signal),
    markRead: (item?: Notification) => request(
      path(item ? "/" + encodeURIComponent(item.kind) + "/" + encodeURIComponent(item.id) + "/read" : "/read"),
      (value): value is undefined => value === undefined, undefined, undefined, "PUT",
    ),
  };
}
