package httpapi

import (
	"net/http"
	"strings"

	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
)

type Notifications struct {
	Store          repository.Messaging
	NotifyPersonal func(string)
}

func (n Notifications) Register(router *http.ServeMux, verifier auth.Verifier) {
	register := func(pattern string, handler func(http.ResponseWriter, *http.Request, string, string)) {
		router.Handle(pattern, auth.Require(verifier, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			workspace := strings.ToLower(r.URL.Query().Get("workspace_id"))
			if !authz.ValidID(workspace) {
				handleError(w, service.InputError("workspace_id must be a UUID"))
				return
			}
			principal, _ := auth.PrincipalFromContext(r.Context())
			handler(w, r, principal.EmployeeID, workspace)
		})))
	}
	register("GET /api/v1/me/notification-inbox", func(w http.ResponseWriter, r *http.Request, employee, workspace string) {
		inbox, err := n.Store.NotificationInbox(r.Context(), employee, workspace)
		writeAction(w, inbox, err)
	})
	read := func(w http.ResponseWriter, r *http.Request, employee, workspace string) {
		kind, id := r.PathValue("kind"), strings.ToLower(r.PathValue("id"))
		if id != "" && (!authz.ValidID(id) || (kind != "mention" && kind != "reply" && kind != "reminder")) {
			handleError(w, service.InputError("Invalid notification kind or ID"))
			return
		}
		changed, err := n.Store.ReadNotifications(r.Context(), employee, workspace, kind, id)
		if err == nil && changed && n.NotifyPersonal != nil {
			n.NotifyPersonal(employee)
		}
		writeAction(w, nil, err)
	}
	register("PUT /api/v1/me/notification-inbox/{kind}/{id}/read", read)
	register("PUT /api/v1/me/notification-inbox/read", read)
}
