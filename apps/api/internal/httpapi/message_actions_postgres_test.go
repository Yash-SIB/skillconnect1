package httpapi_test

import (
	"context"
	"fmt"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"skillconnect/api/internal/httpapi"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
	"skillconnect/api/internal/testdb"
	"skillconnect/api/migrations"
)

func TestMessageActionsPostgres(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	pool := testdb.Open(t, ctx)
	if _, err := migrations.Apply(ctx, pool); err != nil {
		t.Fatal(err)
	}
	testdb.Exec(t, ctx, pool, `INSERT INTO users (id,email,display_name) VALUES
		($1,'alex@example.test','Alex'),($2,'blair@example.test','Blair'),($3,'casey@example.test','Casey');
	`, alex, blair, casey)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspaces (id,slug,name) VALUES ($1,'main','Main'),($2,'other','Other')`, mainWorkspace, otherWorkspace)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspace_members (workspace_id,user_id) VALUES ($1,$3),($1,$4),($2,$5)`, mainWorkspace, otherWorkspace, alex, blair, casey)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_assignments(workspace_id,user_id,role_id)
		SELECT workspace_id,$2,id FROM rbac_roles WHERE workspace_id=$1 AND system_key='workspace_owner'`, mainWorkspace, alex)
	store := repository.Messaging{Pool: pool}
	router := httpapi.NewRouter(service.Health{}, service.Messaging{Store: store, Actions: store}, trustedTestVerifier{}, nil)
	call := func(method, path, employee, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		res := request(router, method, path, employee, body)
		expectStatus(t, res, status)
		return res
	}
	const conversations = "/api/v1/conversations"
	channel := func(name, visibility string) string {
		return decode[service.Conversation](t, call("POST", conversations, alex, fmt.Sprintf(
			`{"workspace_id":%q,"kind":"channel","name":%q,"visibility":%q}`, mainWorkspace, name, visibility), 201)).ID
	}
	public := channel("public-room", "public")
	secret := channel("private-room", "private")
	dm := decode[service.Conversation](t, call("POST", conversations, alex, fmt.Sprintf(
		`{"workspace_id":%q,"kind":"dm","peer_id":%q}`, mainWorkspace, blair), 201)).ID
	messageList := func(channel string) string { return conversations + "/" + channel + "/messages" }
	publicList := messageList(public)
	secretList := messageList(secret)
	dmList := messageList(dm)
	body := func(number int, text string) string {
		return fmt.Sprintf(`{"client_id":"aaaaaaaa-aaaa-aaaa-aaaa-%012d","body":%q}`, number, text)
	}
	parent := decode[service.Message](t, call("POST", publicList, alex, body(1, "public body"), 201))
	confidential := decode[service.Message](t, call("POST", secretList, alex, body(1, "private body"), 201))
	first := decode[service.Message](t, call("POST", dmList, alex, body(1, "DM body"), 201))
	firstPath := dmList + "/" + first.ID
	publicPath := publicList + "/" + parent.ID
	richBody := "~skillconnect.rich.v1~\n" + fmt.Sprintf(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Formatted","marks":[{"type":"bold"},{"type":"underline"}]},{"type":"mention","attrs":{"id":%q,"label":"Alex"}}]}]}`, alex)
	richPayload := func(number int, content string) string { return body(number, content) }
	rich := decode[service.Message](t, call("POST", publicList, alex, richPayload(90, richBody), 201))
	if rich.Body != richBody {
		t.Fatal("rich message did not round-trip")
	}
	call("POST", publicList, alex, richPayload(90, richBody), 200)
	call("POST", publicList, alex, richPayload(91, strings.ReplaceAll(richBody, alex, blair)), 400)
	call("POST", publicList, alex, richPayload(92, strings.ReplaceAll(richBody, "Alex", "False label")), 400)
	bad := "~skillconnect.rich.v1~\n" + `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Link","marks":[{"type":"link","attrs":{"href":"javascript:example"}}]}]}]}`
	call("POST", publicList, alex, richPayload(93, bad), 400)
	call("PATCH", publicList+"/"+rich.ID, alex, fmt.Sprintf(`{"action_version":1,"body":%q}`, bad), 400)
	testdb.Exec(t, ctx, pool, "UPDATE users SET display_name='Alex Renamed' WHERE id=$1", alex)
	call("PATCH", publicList+"/"+rich.ID, alex, fmt.Sprintf(`{"action_version":1,"body":%q}`, strings.ReplaceAll(richBody, "Alex", "Spoofed Name")), 400)
	call("PATCH", publicList+"/"+rich.ID, alex, fmt.Sprintf(`{"action_version":1,"body":%q}`, strings.ReplaceAll(richBody, "Formatted", "Edited")), 200)
	testdb.Exec(t, ctx, pool, "UPDATE users SET display_name='Alex' WHERE id=$1", alex)
	richForward := fmt.Sprintf(`{"client_id":"cccccccc-cccc-cccc-cccc-cccccccccc90","destination_id":%q}`, dm)
	copiedRich := decode[service.Message](t, call("POST", publicList+"/"+rich.ID+"/forward", alex, richForward, 201))
	if strings.Contains(copiedRich.Body, alex) || !strings.Contains(copiedRich.Body, "@Alex") || !strings.Contains(copiedRich.Body, "underline") {
		t.Fatal("forwarded formatting or mention privacy lost")
	}
	publicReaction := publicPath + "/reactions/"
	for _, heart := range []string{"❤️", "❤"} {
		call("PUT", publicReaction+url.PathEscape(heart), alex, "", 200)
	}
	withHeart := decode[service.Message](t, call("GET", publicPath, alex, "", 200))
	if len(withHeart.Reactions) != 1 || withHeart.Reactions[0].Emoji != "❤️" || withHeart.Reactions[0].Count != 1 {
		t.Fatalf("expected one canonical heart: %+v", withHeart.Reactions)
	}
	call("DELETE", publicReaction+url.PathEscape("❤"), alex, "", 200)
	for _, emoji := range []string{"🧑🏽‍🚀", "🇮🇳"} {
		added := decode[service.Message](t, call("PUT", publicReaction+url.PathEscape(emoji), alex, "", 200))
		if len(added.Reactions) != 1 || added.Reactions[0].Emoji != emoji || !added.Reactions[0].Mine {
			t.Fatalf("emoji did not roundtrip: %+v", added.Reactions)
		}
		call("DELETE", publicReaction+url.PathEscape(emoji), alex, "", 200)
	}
	call("PUT", publicReaction+url.PathEscape("plain text"), alex, "", 400)

	call("GET", firstPath, "", "", 401)
	call("GET", firstPath, casey, "", 404)
	call("GET", publicPath, blair, "", 404)
	call("PATCH", firstPath, blair, `{"body":"different author","action_version":1}`, 404)
	call("DELETE", firstPath, blair, `{"action_version":1}`, 404)
	call("PATCH", firstPath, alex, `{"body":"incorrect sender","action_version":1,"sender_id":"not allowed"}`, 400)
	editResults := make(chan *httptest.ResponseRecorder, 2)
	for _, text := range []string{"first edit", "second edit"} {
		go func() {
			editResults <- request(router, "PATCH", firstPath, alex, fmt.Sprintf(`{"body":%q,"action_version":1}`, text))
		}()
	}
	a, b := <-editResults, <-editResults
	if !((a.Code == 200 && b.Code == 409) || (a.Code == 409 && b.Code == 200)) {
		t.Fatalf("concurrent edits returned %d and %d", a.Code, b.Code)
	}
	retried := decode[service.Message](t, call("POST", dmList, alex, body(1, "DM body"), 200))
	if retried.ID != first.ID || retried.EditedAt == nil || retried.Version != 2 {
		t.Fatalf("retry lost edit identity: %+v", retried)
	}

	reaction := firstPath + "/reactions/" + url.PathEscape("👍")
	const attempts = 8
	results := make(chan *httptest.ResponseRecorder, attempts)
	for index := range attempts {
		who := alex
		if index%2 == 0 {
			who = blair
		}
		go func() { results <- request(router, "PUT", reaction, who, "") }()
	}
	for range attempts {
		expectStatus(t, <-results, 200)
	}
	reacted := decode[service.Message](t, call("GET", firstPath, blair, "", 200))
	if len(reacted.Reactions) != 1 || reacted.Reactions[0].Count != 2 || !reacted.Reactions[0].Mine {
		t.Fatalf("reaction aggregation: %+v", reacted.Reactions)
	}
	call("DELETE", reaction, blair, "", 200)
	result := decode[service.Message](t, call("DELETE", reaction, blair, "", 200))
	if len(result.Reactions) != 1 || result.Reactions[0].Count != 1 || result.Reactions[0].Mine {
		t.Fatalf("reaction removal: %+v", result.Reactions)
	}

	call("POST", dmList, alex, fmt.Sprintf(`{"client_id":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","body":"Reply","parent_message_id":%q}`, parent.ID), 404)
	replyBody := fmt.Sprintf(`{"client_id":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","body":"Reply","parent_message_id":%q}`, first.ID)
	reply := decode[service.Message](t, call("POST", dmList, blair, replyBody, 201))
	if reply.ParentID != first.ID {
		t.Fatal("reply lost parent identity")
	}
	call("POST", dmList, blair, replyBody, 200)
	forward := fmt.Sprintf(`{"client_id":"cccccccc-cccc-cccc-cccc-cccccccccccc","destination_id":%q}`, dm)
	call("POST", secretList+"/"+confidential.ID+"/forward", alex, forward, 404)
	forwarded := decode[service.Message](t, call("POST", publicPath+"/forward", alex, forward, 201))
	if forwarded.ForwardedAuthor != "Alex" || forwarded.Body != parent.Body || forwarded.CanEdit {
		t.Fatalf("bad forwarding snapshot: %+v", forwarded)
	}
	call("POST", publicPath+"/forward", alex, forward, 200)
	call("PATCH", dmList+"/"+forwarded.ID, alex, `{"body":"false attribution","action_version":1}`, 404)
	testdb.Exec(t, ctx, pool, `UPDATE conversations SET protected_channel=true WHERE id=$1`, public)
	call("POST", publicPath+"/forward", alex, forward, 404)

	items := "/api/v1/message-personal?workspace_id=" + mainWorkspace
	call("PUT", firstPath+"/personal/saved", alex, `{}`, 204)
	call("PUT", firstPath+"/personal/muted", alex, `{}`, 204)
	call("PUT", firstPath+"/personal/todo", alex, `{"title":"Follow up"}`, 204)
	call("PUT", firstPath+"/personal/reminder", alex, fmt.Sprintf(`{"due_at":%q}`, time.Now().Add(time.Hour).UTC().Format(time.RFC3339)), 204)
	mine := decode[[]service.PersonalItem](t, call("GET", items, alex, "", 200))
	if len(mine) != 4 {
		t.Fatalf("expected four private items, got %d", len(mine))
	}
	call("DELETE", "/api/v1/message-personal/"+mine[0].ID+"?workspace_id="+mainWorkspace, blair, "", 204)
	if got := decode[[]service.PersonalItem](t, call("GET", items, alex, "", 200)); len(got) != 4 {
		t.Fatal("another user removed a private item")
	}
	if got := decode[[]service.PersonalItem](t, call("GET", items, blair, "", 200)); len(got) != 0 {
		t.Fatal("another user read a private item")
	}
	call("GET", items, casey, "", 403)

	unread := "/api/v1/message-unread?workspace_id=" + mainWorkspace
	call("PUT", firstPath+"/unread", alex, "", 204)
	old := decode[[]service.UnreadMarker](t, call("GET", unread, alex, "", 200))[0]
	call("PUT", dmList+"/"+reply.ID+"/unread", alex, "", 204)
	call("DELETE", firstPath+"/unread?version="+old.Version, alex, "", 204)
	markers := decode[[]service.UnreadMarker](t, call("GET", unread, alex, "", 200))
	if len(markers) != 1 || markers[0].MessageID != reply.ID {
		t.Fatal("stale read cleared deliberate unread marker")
	}
	call("DELETE", dmList+"/"+reply.ID+"/unread?version="+markers[0].Version, alex, "", 204)
	if got := decode[[]service.UnreadMarker](t, call("GET", unread, alex, "", 200)); len(got) != 0 {
		t.Fatal("unread marker did not clear")
	}

	deleted := decode[service.Message](t, call("DELETE", firstPath, alex, fmt.Sprintf(`{"action_version":%d}`, result.Version), 200))
	if deleted.DeletedAt == nil || deleted.Body != "" || len(deleted.Reactions) != 0 {
		t.Fatal("tombstone exposed content")
	}
	call("PUT", reaction, alex, "", 404)
	for _, item := range decode[[]service.PersonalItem](t, call("GET", items, alex, "", 200)) {
		if item.Available || item.MessageID != "" || item.ConversationID != "" || item.Title != "" {
			t.Fatalf("unavailable item leaked a reference: %+v", item)
		}
	}
}
