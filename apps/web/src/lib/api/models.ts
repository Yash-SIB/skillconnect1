export type ChannelVisibility = "public" | "private";
export type ConversationRequest = { workspace_id: string } & (
  | { kind: "channel"; name: string; visibility: ChannelVisibility; description?: string; department_id?: string }
  | { kind: "dm"; peer_id: string }
);
export type ApiConversation = ConversationRequest & { id: string; created_at: string };
export type MemberRoleBadge = { name: string; color: string };
export type ApiMember = { id: string; display_name: string; roles?: MemberRoleBadge[] };
export type ApiMessage = {
  id: string;
  conversation_id: string;
  sender_id: string;
  client_id: string;
  body: string;
  created_at: string;
};
export type SendMessageRequest = Pick<ApiMessage, "client_id" | "body">;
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
