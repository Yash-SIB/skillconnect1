package httpapi

import (
	"net/http"
	"strings"

	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

func (h messagingHandler) registerMessageActions(mux *http.ServeMux, protect func(func(http.ResponseWriter, *http.Request, string)) http.Handler) {
	message := func(pattern string, run func(http.ResponseWriter, *http.Request, string, string, string)) {
		mux.Handle(pattern, protect(func(w http.ResponseWriter, r *http.Request, actor string) {
			conversation, id, err := service.NormalizeActionIDs(r.PathValue("id"), r.PathValue("message"))
			if err != nil {
				handleError(w, err)
				return
			}
			if h.service.Actions == nil {
				writeError(w, 503, "unavailable", "Message actions are unavailable")
				return
			}
			run(w, r, actor, conversation, id)
		}))
	}
	base := " /api/v1/conversations/{id}/messages/{message}"
	message("GET"+base, func(w http.ResponseWriter, r *http.Request, actor, conversation, id string) {
		result, err := h.service.Actions.GetMessage(r.Context(), actor, conversation, id)
		writeAction(w, result, err)
	})
	change := func(w http.ResponseWriter, r *http.Request, actor, conversation, id string) {
		var input service.MessageChange
		if !readJSON(w, r, &input) {
			return
		}
		result, err := h.service.ModifyMessage(r.Context(), actor, conversation, id, input, r.Method == http.MethodDelete)
		writeAction(w, result, err)
	}
	message("PATCH"+base, change)
	message("DELETE"+base, change)
	react := func(w http.ResponseWriter, r *http.Request, actor, conversation, id string) {
		result, err := h.service.SetReaction(r.Context(), actor, conversation, id, r.PathValue("emoji"), r.Method == http.MethodPut)
		writeAction(w, result, err)
	}
	message("PUT"+base+"/reactions/{emoji}", react)
	message("DELETE"+base+"/reactions/{emoji}", react)
	message("POST"+base+"/forward", func(w http.ResponseWriter, r *http.Request, actor, conversation, id string) {
		var input service.ForwardInput
		if !readJSON(w, r, &input) {
			return
		}
		result, created, err := h.service.ForwardMessage(r.Context(), actor, conversation, id, input)
		if err != nil {
			handleError(w, err)
			return
		}
		writeJSON(w, creationStatus(created), result)
	})
	personal := func(w http.ResponseWriter, r *http.Request, actor, conversation, id string) {
		var input service.PersonalInput
		remove := r.Method == http.MethodDelete
		if !remove && !readJSON(w, r, &input) {
			return
		}
		err := h.service.SetPersonal(r.Context(), actor, conversation, id, r.PathValue("kind"), input, remove)
		if err == nil && h.service.NotifyPersonal != nil {
			h.service.NotifyPersonal(actor)
		}
		writeAction(w, nil, err)
	}
	message("PUT"+base+"/personal/{kind}", personal)
	message("DELETE"+base+"/personal/{kind}", personal)
	mark := func(w http.ResponseWriter, r *http.Request, actor, conversation, id string) {
		version := ""
		if r.Method == http.MethodDelete {
			version = r.URL.Query().Get("version")
			if !authz.ValidID(version) {
				handleError(w, service.InputError("version must be a UUID"))
				return
			}
		}
		err := h.service.Actions.Unread(r.Context(), actor, conversation, id, version)
		if err == nil && h.service.NotifyUnread != nil {
			h.service.NotifyUnread(actor)
		}
		writeAction(w, nil, err)
	}
	message("PUT"+base+"/unread", mark)
	message("DELETE"+base+"/unread", mark)

	workspace := func(pattern string, run func(http.ResponseWriter, *http.Request, string, string)) {
		mux.Handle(pattern, protect(func(w http.ResponseWriter, r *http.Request, actor string) {
			workspace := strings.ToLower(r.URL.Query().Get("workspace_id"))
			if !authz.ValidID(workspace) {
				handleError(w, service.InputError("workspace_id must be a UUID"))
				return
			}
			if h.service.Actions == nil {
				writeError(w, 503, "unavailable", "Message actions are unavailable")
				return
			}
			run(w, r, actor, workspace)
		}))
	}
	workspace("GET /api/v1/message-personal", func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
		list, err := h.service.Actions.ListPersonal(r.Context(), actor, workspace)
		writeAction(w, list, err)
	})
	workspace("DELETE /api/v1/message-personal/{item}", func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
		id := r.PathValue("item")
		if !authz.ValidID(id) {
			handleError(w, service.InputError("item id must be a UUID"))
			return
		}
		err := h.service.Actions.RemovePersonal(r.Context(), actor, workspace, id)
		if err == nil && h.service.NotifyPersonal != nil {
			h.service.NotifyPersonal(actor)
		}
		writeAction(w, nil, err)
	})
	workspace("GET /api/v1/message-unread", func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
		list, err := h.service.Actions.ListUnread(r.Context(), actor, workspace)
		writeAction(w, list, err)
	})
}

func writeAction(w http.ResponseWriter, result any, err error) {
	if err != nil {
		handleError(w, err)
		return
	}
	if result == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(w, http.StatusOK, result)
}
