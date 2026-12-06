package httpapi_test

import (
	"context"
	"fmt"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"skillconnect/api/internal/httpapi"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
	"skillconnect/api/internal/testdb"
	"skillconnect/api/migrations"
)

func TestWorkspaceNavigationPostgres(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	pool := testdb.Open(t, ctx)
	if _, err := migrations.Apply(ctx, pool); err != nil {
		t.Fatal(err)
	}
	testdb.Exec(t, ctx, pool, `INSERT INTO users(id,email,display_name) VALUES
		($1,'alex@example.test','Alex'),($2,'blair@example.test','Blair'),($3,'casey@example.test','Casey')`, alex, blair, casey)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspaces(id,slug,name) VALUES($1,'main','Main'),($2,'other','Other')`, mainWorkspace, otherWorkspace)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspace_members(workspace_id,user_id) VALUES($1,$3),($1,$4),($2,$5)`, mainWorkspace, otherWorkspace, alex, blair, casey)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_assignments(workspace_id,user_id,role_id)
		SELECT workspace_id,$2,id FROM rbac_roles WHERE workspace_id=$1 AND system_key='workspace_owner'`, mainWorkspace, alex)
	store := repository.Messaging{Pool: pool}
	verifier := trustedTestVerifier{}
	router := httpapi.NewRouter(service.Health{}, service.Messaging{Store: store, Actions: store}, verifier, nil)
	httpapi.Channels{Store: store}.Register(router, verifier)
	httpapi.Profiles{Store: store}.Register(router, verifier)
	httpapi.WorkspaceNavigation{Store: store}.Register(router, verifier)
	call := func(method, path, actor, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		result := request(router, method, path, actor, body)
		expectStatus(t, result, status)
		return result
	}
	const base = "/api/v1"
	scope := "?workspace_id=" + mainWorkspace
	channel := func(name, visibility string) service.Conversation {
		t.Helper()
		return decode[service.Conversation](t, call("POST", base+"/conversations", alex, fmt.Sprintf(
			`{"workspace_id":%q,"kind":"channel","name":%q,"visibility":%q}`, mainWorkspace, name, visibility), 201))
	}
	secret := channel("secret-room", "private")
	public := channel("public-room", "public")
	dm := decode[service.Conversation](t, call("POST", base+"/conversations", alex, fmt.Sprintf(
		`{"workspace_id":%q,"kind":"dm","peer_id":%q}`, mainWorkspace, blair), 201))
	stars := func(actor string) []string {
		return decode[[]string](t, call("GET", base+"/me/starred"+scope, actor, "", 200))
	}
	starRoute := func(id string) string { return base + "/me/starred/" + id + scope }
	call("GET", base+"/me/starred"+scope, "", "", 401)
	call("GET", base+"/me/starred"+scope, casey, "", 403)
	call("PUT", starRoute(secret.ID), blair, "", 404)
	call("PUT", starRoute(public.ID), blair, "", 404)
	call("PUT", starRoute(secret.ID), alex, "", 204)
	call("PUT", starRoute(secret.ID), alex, "", 204)
	call("PUT", starRoute(dm.ID), alex, "", 204)
	if got := stars(alex); len(got) != 2 || !slices.Contains(got, dm.ID) || !slices.Contains(got, secret.ID) || len(stars(blair)) != 0 {
		t.Fatalf("unexpected stars: %v", got)
	}
	testdb.Exec(t, ctx, pool, `UPDATE conversation_members SET left_at=now() WHERE conversation_id=$1 AND user_id=$2`, secret.ID, alex)
	if got := stars(alex); !slices.Equal(got, []string{dm.ID}) {
		t.Fatalf("stale conversation was not hidden: %v", got)
	}
	call("DELETE", starRoute(dm.ID), alex, "", 204)
	if len(stars(alex)) != 0 {
		t.Fatal("unstar did not persist")
	}

	discovered := decode[struct {
		Channels []service.Conversation `json:"channels"`
	}](t,
		call("GET", base+"/channels/discover"+scope, blair, "", 200)).Channels
	if len(discovered) != 1 || discovered[0].ID != public.ID || !discovered[0].CanJoin || discovered[0].MemberCount != nil {
		t.Fatalf("unexpected discovered channels: %+v", discovered)
	}
	employees := decode[struct {
		Employees []service.Member `json:"employees"`
	}](t,
		call("GET", base+"/employees"+scope+"&q=bla", alex, "", 200)).Employees
	if len(employees) != 1 || employees[0].ID != blair || employees[0].Availability != "active" {
		t.Fatal("employee search did not respect workspace or filter")
	}
	profile := decode[map[string]any](t, call("GET", base+"/employees/"+blair+"/profile"+scope, alex, "", 200))
	if len(profile) != 4 || profile["display_name"] != "Blair" || profile["status"] != "" {
		t.Fatalf("unexpected directory profile: %+v", profile)
	}
	call("GET", base+"/employees/"+casey+"/profile"+scope, alex, "", 404)
	call("GET", base+"/employees/"+blair+"/profile"+scope, casey, "", 403)

	messages := base + "/conversations/" + dm.ID + "/messages"
	msg := decode[service.Message](t, call("POST", messages, alex, `{"client_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa99","body":"Navigation test preview"}`, 201))
	asset := messages + "/" + msg.ID
	for _, actor := range []string{alex, blair} {
		call("PUT", asset+"/personal/saved", actor, `{}`, 204)
	}
	call("PUT", asset+"/personal/todo", alex, `{"title":"Keep this task","completed":true}`, 204)
	personal := func(actor string) []service.PersonalItem {
		t.Helper()
		return decode[[]service.PersonalItem](t, call("GET", base+"/message-personal"+scope, actor, "", 200))
	}
	var saved string
	for _, item := range personal(alex) {
		if item.Kind == "saved" {
			saved = item.ID
			if item.Preview != "Navigation test preview" || item.Sender != "Alex" {
				t.Fatal("authorized preview missing")
			}
		}
	}
	move := base + "/message-personal/" + saved + "/move-to-todo" + scope
	call("POST", move, blair, "", 404)
	call("POST", move, alex, "", 204)
	if got := personal(alex); len(got) != 1 || got[0].Kind != "todo" || got[0].Title != "Keep this task" || !got[0].Completed {
		t.Fatalf("move overwrote an existing to-do: %+v", got)
	}
	call("PUT", asset+"/personal/saved", alex, `{}`, 204)
	call("DELETE", base+"/message-personal/saved"+scope, alex, "", 204)
	if len(personal(alex)) != 1 || len(personal(blair)) != 1 {
		t.Fatal("clear removed another employee's save or a to-do")
	}
	if got := decode[service.Message](t, call("GET", asset, alex, "", 200)); got.Body != msg.Body {
		t.Fatal("clear touched the original message")
	}
	testdb.Exec(t, ctx, pool, `UPDATE rbac_assignments SET revoked_at=now() WHERE workspace_id=$1 AND user_id=$2`, mainWorkspace, blair)
	stale := personal(blair)
	if len(stale) != 1 || stale[0].Available || stale[0].MessageID != "" || stale[0].Preview != "" || stale[0].Sender != "" {
		t.Fatal("stale saved item exposed an unavailable source")
	}
	call("POST", base+"/message-personal/"+stale[0].ID+"/move-to-todo"+scope, blair, "", 404)
	testdb.Exec(t, ctx, pool, `UPDATE rbac_assignments SET revoked_at=NULL WHERE workspace_id=$1 AND user_id=$2`, mainWorkspace, blair)
	testdb.Exec(t, ctx, pool, `UPDATE workspace_members SET rbac_suspended=true WHERE workspace_id=$1 AND user_id=$2`, mainWorkspace, alex)
	call("GET", base+"/employees/"+alex+"/profile"+scope, blair, "", 404)
	call("GET", base+"/me/starred"+scope, alex, "", 403)
}
