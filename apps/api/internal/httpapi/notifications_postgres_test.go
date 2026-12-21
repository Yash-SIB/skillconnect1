package httpapi_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"skillconnect/api/internal/httpapi"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
	"skillconnect/api/internal/testdb"
	"skillconnect/api/migrations"
)

func TestNotificationInboxPostgres(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	pool := testdb.Open(t, ctx)
	if _, err := migrations.Apply(ctx, pool); err != nil {
		t.Fatal(err)
	}
	testdb.Exec(t, ctx, pool, `INSERT INTO users (id,email,display_name) VALUES
		($1,'alex@example.test','Alex'),($2,'blair@example.test','Blair'),($3,'casey@example.test','Casey')`, alex, blair, casey)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspaces (id,slug,name) VALUES ($1,'main','Main'),($2,'other','Other')`, mainWorkspace, otherWorkspace)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspace_members (workspace_id,user_id)
		VALUES ($1,$3),($1,$4),($1,$5),($2,$5)`, mainWorkspace, otherWorkspace, alex, blair, casey)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_assignments(workspace_id,user_id,role_id)
		SELECT workspace_id,$2,id FROM rbac_roles WHERE workspace_id=$1 AND system_key='workspace_owner'`, mainWorkspace, alex)

	var invalidations []string
	notify := func(employee string) { invalidations = append(invalidations, employee) }
	store := repository.Messaging{Pool: pool}
	verifier := trustedTestVerifier{}
	router := httpapi.NewRouter(service.Health{}, service.Messaging{Store: store, Actions: store, NotifyPersonal: notify}, verifier, nil)
	httpapi.Notifications{Store: store, NotifyPersonal: notify}.Register(router, verifier)

	const conversations = "/api/v1/conversations"
	const inbox = "/api/v1/me/notification-inbox"
	query := "?workspace_id=" + mainWorkspace
	get := func(user string) service.NotificationInbox {
		t.Helper()
		res := request(router, "GET", inbox+query, user, "")
		expectStatus(t, res, 200)
		return decode[service.NotificationInbox](t, res)
	}
	postConversation := func(details string) string {
		t.Helper()
		response := request(router, "POST", conversations, alex, fmt.Sprintf(`{"workspace_id":%q,%s}`, mainWorkspace, details))
		expectStatus(t, response, 201)
		return conversations + "/" + decode[service.Conversation](t, response).ID
	}
	dm := postConversation(fmt.Sprintf(`"kind":"dm","peer_id":%q`, blair))
	channel := postConversation(`"kind":"channel","visibility":"private","name":"planning"`)
	channelID := channel[len(conversations)+1:]
	testdb.Exec(t, ctx, pool, `INSERT INTO conversation_members(workspace_id,conversation_id,user_id,conversation_kind)
		VALUES ($1,$2,$3,'channel')`, mainWorkspace, channelID, blair)
	send := func(user, conversation, body, parent string, id, status int) service.Message {
		t.Helper()
		clientID := fmt.Sprintf("aaaaaaaa-aaaa-aaaa-aaaa-%012d", id)
		data := fmt.Sprintf(`{"client_id":%q,"body":%q,"parent_message_id":%q}`, clientID, body, parent)
		if parent == "" {
			data = fmt.Sprintf(`{"client_id":%q,"body":%q}`, clientID, body)
		}
		result := request(router, "POST", conversation+"/messages", user, data)
		expectStatus(t, result, status)
		return decode[service.Message](t, result)
	}
	mention := func(id, label string) string {
		return "~skillconnect.rich.v1~\n" + fmt.Sprintf(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"mention","attrs":{"id":%q,"label":%q}}]}]}`, id, label)
	}

	expectStatus(t, request(router, "GET", inbox+query, "", ""), 401)
	expectStatus(t, request(router, "GET", inbox+"?workspace_id="+otherWorkspace, blair, ""), 403)
	parent := send(blair, dm, "Parent", "", 1, 201)
	mentionMessage := send(alex, dm, mention(blair, "Blair"), parent.ID, 2, 201)
	send(alex, dm, mention(blair, "Blair"), parent.ID, 2, 200)
	first := get(blair)
	if first.Unread != 1 || len(first.Items) != 1 || first.Items[0].MessageID != mentionMessage.ID || first.Items[0].Kind != "mention" {
		t.Fatalf("want one mention rather than duplicate or reply, got %+v", first)
	}
	if len(invalidations) != 1 || invalidations[0] != blair {
		t.Fatalf("want one targeted invalidation after commit, got %v", invalidations)
	}
	single := inbox + "/mention/" + first.Items[0].ID + "/read" + query
	expectStatus(t, request(router, "PUT", single, casey, ""), 404)
	expectStatus(t, request(router, "PUT", single, blair, ""), 204)
	expectStatus(t, request(router, "PUT", single, blair, ""), 204)
	if len(invalidations) != 2 || invalidations[1] != blair {
		t.Fatalf("reading a notice twice should invalidate only once, got %v", invalidations)
	}

	send(alex, dm, "Reply", parent.ID, 3, 201)
	expectStatus(t, request(router, "PUT", dm+"/messages/"+parent.ID+"/personal/muted", blair, "{}"), 204)
	send(alex, dm, "Muted reply", parent.ID, 4, 201)
	channelMention := send(alex, channel, mention(blair, "Blair"), "", 5, 201)

	future := fmt.Sprintf(`{"due_at":%q}`, time.Now().Add(time.Hour).UTC().Format(time.RFC3339))
	expectStatus(t, request(router, "PUT", channel+"/messages/"+channelMention.ID+"/personal/reminder", blair, future), 204)
	if state := get(blair); state.Unread != 2 || len(state.Items) != 3 {
		t.Fatalf("want unread reply and channel mention, without muted reply or future reminder, got %+v", state)
	}
	expectStatus(t, request(router, "PUT", inbox+"/read"+query, blair, ""), 204)
	testdb.Exec(t, ctx, pool, `UPDATE personal_message_items SET due_at=now()-interval '1 minute'
		WHERE workspace_id=$1 AND user_id=$2 AND kind='reminder'`, mainWorkspace, blair)
	if state := get(blair); state.Unread != 1 || len(state.Items) != 4 {
		t.Fatalf("want due reminder after marking previous items read, got %+v", state)
	}
	testdb.Exec(t, ctx, pool, `UPDATE conversation_members SET left_at=now()
		WHERE workspace_id=$1 AND conversation_id=$2 AND user_id=$3`, mainWorkspace, channelID, blair)
	if state := get(blair); state.Unread != 0 || len(state.Items) != 2 {
		t.Fatalf("want revoked channel mention and reminder hidden, got %+v", state)
	}
	if state := get(casey); len(state.Items) != 0 || state.Unread != 0 {
		t.Fatalf("want no visibility into other members' notifications, got %+v", state)
	}
	expectStatus(t, request(router, "GET", channel+"/messages/"+channelMention.ID, blair, ""), 404)
}
