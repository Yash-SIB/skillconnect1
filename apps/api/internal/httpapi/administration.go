package httpapi

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

type Administration struct{ Store authz.Admin }

func (a Administration) Register(mux *http.ServeMux, verifier auth.Verifier) {
	if a.Store.Pool == nil {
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
			for _, key := range []string{"id", "target", "assignment"} {
				if value := r.PathValue(key); value != "" && !authz.ValidID(value) {
					handleError(w, service.InputError(key+" must be a UUID"))
					return
				}
			}
			p, _ := auth.PrincipalFromContext(r.Context())
			handler(w, r, p.EmployeeID, workspace)
		})))
	}
	read := func(section string) func(http.ResponseWriter, *http.Request, string, string) {
		return func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
			id, cursor := strings.ToLower(r.PathValue("id")), ""
			if section == "members" {
				id = strings.TrimSpace(r.URL.Query().Get("q"))
				if len(id) > 400 || strings.ContainsRune(id, 0) {
					handleError(w, service.InputError("Invalid search"))
					return
				}
			}
			if section == "members" {
				department, role, status := r.URL.Query().Get("department_id"), r.URL.Query().Get("role_id"), r.URL.Query().Get("status")
				if department != "" && !authz.ValidID(department) || role != "" && !authz.ValidID(role) ||
					status != "" && status != "active" && status != "inactive" {
					handleError(w, service.InputError("Invalid member filters"))
					return
				}
				filters, _ := json.Marshal(map[string]string{"department": department, "role": role, "status": status})
				cursor = string(filters)
			}
			if section == "roles" && id != "" && r.URL.Query().Has("assignment_employee_id") {
				target := r.URL.Query().Get("assignment_employee_id")
				department, channel := r.URL.Query().Get("department_id"), r.URL.Query().Get("channel_id")
				if !authz.ValidID(target) || (department != "" && !authz.ValidID(department)) ||
					(channel != "" && !authz.ValidID(channel)) || (department != "" && channel != "") {
					handleError(w, service.InputError("Invalid assignment scope"))
					return
				}
				preview, _ := json.Marshal(map[string]string{"Target": target, "department_id": department, "channel_id": channel})
				cursor = string(preview)
			}
			if section == "audit" {
				id, cursor = strings.ToLower(r.URL.Query().Get("department_id")), r.URL.Query().Get("before")
				if id != "" && !authz.ValidID(id) {
					handleError(w, service.InputError("Invalid department"))
					return
				}
				if cursor != "" {
					if n, err := strconv.ParseInt(cursor, 10, 64); err != nil || n < 1 {
						handleError(w, service.InputError("Invalid audit cursor"))
						return
					}
				}
			}
			value, err := a.Store.Read(r.Context(), actor, workspace, section, id, cursor)
			if err != nil {
				handleError(w, err)
				return
			}
			if id != "" && section == "roles" && string(value) == "[]" {
				handleError(w, service.ErrNotFound)
				return
			}
			if section == "audit" {
				var rows []struct {
					ID string `json:"id"`
				}
				if err := json.Unmarshal(value, &rows); err != nil {
					handleError(w, err)
					return
				}
				next := ""
				if len(rows) == 50 {
					next = rows[len(rows)-1].ID
				}
				writeJSON(w, 200, map[string]any{"entries": value, "next_cursor": next})
				return
			}
			writeJSON(w, 200, value)
		}
	}
	register("GET /api/v1/roles", read("roles"))
	register("GET /api/v1/roles/{id}", read("roles"))
	register("GET /api/v1/permissions", read("permissions"))
	register("GET /api/v1/me/permissions", read("capabilities"))
	register("GET /api/v1/conversations/{id}/capabilities", read("conversation"))
	register("GET /api/v1/members", read("members"))
	register("GET /api/v1/members/{id}/roles", read("assignments"))
	register("GET /api/v1/departments", read("departments"))
	register("GET /api/v1/departments/{id}/overview", read("department"))
	register("GET /api/v1/channels/{id}/permissions", read("channel"))
	register("GET /api/v1/audit-logs", read("audit"))
	saveRole := func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
		var body authz.RoleInput
		disable := r.Method == http.MethodDelete
		if !disable && !readJSON(w, r, &body) {
			return
		}
		id, err := a.Store.SaveRole(r.Context(), actor, workspace, strings.ToLower(r.PathValue("id")), body, disable)
		adminResponse(w, id, err, r.Method)
	}
	register("POST /api/v1/roles", saveRole)
	register("PATCH /api/v1/roles/{id}", saveRole)
	register("DELETE /api/v1/roles/{id}", saveRole)
	saveAssignment := func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
		var body authz.AssignmentInput
		if r.Method == http.MethodPost && !readJSON(w, r, &body) {
			return
		}
		id, err := a.Store.ChangeAssignment(r.Context(), actor, workspace, strings.ToLower(r.PathValue("id")), strings.ToLower(r.PathValue("assignment")), body)
		adminResponse(w, id, err, r.Method)
	}
	register("POST /api/v1/members/{id}/roles", saveAssignment)
	register("DELETE /api/v1/members/{id}/roles/{assignment}", saveAssignment)
	saveDepartment := func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
		var body authz.DepartmentInput
		if !readJSON(w, r, &body) {
			return
		}
		id, err := a.Store.SaveDepartment(r.Context(), actor, workspace, strings.ToLower(r.PathValue("id")), body)
		adminResponse(w, id, err, r.Method)
	}
	register("POST /api/v1/departments", saveDepartment)
	register("PATCH /api/v1/departments/{id}", saveDepartment)
	departmentMember := func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
		err := a.Store.DepartmentMember(r.Context(), actor, workspace, strings.ToLower(r.PathValue("id")), strings.ToLower(r.PathValue("target")), r.Method == http.MethodPut)
		adminResponse(w, "", err, r.Method)
	}
	register("PUT /api/v1/departments/{id}/members/{target}", departmentMember)
	register("DELETE /api/v1/departments/{id}/members/{target}", departmentMember)
	for _, action := range []string{"activate", "deactivate"} {
		register("POST /api/v1/members/{id}/"+action, func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
			err := a.Store.SetSuspended(r.Context(), actor, workspace, strings.ToLower(r.PathValue("id")), action == "deactivate")
			adminResponse(w, "", err, r.Method)
		})
	}
	register("PUT /api/v1/channels/{id}/permissions", func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
		var body authz.ChannelPolicy
		if !readJSON(w, r, &body) {
			return
		}
		err := a.Store.SaveChannelPolicy(r.Context(), actor, workspace, strings.ToLower(r.PathValue("id")), body)
		adminResponse(w, "", err, r.Method)
	})
	register("PATCH /api/v1/channels/{id}", func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
		var body authz.DepartmentInput
		if !readJSON(w, r, &body) {
			return
		}
		err := a.Store.UpdateChannel(r.Context(), actor, workspace, strings.ToLower(r.PathValue("id")), body.Name, body.Description)
		adminResponse(w, "", err, r.Method)
	})
	register("POST /api/v1/channels/{id}/archive", func(w http.ResponseWriter, r *http.Request, actor, workspace string) {
		err := a.Store.ArchiveChannel(r.Context(), actor, workspace, strings.ToLower(r.PathValue("id")))
		adminResponse(w, "", err, r.Method)
	})
}

func adminResponse(w http.ResponseWriter, id string, err error, method string) {
	if err != nil {
		handleError(w, err)
		return
	}
	if id == "" || method == http.MethodDelete {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	// Assignment retries return the same resource ID.
	writeJSON(w, http.StatusOK, map[string]string{"id": id})
}
