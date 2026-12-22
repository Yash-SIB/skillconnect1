package service

import (
	"context"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	ErrForbidden = errors.New("active workspace membership required")
	ErrNotFound  = errors.New("resource not found")
	ErrConflict  = errors.New("resource conflicts with an existing record")
	idPattern    = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	channelName  = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
)

type InputError string

func (e InputError) Error() string { return string(e) }

type Conversation struct {
	ID           string    `json:"id"`
	WorkspaceID  string    `json:"workspace_id"`
	Kind         string    `json:"kind"`
	Name         string    `json:"name,omitempty"`
	Visibility   string    `json:"visibility,omitempty"`
	PeerID       string    `json:"peer_id,omitempty"`
	Description  string    `json:"description,omitempty"`
	CreatedAt    time.Time `json:"created_at"`
	CanForwardTo bool      `json:"can_forward_to,omitempty"`
	CanJoin      bool      `json:"can_join,omitempty"`
	MemberCount  *int      `json:"member_count,omitempty"`
}

type ConversationInput struct {
	WorkspaceID  string `json:"workspace_id"`
	Kind         string `json:"kind"`
	Name         string `json:"name,omitempty"`
	Visibility   string `json:"visibility,omitempty"`
	PeerID       string `json:"peer_id,omitempty"`
	DepartmentID string `json:"department_id,omitempty"`
	Description  string `json:"description,omitempty"`
}

type RoleBadge struct {
	Name  string `json:"name"`
	Color string `json:"color"`
}

type Member struct {
	ID           string      `json:"id"`
	DisplayName  string      `json:"display_name"`
	Roles        []RoleBadge `json:"roles,omitempty"`
	Availability string      `json:"availability,omitempty"`
	Departments  []string    `json:"departments,omitempty"`
}

type Message struct {
	ID                     string     `json:"id"`
	ConversationID         string     `json:"conversation_id"`
	SenderID               string     `json:"sender_id"`
	ClientID               string     `json:"client_id"`
	Body                   string     `json:"body"`
	CreatedAt              time.Time  `json:"created_at"`
	WorkspaceID            string     `json:"-"`
	ParentID               string     `json:"parent_message_id,omitempty"`
	ForwardedAuthor        string     `json:"forwarded_author,omitempty"`
	EditedAt               *time.Time `json:"edited_at,omitempty"`
	DeletedAt              *time.Time `json:"deleted_at,omitempty"`
	Version                int        `json:"action_version,omitempty"`
	Reactions              []Reaction `json:"reactions,omitempty"`
	CanEdit                bool       `json:"can_edit,omitempty"`
	CanDelete              bool       `json:"can_delete,omitempty"`
	NotificationRecipients []string   `json:"-" db:"-"`
}

type MessageInput struct {
	ClientID string `json:"client_id"`
	Body     string `json:"body"`
	ParentID string `json:"parent_message_id,omitempty"`
}

type MessagePage struct {
	Messages   []Message `json:"messages"`
	NextCursor string    `json:"next_cursor,omitempty"`
}

type MessagingStore interface {
	ListEmployees(ctx context.Context, employeeID, workspaceID, term string) ([]Member, error)
	ListEmployeeDirectory(ctx context.Context, employeeID, workspaceID string, filters DirectoryQuery) (DirectoryPage, error)
	ListConversations(ctx context.Context, employeeID, workspaceID string) ([]Conversation, error)
	CreateConversation(ctx context.Context, employeeID string, input ConversationInput) (Conversation, bool, error)
	ListMembers(ctx context.Context, employeeID, conversationID string) ([]Member, error)
	ListMessages(ctx context.Context, employeeID, conversationID string, before MessageCursor, limit int) ([]Message, error)
	CreateMessage(ctx context.Context, employeeID, conversationID string, input MessageInput) (Message, bool, error)
}

type Messaging struct {
	Store              MessagingStore
	Publisher          MessagePublisher
	NotifyConversation func(string)
	Actions            MessageActions
	NotifyMessage      func(Message, string)
	NotifyUnread       func(string)
	NotifyPersonal     func(string)
}

// MessagePublisher receives only newly created, committed messages.
type MessagePublisher interface {
	PublishMessageCreated(Message)
}

func NormalizeConversationID(id string) (string, error) {
	if !idPattern.MatchString(id) {
		return "", InputError("conversation id must be a UUID")
	}
	return strings.ToLower(id), nil
}

func (s Messaging) ListConversations(ctx context.Context, employeeID, workspaceID string) ([]Conversation, error) {
	if !idPattern.MatchString(workspaceID) {
		return nil, InputError("workspace_id must be a UUID")
	}
	return s.Store.ListConversations(ctx, employeeID, strings.ToLower(workspaceID))
}

func (s Messaging) ListEmployees(ctx context.Context, employee, workspace, term string) ([]Member, error) {
	if !idPattern.MatchString(workspace) {
		return nil, InputError("workspace_id must be a UUID")
	}
	term = strings.TrimSpace(term)
	if !utf8.ValidString(term) || utf8.RuneCountInString(term) > 100 || strings.ContainsRune(term, 0) {
		return nil, InputError("search must contain at most 100 characters")
	}
	return s.Store.ListEmployees(ctx, employee, strings.ToLower(workspace), term)
}

func (s Messaging) EmployeeDirectory(ctx context.Context, employee, workspace string, filters DirectoryQuery) (DirectoryPage, error) {
	if !idPattern.MatchString(workspace) {
		return DirectoryPage{}, InputError("workspace_id must be a UUID")
	}
	if err := filters.Validate(); err != nil {
		return DirectoryPage{}, err
	}
	return s.Store.ListEmployeeDirectory(ctx, employee, strings.ToLower(workspace), filters)
}

func (s Messaging) CreateConversation(ctx context.Context, employeeID string, input ConversationInput) (Conversation, bool, error) {
	if err := validateConversation(employeeID, &input); err != nil {
		return Conversation{}, false, err
	}
	conversation, created, err := s.Store.CreateConversation(ctx, employeeID, input)
	if err == nil && created && input.Kind == "dm" && s.NotifyConversation != nil {
		s.NotifyConversation(employeeID)
		s.NotifyConversation(input.PeerID)
	}
	return conversation, created, err
}

func validateConversation(employeeID string, input *ConversationInput) error {
	if !idPattern.MatchString(input.WorkspaceID) {
		return InputError("workspace_id must be a UUID")
	}
	input.WorkspaceID = strings.ToLower(input.WorkspaceID)

	switch input.Kind {
	case "channel":
		input.Name = strings.ToLower(strings.TrimPrefix(strings.TrimSpace(input.Name), "#"))
		input.Description = strings.TrimSpace(input.Description)
		if !utf8.ValidString(input.Description) || strings.ContainsRune(input.Description, 0) || utf8.RuneCountInString(input.Description) > 500 {
			return InputError("description must contain at most 500 characters")
		}
		if len(input.Name) > 64 || !channelName.MatchString(input.Name) {
			return InputError("name must contain up to 64 lowercase letters, digits, or single hyphens between words")
		}
		if input.Visibility != "public" && input.Visibility != "private" {
			return InputError("visibility must be public or private")
		}
		if input.DepartmentID != "" && !idPattern.MatchString(input.DepartmentID) {
			return InputError("department_id must be a UUID")
		}
		if input.PeerID != "" {
			return InputError("peer_id is only valid for a direct message")
		}
	case "dm":
		if input.Name != "" || input.Visibility != "" || input.Description != "" || input.DepartmentID != "" {
			return InputError("name and visibility are only valid for channels")
		}
		if !idPattern.MatchString(input.PeerID) || strings.EqualFold(input.PeerID, employeeID) {
			return InputError("peer_id must be the UUID of a different employee")
		}
		input.PeerID = strings.ToLower(input.PeerID)
	default:
		return InputError("kind must be channel or dm")
	}
	return nil
}

func (s Messaging) ListMembers(ctx context.Context, employeeID, conversationID string) ([]Member, error) {
	id, err := NormalizeConversationID(conversationID)
	if err != nil {
		return nil, err
	}
	return s.Store.ListMembers(ctx, employeeID, id)
}

func (s Messaging) ListMessages(ctx context.Context, employeeID, conversationID, cursor, limit string) (MessagePage, error) {
	conversationID, err := NormalizeConversationID(conversationID)
	if err != nil {
		return MessagePage{}, err
	}
	pageSize := 50
	if limit != "" {
		n, err := strconv.Atoi(limit)
		if err != nil || n < 1 || n > 100 {
			return MessagePage{}, InputError("limit must be an integer from 1 to 100")
		}
		pageSize = n
	}

	before, err := parseCursor(cursor, conversationID)
	if err != nil {
		return MessagePage{}, err
	}
	messages, err := s.Store.ListMessages(ctx, employeeID, conversationID, before, pageSize+1)
	if err != nil {
		return MessagePage{}, err
	}
	page := MessagePage{Messages: messages}
	if len(messages) > pageSize {
		page.Messages = messages[:pageSize]
		last := page.Messages[pageSize-1]
		page.NextCursor = MessageCursor{CreatedAt: last.CreatedAt, ID: last.ID}.encode(conversationID)
	}
	return page, nil
}

func (s Messaging) CreateMessage(ctx context.Context, employeeID, conversationID string, input MessageInput) (Message, bool, error) {
	id, err := NormalizeConversationID(conversationID)
	if err != nil {
		return Message{}, false, err
	}
	if !idPattern.MatchString(input.ClientID) {
		return Message{}, false, InputError("client_id must be a UUID")
	}
	if err := validateMessageBody(input.Body); err != nil {
		return Message{}, false, err
	}
	if input.ParentID != "" {
		input.ParentID, err = NormalizeConversationID(input.ParentID)
		if err != nil {
			return Message{}, false, InputError("parent_message_id must be a UUID")
		}
	}
	input.ClientID = strings.ToLower(input.ClientID)
	message, created, err := s.Store.CreateMessage(ctx, employeeID, id, input)
	if err == nil && created {
		if s.Publisher != nil {
			s.Publisher.PublishMessageCreated(message.Shared())
		}
		if s.NotifyPersonal != nil {
			for _, recipient := range message.NotificationRecipients {
				s.NotifyPersonal(recipient)
			}
		}
	}
	return message, created, err
}
