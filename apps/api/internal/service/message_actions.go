package service

import (
	"context"
	"strings"
	"time"
	"unicode/utf8"
)

type Reaction struct {
	Emoji string `json:"emoji"`
	Count int    `json:"count"`
	Mine  bool   `json:"mine"`
}

func (m Message) Shared() Message {
	m.Reactions = nil
	m.CanEdit = false
	m.CanDelete = false
	m.NotificationRecipients = nil
	return m
}

type MessageChange struct {
	Body    string `json:"body,omitempty"`
	Version int    `json:"action_version,omitempty"`
}

type ForwardInput struct {
	Destination string `json:"destination_id"`
	ClientID    string `json:"client_id"`
}

type PersonalInput struct {
	Title     string     `json:"title,omitempty"`
	DueAt     *time.Time `json:"due_at,omitempty"`
	Completed bool       `json:"completed,omitempty"`
}

type PersonalItem struct {
	ID             string     `json:"id"`
	Kind           string     `json:"kind"`
	MessageID      string     `json:"message_id"`
	ConversationID string     `json:"conversation_id"`
	Title          string     `json:"title"`
	DueAt          *time.Time `json:"due_at,omitempty"`
	Completed      bool       `json:"completed"`
	Available      bool       `json:"available"`
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
	Preview        string     `json:"preview,omitempty"`
	Sender         string     `json:"sender,omitempty"`
}

type UnreadMarker struct {
	ConversationID string `json:"conversation_id"`
	MessageID      string `json:"message_id"`
	Version        string `json:"version"`
}

type MessageActions interface {
	GetMessage(context.Context, string, string, string) (Message, error)
	ChangeMessage(context.Context, string, string, string, MessageChange, bool) (Message, error)
	React(context.Context, string, string, string, string, bool) (Message, bool, error)
	Forward(context.Context, string, string, string, ForwardInput) (Message, bool, error)
	Personal(context.Context, string, string, string, string, PersonalInput, bool) error
	ListPersonal(context.Context, string, string) ([]PersonalItem, error)
	RemovePersonal(context.Context, string, string, string) error
	Unread(context.Context, string, string, string, string) error
	ListUnread(context.Context, string, string) ([]UnreadMarker, error)
}

func validateMessageBody(body string) error {
	if strings.TrimSpace(body) == "" || strings.ContainsRune(body, 0) ||
		!utf8.ValidString(body) || utf8.RuneCountInString(body) > 4000 {
		return InputError("body must contain nonblank text of up to 4000 characters, without NUL bytes")
	}
	if strings.HasPrefix(body, richPrefix) {
		if _, valid := parseRichMessage(body); !valid {
			return InputError("invalid rich message content")
		}
	}
	return nil
}

func NormalizeActionIDs(conversation, message string) (string, string, error) {
	if !idPattern.MatchString(conversation) || !idPattern.MatchString(message) {
		return "", "", InputError("conversation and message IDs must be UUIDs")
	}
	return strings.ToLower(conversation), strings.ToLower(message), nil
}

func (s Messaging) ModifyMessage(ctx context.Context, actor, conversation, id string, input MessageChange, remove bool) (Message, error) {
	if input.Version < 1 || input.Version > 2147483646 {
		return Message{}, InputError("action_version must be a positive revision")
	}
	if !remove {
		if err := validateMessageBody(input.Body); err != nil {
			return Message{}, err
		}
	}
	message, err := s.Actions.ChangeMessage(ctx, actor, conversation, id, input, remove)
	if err == nil && s.NotifyMessage != nil {
		kind := "message.updated"
		if remove {
			kind = "message.deleted"
		}
		s.NotifyMessage(message, kind)
	}
	return message, err
}

func (s Messaging) SetReaction(ctx context.Context, actor, conversation, id, emoji string, add bool) (Message, error) {
	emoji = canonicalReaction(emoji)
	if emoji == "" {
		return Message{}, InputError("reaction must be a supported Unicode emoji")
	}
	message, changed, err := s.Actions.React(ctx, actor, conversation, id, emoji, add)
	if err == nil && changed && s.NotifyMessage != nil {
		s.NotifyMessage(message, "message.reactions_changed")
	}
	return message, err
}

func (s Messaging) ForwardMessage(ctx context.Context, actor, conversation, id string, input ForwardInput) (Message, bool, error) {
	if !idPattern.MatchString(input.Destination) || !idPattern.MatchString(input.ClientID) {
		return Message{}, false, InputError("destination_id and client_id must be UUIDs")
	}
	input.Destination = strings.ToLower(input.Destination)
	input.ClientID = strings.ToLower(input.ClientID)
	if input.Destination == conversation {
		return Message{}, false, InputError("choose a different conversation")
	}
	message, created, err := s.Actions.Forward(ctx, actor, conversation, id, input)
	if err == nil && created && s.Publisher != nil {
		s.Publisher.PublishMessageCreated(message.Shared())
	}
	return message, created, err
}

func (s Messaging) SetPersonal(ctx context.Context, actor, conversation, id, kind string, input PersonalInput, remove bool) error {
	switch kind {
	case "saved", "muted", "reminder", "todo":
	default:
		return ErrNotFound
	}
	if !remove {
		input.Title = strings.TrimSpace(input.Title)
		if !utf8.ValidString(input.Title) || strings.ContainsRune(input.Title, 0) || utf8.RuneCountInString(input.Title) > 180 ||
			(kind == "todo" && input.Title == "") {
			return InputError("task title must contain 1 to 180 characters without NUL bytes")
		}
		if kind == "reminder" && (input.DueAt == nil || !input.DueAt.After(time.Now())) {
			return InputError("choose a future reminder time")
		}
	}
	return s.Actions.Personal(ctx, actor, conversation, id, kind, input, remove)
}
