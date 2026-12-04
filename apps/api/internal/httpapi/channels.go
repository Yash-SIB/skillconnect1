package httpapi

import (
	"context"
	"errors"
	"net/http"
	"time"

	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
)

type meetingMedia interface {
	PrepareMeeting(context.Context, string) error
	CloseMeeting(context.Context, string) error
	IssueMeeting(http.ResponseWriter, string, string, string, bool, bool)
}

type Channels struct {
	Store         repository.Messaging
	Media         meetingMedia
	NotifyChannel func(string)
	NotifyMeeting func(string, string, []string)
}

type channelHandler func(http.ResponseWriter, *http.Request, string, string)

func (s Channels) Register(router *http.ServeMux, verifier auth.Verifier) {
	route := func(pattern string, handler channelHandler) {
		router.Handle(pattern, auth.Require(verifier, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "private, no-store")
			principal, _ := auth.PrincipalFromContext(r.Context())
			id := r.PathValue("id")
			if id != "" {
				var err error
				id, err = service.NormalizeConversationID(id)
				if err != nil {
					handleError(w, err)
					return
				}
			}
			handler(w, r, principal.EmployeeID, id)
		})))
	}
	route("GET /api/v1/channels/discover", s.discover)
	route("GET /api/v1/conversations/{id}/channel-settings", s.settings)
	route("POST /api/v1/conversations/{id}/channel-membership/{action}", s.change)
	route("GET /api/v1/conversations/{id}/meetings/active", s.active)
	route("POST /api/v1/conversations/{id}/meetings", s.start)
	route("POST /api/v1/meetings/{id}/token", s.token)
	route("POST /api/v1/meetings/{id}/end", s.end)
}

func (s Channels) discover(w http.ResponseWriter, r *http.Request, employee, _ string) {
	workspace, err := service.NormalizeConversationID(r.URL.Query().Get("workspace_id"))
	if err != nil {
		handleError(w, service.InputError("workspace_id must be a UUID"))
		return
	}
	result, err := s.Store.DiscoverChannels(r.Context(), employee, workspace)
	if err != nil {
		handleError(w, err)
		return
	}
	writeJSON(w, 200, map[string][]service.Conversation{"channels": result})
}

func (s Channels) settings(w http.ResponseWriter, r *http.Request, employee, id string) {
	result, err := s.Store.ChannelSettings(r.Context(), employee, id)
	if err != nil {
		handleError(w, err)
		return
	}
	writeJSON(w, 200, result)
}

func (s Channels) change(w http.ResponseWriter, r *http.Request, actor, id string) {
	action, target := r.PathValue("action"), actor
	switch action {
	case "join", "leave":
		if r.ContentLength != 0 {
			handleError(w, service.InputError("Expected an empty body"))
			return
		}
	case "add", "remove":
		var input struct {
			Employee string `json:"employee_id"`
		}
		if !readJSON(w, r, &input) {
			return
		}
		var err error
		target, err = service.NormalizeConversationID(input.Employee)
		if err != nil {
			handleError(w, service.InputError("employee_id must be a UUID"))
			return
		}
	default:
		handleError(w, service.ErrNotFound)
		return
	}
	workspace, retired, err := s.Store.ChangeChannelMember(r.Context(), actor, id, target, action)
	if err != nil {
		handleError(w, err)
		return
	}
	if s.NotifyChannel != nil {
		s.NotifyChannel(target)
		if members, err := s.Store.MeetingRecipients(r.Context(), workspace, id); err == nil {
			for _, employee := range members {
				if employee != target && employee != actor {
					s.NotifyChannel(employee)
				}
			}
		}
	}
	if retired != "" {
		s.publish(r.Context(), workspace, id)
		_ = s.close(r.Context(), retired)
	}
	w.WriteHeader(204)
}

func unavailable(w http.ResponseWriter) {
	writeError(w, 503, "media_unavailable", "Meeting media is unavailable")
}

func (s Channels) active(w http.ResponseWriter, r *http.Request, actor, id string) {
	meeting, _, err := s.Store.ChannelMeeting(r.Context(), actor, id, "")
	if err != nil {
		handleError(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"meeting": meeting, "available": s.Media != nil})
}

func (s Channels) start(w http.ResponseWriter, r *http.Request, actor, id string) {
	var input struct {
		Kind string `json:"kind"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	if input.Kind != "voice" && input.Kind != "video" {
		handleError(w, service.InputError("kind must be voice or video"))
		return
	}
	if s.Media == nil {
		unavailable(w)
		return
	}
	meeting, created, err := s.Store.ChannelMeeting(r.Context(), actor, id, input.Kind)
	if err != nil {
		handleError(w, err)
		return
	}
	if created {
		s.publish(r.Context(), meeting.WorkspaceID, id)
	}
	writeJSON(w, creationStatus(created), meeting)
}

var errMeetingMedia = errors.New("meeting media unavailable")

func (s Channels) token(w http.ResponseWriter, r *http.Request, actor, id string) {
	if r.ContentLength != 0 {
		handleError(w, service.InputError("Expected an empty body"))
		return
	}
	if s.Media == nil {
		unavailable(w)
		return
	}
	meeting, name, err := s.Store.GrantMeeting(r.Context(), actor, id, func(ctx context.Context, id string) error {
		if s.Media.PrepareMeeting(ctx, id) != nil {
			return errMeetingMedia
		}
		return nil
	})
	if errors.Is(err, errMeetingMedia) {
		unavailable(w)
		return
	}
	if err != nil {
		handleError(w, err)
		return
	}
	s.Media.IssueMeeting(w, actor, name, id, meeting.Kind == "video", meeting.ScreenShare)
}

func (s Channels) end(w http.ResponseWriter, r *http.Request, actor, id string) {
	if r.ContentLength != 0 {
		handleError(w, service.InputError("Expected an empty body"))
		return
	}
	meeting, err := s.Store.EndMeeting(r.Context(), actor, id)
	if err != nil {
		handleError(w, err)
		return
	}
	s.publish(r.Context(), meeting.WorkspaceID, meeting.ConversationID)
	if s.close(r.Context(), id) != nil {
		writeJSON(w, 202, map[string]bool{"room_closed": false})
		return
	}
	writeJSON(w, 200, map[string]bool{"room_closed": true})
}

func (s Channels) publish(ctx context.Context, workspace, id string) {
	if s.NotifyMeeting == nil {
		return
	}
	employees, err := s.Store.MeetingRecipients(ctx, workspace, id)
	if err == nil {
		s.NotifyMeeting(workspace, id, employees)
	}
}

func (s Channels) close(ctx context.Context, id string) error {
	if s.Media == nil {
		return errMeetingMedia
	}
	if err := s.Media.CloseMeeting(ctx, id); err != nil {
		return err
	}
	return s.Store.MarkMeetingClosed(ctx, id)
}

func (s Channels) Sweep(ctx context.Context) {
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			window, cancel := context.WithTimeout(ctx, 8*time.Second)
			ended, _ := s.Store.RetireInvalidMeetings(window)
			for _, meeting := range ended {
				s.publish(window, meeting.WorkspaceID, meeting.ConversationID)
			}
			ids, _ := s.Store.PendingMeetingClosures(window)
			for _, id := range ids {
				if window.Err() != nil {
					break
				}
				_ = s.close(window, id)
			}
			cancel()
		}
	}
}
