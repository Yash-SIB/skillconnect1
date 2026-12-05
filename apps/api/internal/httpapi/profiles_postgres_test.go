package httpapi_test

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/httpapi"
	"skillconnect/api/internal/realtime"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
	"skillconnect/api/internal/testdb"
	"skillconnect/api/migrations"
)

func TestProfilesPostgres(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool := testdb.Open(t, ctx)
	if _, err := migrations.Apply(ctx, pool); err != nil {
		t.Fatal(err)
	}
	testdb.Exec(t, ctx, pool, `INSERT INTO users(id,email,display_name) VALUES
		($1,'alex@example.test','Alex'),($2,'blair@example.test','Blair'),($3,'casey@example.test','Casey')`, alex, blair, casey)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspaces(id,slug,name) VALUES ($1,'main','Main'),($2,'other','Other')`, mainWorkspace, otherWorkspace)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspace_members(workspace_id,user_id) VALUES ($1,$3),($1,$4),($1,$5),($2,$5)`,
		mainWorkspace, otherWorkspace, alex, blair, casey)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_assignments(workspace_id,user_id,role_id)
		SELECT workspace_id,$2,id FROM rbac_roles WHERE workspace_id=$1 AND system_key='workspace_owner'`, mainWorkspace, alex)

	hub := realtime.NewHub()
	store := repository.Messaging{Pool: pool}
	const origin = "https://workspace.example.test"
	endpoint, err := realtime.NewEndpoint(hub, store, origin)
	if err != nil {
		t.Fatal(err)
	}
	router := httpapi.NewRouter(service.Health{}, service.Messaging{Store: store, Actions: store}, trustedTestVerifier{}, endpoint)
	httpapi.Profiles{Store: store, Notify: hub.NotifyProfile}.Register(router, trustedTestVerifier{})
	httpapi.Administration{Store: authz.Admin{Pool: pool}}.Register(router, trustedTestVerifier{})
	server := httptest.NewServer(router)
	defer server.Close()
	defer hub.Shutdown(ctx)
	call := func(method, route, actor, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		result := request(router, method, route, actor, body)
		expectStatus(t, result, status)
		return result
	}
	workspace := "?workspace_id=" + mainWorkspace
	profile := "/api/v1/me/profile" + workspace
	availability := "/api/v1/me/availability" + workspace
	pause := "/api/v1/me/notifications/pause" + workspace
	notifications := "/api/v1/me/notifications" + workspace
	const conversations = "/api/v1/conversations"
	dm := decode[service.Conversation](t, call("POST", conversations, alex, fmt.Sprintf(
		`{"workspace_id":%q,"kind":"dm","peer_id":%q}`, mainWorkspace, blair), 201)).ID
	member := "/api/v1/members/" + alex + "/profile" + workspace + "&conversation_id=" + url.QueryEscape(dm)
	call("GET", profile, "", "", 401)
	call("GET", "/api/v1/me/profile?workspace_id="+otherWorkspace, alex, "", 403)
	call("GET", member, casey, "", 404)
	call("PATCH", member, blair, `{"display_name":"Spoofed"}`, 405)
	call("PATCH", profile, blair, `{"role":"workspace_owner"}`, 400)
	call("PATCH", profile, blair, `{"department_id":"untrusted"}`, 400)
	call("PATCH", profile, alex, `{"timezone":"../../wrong"}`, 400)
	call("PATCH", profile, alex, `{"phone":"1234"}`, 400)
	own := decode[service.EmployeeProfile](t, call("GET", profile, alex, "", 200))
	if own.ID != alex || own.Availability != "active" || own.Email != "alex@example.test" || own.Timezone != service.DefaultProfileTimezone {
		t.Fatal("initial profile was not bound to the caller")
	}
	open := func(actor string) *websocket.Conn {
		t.Helper()
		socket, _, err := websocket.DefaultDialer.DialContext(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/api/v1/ws", http.Header{
			"Origin": {origin}, "Authorization": {"Bearer " + actor},
		})
		if err != nil {
			t.Fatal(err)
		}
		return socket
	}
	first, second, peer, outsider := open(alex), open(alex), open(blair), open(casey)
	defer first.Close()
	defer second.Close()
	defer peer.Close()
	defer outsider.Close()
	sendCommand(t, peer, "conversation.subscribe", dm)
	expectSocketEvent(t, peer, "conversation.subscribed", dm)
	call("PUT", availability, alex, `{"availability":"away"}`, 200)
	expectSocketEvent(t, first, "profile.changed", "")
	expectSocketEvent(t, second, "profile.changed", "")
	expectSocketEvent(t, peer, "conversation.profiles_changed", dm)
	sendCommand(t, outsider, "conversation.subscribe", dm)
	expectSocketEvent(t, outsider, "error", dm)
	own = decode[service.EmployeeProfile](t, call("GET", profile, alex, "", 200))
	if own.Availability != "away" {
		t.Fatal("availability did not persist")
	}

	reply := decode[service.EmployeeProfile](t, call("PATCH", profile, alex,
		`{"display_name":" Alex Team ","status":"Heads down","phone":"+91 (98765) 43210","biography":"Private biography","timezone":"America/New_York"}`, 200))
	if reply.DisplayName != "Alex Team" || reply.Phone != "+919876543210" || reply.Biography != "Private biography" {
		t.Fatal("profile update did not normalize or persist")
	}
	expectSocketEvent(t, peer, "conversation.profiles_changed", dm)
	public := decode[map[string]any](t, call("GET", member, blair, "", 200))
	if !reflect.DeepEqual(public, map[string]any{"id": alex, "display_name": "Alex Team", "availability": "away", "status": "Heads down"}) {
		t.Fatal("public profile did not match the limited projection")
	}
	roles := decode[[]service.ProfileRole](t, call("GET", "/api/v1/me/roles"+workspace, alex, "", 200))
	if len(roles) == 0 || roles[0].Name != "Workspace Owner" || roles[0].Scope != "workspace" {
		t.Fatal("profile role list did not reflect existing RBAC")
	}
	permissions := decode[[]string](t, call("GET", "/api/v1/me/permissions"+workspace, blair, "", 200))
	for _, permission := range permissions {
		if permission == "role.assign" {
			t.Fatal("employee gained role assignment access")
		}
	}

	end := time.Now().Add(time.Hour).UTC().Truncate(time.Second)
	call("PUT", pause, alex, `{"paused_until":"2020-01-01T00:00:00Z"}`, 400)
	call("PUT", pause, alex, fmt.Sprintf(`{"paused_until":%q}`, end.Format(time.RFC3339)), 200)
	result := decode[service.ProfileNotifications](t, call("GET", notifications, alex, "", 200))
	if result.PausedUntil == nil || !result.PausedUntil.Equal(end) {
		t.Fatal("notification pause was not stored as an instant")
	}
	if decode[service.ProfileNotifications](t, call("GET", notifications, blair, "", 200)).PausedUntil != nil {
		t.Fatal("notification pause leaked to teammate")
	}
	call("DELETE", pause, alex, "", 200)
	call("PUT", pause, alex, fmt.Sprintf(`{"paused_until":%q}`, end.Format(time.RFC3339)), 200)
	testdb.Exec(t, ctx, pool, "UPDATE employee_profiles SET notifications_paused_until=now()-interval '1 minute' WHERE user_id=$1", alex)
	if decode[service.ProfileNotifications](t, call("GET", notifications, alex, "", 200)).PausedUntil != nil {
		t.Fatal("expired pause remained active")
	}
	own = decode[service.EmployeeProfile](t, call("PUT", availability, alex, `{"availability":"active"}`, 200))
	if own.Availability != "active" {
		t.Fatal("return to active failed")
	}
	testdb.Exec(t, ctx, pool, "UPDATE workspace_members SET rbac_suspended=TRUE WHERE workspace_id=$1 AND user_id=$2", mainWorkspace, alex)
	call("GET", profile, alex, "", 403)
	call("GET", member, blair, "", 404)
}
