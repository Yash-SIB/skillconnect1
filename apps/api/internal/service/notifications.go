package service

import "time"

type Notification struct {
	ID             string     `json:"id"`
	Kind           string     `json:"kind"`
	ConversationID string     `json:"conversation_id"`
	MessageID      string     `json:"message_id"`
	CreatedAt      time.Time  `json:"created_at"`
	ReadAt         *time.Time `json:"read_at"`
}

type NotificationInbox struct {
	Items  []Notification `json:"items"`
	Unread int            `json:"unread"`
}
