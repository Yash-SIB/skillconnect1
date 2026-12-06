package httpapi

import (
	"net/http"
	"strings"

	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
)

type WorkspaceNavigation struct {
	Store              repository.Messaging
	NotifyPersonal     func(string)
	NotifyConversation func(string)
}

func (n WorkspaceNavigation) Register(mux *http.ServeMux, verifier auth.Verifier) {
	if n.Store.Pool == nil {
		return
	}
	register := func(pattern string, handler func(http.ResponseWriter, *http.Request, string, string)) {
		mux.Handle(pattern, auth.Require(verifier, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			workspace := strings.ToLower(r.URL.Query().Get("workspace_id"))
			if !authz.ValidID(workspace) {
				handleError(w, service.InputError("workspace_id must be a UUID"))
				return
			}
			for _, key := range []string{"conversation", "saved"} {
				if id := r.PathValue(key); id != "" && !authz.ValidID(id) {
					handleError(w, service.InputError(key+" must be a UUID"))
					return
				}
			}
			principal, _ := auth.PrincipalFromContext(r.Context())
			handler(w, r, principal.EmployeeID, workspace)
		})))
	}
	register("GET /api/v1/me/starred", func(w http.ResponseWriter, r *http.Request, employee, workspace string) {
		ids, err := n.Store.Starred(r.Context(), employee, workspace)
		writeAction(w, ids, err)
	})
	toggle := func(w http.ResponseWriter, r *http.Request, employee, workspace string) {
		err := n.Store.SetStar(r.Context(), employee, workspace, r.PathValue("conversation"), r.Method == http.MethodPut)
		if err == nil && n.NotifyConversation != nil {
			n.NotifyConversation(employee)
		}
		writeAction(w, nil, err)
	}
	register("PUT /api/v1/me/starred/{conversation}", toggle)
	register("DELETE /api/v1/me/starred/{conversation}", toggle)
	register("DELETE /api/v1/message-personal/saved", func(w http.ResponseWriter, r *http.Request, employee, workspace string) {
		err := n.Store.ClearSaved(r.Context(), employee, workspace)
		if err == nil && n.NotifyPersonal != nil {
			n.NotifyPersonal(employee)
		}
		writeAction(w, nil, err)
	})
	register("POST /api/v1/message-personal/{saved}/move-to-todo", func(w http.ResponseWriter, r *http.Request, employee, workspace string) {
		err := n.Store.MoveSavedToTodo(r.Context(), employee, workspace, r.PathValue("saved"))
		if err == nil && n.NotifyPersonal != nil {
			n.NotifyPersonal(employee)
		}
		writeAction(w, nil, err)
	})
}
