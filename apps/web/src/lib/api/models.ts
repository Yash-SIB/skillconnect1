export type ChannelVisibility = "public" | "private";
export type ConversationRequest = { workspace_id: string } & (
  | { kind: "channel"; name: string; visibility: ChannelVisibility; description?: string; department_id?: string }
  | { kind: "dm"; peer_id: string }
);
export type ApiConversation = ConversationRequest & { id: string; created_at: string; can_forward_to?: boolean; can_join?: boolean; member_count?: number };
export type MemberRoleBadge = { name: string; color: string };
export type ApiMember = { id: string; display_name: string; roles?: MemberRoleBadge[]; availability?: "active" | "away"; departments?: string[] };
export type ApiMessage = {
  id: string;
  conversation_id: string;
  sender_id: string;
  client_id: string;
  body: string;
  created_at: string;
  parent_message_id?: string;
  forwarded_author?: string;
  edited_at?: string;
  deleted_at?: string;
  action_version?: number;
  reactions?: { emoji: string; count: number; mine: boolean }[];
  can_edit?: boolean;
  can_delete?: boolean;
};
export type SendMessageRequest = Pick<ApiMessage, "client_id" | "body" | "parent_message_id">;
export type PersonalKind = "saved" | "reminder" | "todo" | "muted";
export type PersonalInput = { title?: string; due_at?: string; completed?: boolean };
export type PersonalItem = PersonalInput & {
  id: string; kind: PersonalKind; message_id: string; conversation_id: string;
  available: boolean; created_at: string; updated_at: string; preview?: string; sender?: string;
};
export type UnreadMarker = { conversation_id: string; message_id: string; version: string };
export type HistoryQuery = { limit?: number; cursor?: string };
export type ApiMessagePage = { messages: ApiMessage[]; next_cursor?: string };
export type ApiErrorResponse = { error: { code: string; message: string } };

export type ChannelSettings = { can_manage: boolean; can_leave: boolean; creator_id?: string; employees: ApiMember[] };
export type ChannelAction = "join" | "leave" | "add" | "remove";
export type MeetingKind = "voice" | "video";
export type ApiMeeting = {
  id: string; conversation_id: string; kind: MeetingKind; created_by: string; organizer: string;
  created_at: string; can_end: boolean;
};
export type MeetingSnapshot = { available: boolean; meeting: ApiMeeting | null };
