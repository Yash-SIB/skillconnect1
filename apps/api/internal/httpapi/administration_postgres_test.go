package httpapi_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"time"

	"github.com/gorilla/websocket"
	"strings"
	"sync"
	"testing"

	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/httpapi"
	"skillconnect/api/internal/realtime"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
	"skillconnect/api/internal/testdb"
	"skillconnect/api/migrations"
)

func TestRBACPolicyAndDelegationPostgres(t *testing.T) {
	ctx := context.Background()
	pool := testdb.Open(t, ctx)
	if _, err := migrations.Apply(ctx, pool); err != nil {
		t.Fatal(err)
	}
	testdb.Exec(t, ctx, pool, `INSERT INTO users(id,email,display_name) VALUES
        ($1,'a@example.test','A'),($2,'b@example.test','B'),($3,'c@example.test','C')`, alex, blair, casey)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspaces(id,slug,name) VALUES
        ($1,'main','Main'),($2,'other','Other')`, mainWorkspace, otherWorkspace)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspace_members(workspace_id,user_id) VALUES
        ($1,$3),($1,$4),($1,$5),($2,$3)`, mainWorkspace, otherWorkspace, alex, blair, casey)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_assignments(workspace_id,user_id,role_id) SELECT workspace_id,$2,id
         FROM rbac_roles WHERE workspace_id=$1 AND system_key='workspace_owner'`, mainWorkspace, alex)

	store := repository.Messaging{Pool: pool}
	hub := realtime.NewHub()
	const origin = "https://example.test"
	socket, err := realtime.NewEndpoint(hub, store, origin)
	if err != nil {
		t.Fatal(err)
	}
	api := httpapi.NewRouter(service.Health{}, service.Messaging{Store: store, Publisher: hub}, trustedTestVerifier{}, socket)
	httpapi.Channels{Store: store, Media: &groupMedia{}}.Register(api, trustedTestVerifier{})
	httpapi.Administration{Store: authz.Admin{Pool: pool, Notify: hub.NotifyPermission}}.Register(api, trustedTestVerifier{})
	server := httptest.NewServer(api)
	t.Cleanup(server.Close)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := hub.Shutdown(ctx); err != nil {
			t.Error(err)
		}
	})
	ws := "?workspace_id=" + mainWorkspace
	call := func(actor, method, path string, value any, want int) []byte {
		t.Helper()
		var body string
		if value != nil {
			raw, err := json.Marshal(value)
			if err != nil {
				t.Fatal(err)
			}
			body = string(raw)
		}
		res := request(api, method, path, actor, body)
		expectStatus(t, res, want)
		return res.Body.Bytes()
	}
	id := func(raw []byte) string {
		t.Helper()
		var r struct{ ID string }
		if err := json.Unmarshal(raw, &r); err != nil || r.ID == "" {
			t.Fatalf("missing resource id: %s", raw)
		}
		return r.ID
	}
	lookup := func(key string) string {
		t.Helper()
		var result string
		if err := pool.QueryRow(ctx, "SELECT id::text FROM rbac_roles WHERE workspace_id=$1 AND system_key=$2", mainWorkspace, key).Scan(&result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	call("", http.MethodGet, "/api/v1/roles"+ws, nil, 401)
	call(blair, http.MethodGet, "/api/v1/roles"+ws, nil, 403)
	call(alex, http.MethodGet, "/api/v1/roles"+ws, nil, 200)
	call(alex, http.MethodGet, "/api/v1/permissions"+ws, nil, 200)
	call(alex, http.MethodGet, "/api/v1/members"+ws, nil, 200)
	call(alex, http.MethodGet, "/api/v1/me/permissions"+ws, nil, 200)
	call(alex, http.MethodGet, "/api/v1/departments"+ws, nil, 200)
	departmentPath := "/api/v1/departments"
	sales := id(call(alex, "POST", departmentPath+ws, authz.DepartmentInput{Name: "Sales"}, 200))
	finance := id(call(alex, "POST", departmentPath+ws, authz.DepartmentInput{Name: "Finance"}, 200))
	call(alex, "PUT", departmentPath+"/"+sales+"/members/"+blair+ws, nil, 204)
	assign := func(actor, target, role, department string, want int) []byte {
		return call(actor, "POST", "/api/v1/members/"+target+"/roles"+ws, authz.AssignmentInput{RoleID: role, DepartmentID: department}, want)
	}
	assign(alex, alex, lookup("workspace_owner"), "", 403)
	assign(alex, blair, lookup("workspace_owner"), "", 403)
	head := lookup("department_head")
	preview := func(role, target, department string, want bool) {
		t.Helper()
		route := "/api/v1/roles/" + role + ws + "&assignment_employee_id=" + target + "&department_id=" + department
		var items []struct {
			CanAssign *bool `json:"can_assign"`
		}
		if err := json.Unmarshal(call(alex, "GET", route, nil, 200), &items); err != nil || len(items) != 1 || items[0].CanAssign == nil || *items[0].CanAssign != want {
			t.Fatalf("delegation preview did not match %t: %v", want, err)
		}
	}
	preview(head, blair, sales, true)
	preview(head, blair, finance, false)
	preview(head, blair, "", false)
	preview(lookup("employee"), alex, "", false)
	preview(lookup("workspace_owner"), blair, "", false)
	call(alex, "PATCH", "/api/v1/roles/"+lookup("workspace_owner")+ws, authz.RoleInput{Name: "Owner", Color: "#FFFFFF", Rank: 99}, 403)
	assign(alex, blair, head, finance, 404)
	call(alex, "GET", "/api/v1/departments/"+sales+"/overview"+ws, nil, 200)
	call(blair, "GET", "/api/v1/departments/"+finance+"/overview"+ws, nil, 403)
	members := call(alex, "GET", "/api/v1/members"+ws+"&department_id="+sales+"&status=active", nil, 200)
	if strings.Contains(string(members), casey) || !strings.Contains(string(members), blair) {
		t.Fatal("wrong department member filter")
	}
	assignment := id(assign(alex, blair, head, sales, 200))
	if repeated := id(assign(alex, blair, head, sales, 200)); repeated != assignment {
		t.Fatal("duplicate role assignment")
	}
	assign(blair, casey, lookup("it_administrator"), "", 403)
	call(alex, "POST", "/api/v1/roles"+ws, authz.RoleInput{Name: "Escalation", Color: "#FFFFFF", Rank: 50, Permissions: []string{"role.assign"}}, 403)
	editor := id(call(alex, "POST", "/api/v1/roles"+ws, authz.RoleInput{
		Name: "Publisher", Color: "#FFFFFF", Rank: 50, Permissions: []string{"channel.announcement.publish"},
	}, 200))
	assign(alex, casey, editor, "", 200)

	create := func(actor, department, name string, status int) []byte {
		return call(actor, "POST", "/api/v1/conversations", service.ConversationInput{
			WorkspaceID: mainWorkspace, Kind: "channel", Name: name, Visibility: "public", DepartmentID: department,
		}, status)
	}
	call(alex, "GET", "/api/v1/members/"+blair+"/roles"+ws, nil, 200)
	create(casey, sales, "intern-channel", 403)
	create(blair, finance, "finance-channel", 403)
	salesChannel := id(create(blair, sales, "sales-channel", 201))
	path := "/api/v1/conversations/" + salesChannel
	call(alex, "GET", path+"/messages", nil, 404)
	call(blair, "POST", path+"/channel-membership/add", map[string]string{"employee_id": alex}, 204)
	settings := "/api/v1/channels/" + salesChannel + "/permissions" + ws
	var policy authz.ChannelPolicy
	if err := json.Unmarshal(call(alex, "GET", settings, nil, 200), &policy); err != nil {
		t.Fatal(err)
	}
	call(alex, "PUT", settings, authz.ChannelPolicy{Revision: policy.Revision, DepartmentID: sales, Visibility: "public",
		RequiredRoles: []string{head, lookup("workspace_owner")}, Announcement: true}, 204)
	call(alex, "PUT", settings, policy, 409)
	if err := json.Unmarshal(call(alex, "GET", settings, nil, 200), &policy); err != nil {
		t.Fatal(err)
	}
	call(casey, "GET", path+"/messages", nil, 404)
	discover := call(casey, "GET", "/api/v1/channels/discover"+ws, nil, 200)
	if strings.Contains(string(discover), "sales-channel") {
		t.Fatal("confidential name leaked")
	}
	call(casey, "POST", path+"/channel-membership/join", nil, 404)
	call(blair, "POST", path+"/messages", service.MessageInput{ClientID: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", Body: "secret"}, 201)
	dm := id(call(blair, "POST", "/api/v1/conversations", service.ConversationInput{WorkspaceID: mainWorkspace, Kind: "dm", PeerID: casey}, 201))
	call(alex, "GET", "/api/v1/conversations/"+dm+"/messages", nil, 404)

	meeting := id(call(blair, "POST", path+"/meetings", map[string]string{"kind": "video"}, 201))
	call(blair, "POST", "/api/v1/meetings/"+meeting+"/token", nil, 200)
	conn, _, err := websocket.DefaultDialer.DialContext(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/api/v1/ws", http.Header{
		"Origin": {origin}, "Authorization": {"Bearer " + blair},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	sendCommand(t, conn, "conversation.subscribe", salesChannel)
	expectSocketEvent(t, conn, "conversation.subscribed", salesChannel)
	call(alex, "PUT", settings, authz.ChannelPolicy{Revision: policy.Revision, DepartmentID: sales, Visibility: "public", RequiredRoles: []string{head, lookup("workspace_owner")},
		Overrides: []authz.Override{{RoleID: head, Permission: "call.screen_share", Allowed: false}}}, 204)
	if allowed, err := store.ScreenShareAllowed(ctx, blair, salesChannel); err != nil || allowed {
		t.Fatal("screen denial did not beat a grant")
	}
	expectSocketEvent(t, conn, "permissions.updated", "")
	call(blair, "POST", "/api/v1/meetings/"+meeting+"/token", nil, 409)
	call(alex, "DELETE", "/api/v1/members/"+blair+"/roles/"+assignment+ws, nil, 204)
	expectSocketEvent(t, conn, "permissions.updated", "")
	call(alex, "POST", path+"/messages", service.MessageInput{ClientID: "e0000000-0000-4000-8000-000000000099", Body: "must not reach revoked sockets"}, 201)
	_ = conn.SetReadDeadline(time.Now().Add(4 * time.Second))
	if _, _, err := conn.ReadMessage(); !websocket.IsCloseError(err, websocket.ClosePolicyViolation) {
		t.Fatalf("revoked socket did not fail closed: %v", err)
	}
	if _, err := store.ActiveConversationWorkspace(ctx, blair, salesChannel); err == nil {
		t.Fatal("socket eligibility survived role revocation")
	}
	call(blair, "GET", path+"/messages", nil, 404)
	call(blair, "GET", "/api/v1/audit-logs"+ws+"&department_id="+sales, nil, 403)
	call(alex, "GET", "/api/v1/audit-logs"+ws, nil, 200)
	call(alex, "POST", "/api/v1/members/"+casey+"/deactivate"+ws, nil, 204)
	call(casey, "GET", "/api/v1/conversations"+ws, nil, 403)
	call(alex, "POST", "/api/v1/members/"+casey+"/activate"+ws, nil, 204)

	// An authorization failure never writes an audit record for a successful action.
	var failures int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM rbac_audit WHERE action='role.created' AND workspace_id=$1", mainWorkspace).Scan(&failures); err != nil || failures != 1 {
		t.Fatalf("unexpected committed audit rows: %d, %v", failures, err)
	}
	var group sync.WaitGroup
	admin := authz.Admin{Pool: pool}
	results := make(chan string, 2)
	for range 2 {
		group.Go(func() {
			id, err := admin.ChangeAssignment(ctx, alex, mainWorkspace, blair, "", authz.AssignmentInput{RoleID: head, DepartmentID: sales})
			if err != nil {
				results <- ""
				return
			}
			results <- id
		})
	}
	group.Wait()
	if first, second := <-results, <-results; first == "" || first != second {
		t.Fatal("concurrent grants diverged")
	}
}
