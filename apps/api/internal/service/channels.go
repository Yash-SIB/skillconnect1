package service

import "time"

type ChannelSettings struct {
	CanLeave  bool     `json:"can_leave"`
	CreatorID string   `json:"creator_id,omitempty"`
	CanManage bool     `json:"can_manage"`
	Employees []Member `json:"employees"`
}

type Meeting struct {
	ScreenShare    bool       `json:"-"`
	ID             string     `json:"id"`
	ConversationID string     `json:"conversation_id"`
	WorkspaceID    string     `json:"-"`
	Kind           string     `json:"kind"`
	CreatedBy      string     `json:"created_by"`
	Organizer      string     `json:"organizer"`
	CreatedAt      time.Time  `json:"created_at"`
	EndedAt        *time.Time `json:"ended_at,omitempty"`
	CanEnd         bool       `json:"can_end"`
}
