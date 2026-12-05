import type { SendMessageRequest } from "../api/models.ts";

export function prepareMessage(body: string, previous?: SendMessageRequest, generateId = () => crypto.randomUUID(), parent?: string): SendMessageRequest {
  return previous?.body === body && previous.parent_message_id === parent
    ? previous : { client_id: generateId(), body, ...(parent ? { parent_message_id: parent } : {}) };
}
