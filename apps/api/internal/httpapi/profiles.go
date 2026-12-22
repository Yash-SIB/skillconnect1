package httpapi

import (
	"net/http"
	"strings"
	"time"

	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
)

type Profiles struct {
	Store  repository.Messaging
	Notify func(employee, workspace string, conversations []string)
}

func (p Profiles) Register(router *http.ServeMux, verifier auth.Verifier) {
	if p.Store.Pool == nil {
		return
	}
	register := func(pattern string, handler func(http.ResponseWriter, *http.Request, string, string) (any, error)) {
		router.Handle(pattern, auth.Require(verifier, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			workspace := strings.ToLower(r.URL.Query().Get("workspace_id"))
			if !authz.ValidID(workspace) {
				handleError(w, service.InputError("workspace_id must be a UUID"))
				return
			}
			principal, _ := auth.PrincipalFromContext(r.Context())
			body, err := handler(w, r, principal.EmployeeID, workspace)
			if err != nil {
				handleError(w, err)
			} else if body != nil {
				writeJSON(w, http.StatusOK, body)
			}
		})))
	}
	register("GET /api/v1/me/profile", func(_ http.ResponseWriter, r *http.Request, actor, workspace string) (any, error) {
		return p.Store.OwnProfile(r.Context(), actor, workspace)
	})
	register("PATCH /api/v1/me/profile", func(w http.ResponseWriter, r *http.Request, actor, workspace string) (any, error) {
		var input service.UpdateProfile
		if !readJSON(w, r, &input) {
			return nil, nil
		}
		if err := input.Validate(); err != nil {
			return nil, err
		}
		return p.change(r, actor, workspace, input, nil)
	})
	register("GET /api/v1/members/{id}/profile", func(_ http.ResponseWriter, r *http.Request, actor, workspace string) (any, error) {
		id, conversation := strings.ToLower(r.PathValue("id")), strings.ToLower(r.URL.Query().Get("conversation_id"))
		if !authz.ValidID(id) || !authz.ValidID(conversation) {
			return nil, service.InputError("Member and conversation IDs must be UUIDs")
		}
		return p.Store.PublicProfile(r.Context(), actor, workspace, id, conversation)
	})
	register("GET /api/v1/employees/{id}/profile", func(_ http.ResponseWriter, r *http.Request, actor, workspace string) (any, error) {
		id := strings.ToLower(r.PathValue("id"))
		if !authz.ValidID(id) {
			return nil, service.InputError("Employee ID must be a UUID")
		}
		profile, err := p.Store.DirectoryProfile(r.Context(), actor, workspace, id)
		if r.URL.Query().Get("view") == "organization" {
			return profile, err
		}
		return profile.PublicProfile, err
	})
	register("PUT /api/v1/me/availability", func(w http.ResponseWriter, r *http.Request, actor, workspace string) (any, error) {
		var input struct {
			Availability string `json:"availability"`
		}
		if !readJSON(w, r, &input) {
			return nil, nil
		}
		if input.Availability != "active" && input.Availability != "away" {
			return nil, service.InputError("Choose active or away")
		}
		return p.change(r, actor, workspace, service.UpdateProfile{}, &input.Availability)
	})
	register("GET /api/v1/me/notifications", func(_ http.ResponseWriter, r *http.Request, actor, workspace string) (any, error) {
		profile, err := p.Store.OwnProfile(r.Context(), actor, workspace)
		return profile.Notifications, err
	})
	register("PUT /api/v1/me/notifications/pause", func(w http.ResponseWriter, r *http.Request, actor, workspace string) (any, error) {
		var input struct {
			PausedUntil time.Time `json:"paused_until"`
		}
		if !readJSON(w, r, &input) {
			return nil, nil
		}
		utc := input.PausedUntil.UTC()
		return p.pause(r, actor, workspace, &utc)
	})
	register("DELETE /api/v1/me/notifications/pause", func(_ http.ResponseWriter, r *http.Request, actor, workspace string) (any, error) {
		return p.pause(r, actor, workspace, nil)
	})
	register("GET /api/v1/me/roles", func(_ http.ResponseWriter, r *http.Request, actor, workspace string) (any, error) {
		return p.Store.ProfileRoles(r.Context(), actor, workspace)
	})
}

func (p Profiles) change(r *http.Request, actor, workspace string, input service.UpdateProfile, availability *string) (any, error) {
	profile, conversations, err := p.Store.ChangeProfile(r.Context(), actor, workspace, input, availability)
	if err == nil && p.Notify != nil {
		p.Notify(actor, workspace, conversations)
	}
	return profile, err
}

func (p Profiles) pause(r *http.Request, actor, workspace string, until *time.Time) (any, error) {
	result, err := p.Store.ChangeNotificationPause(r.Context(), actor, workspace, until)
	if err == nil && p.Notify != nil {
		p.Notify(actor, workspace, nil)
	}
	return result, err
}
