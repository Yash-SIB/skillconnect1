package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/httpapi"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
	"skillconnect/api/internal/testdb"
	"skillconnect/api/migrations"
)

const (
	workspace     = "99000000-0000-4000-8000-000000000001"
	organizer     = "99000000-0000-4000-8000-000000000002"
	teammate      = "99000000-0000-4000-8000-000000000003"
	inactive      = "99000000-0000-4000-8000-000000000004"
	foreign       = "99000000-0000-4000-8000-000000000005"
	thirdEmployee = "99000000-0000-4000-8000-000000000007"
)

type groupVerifier struct{}

func (groupVerifier) Verify(_ context.Context, token string) (auth.Principal, error) {
	switch token {
	case organizer, teammate, inactive, foreign, thirdEmployee:
		return auth.Principal{EmployeeID: token, SessionID: "test"}, nil
	default:
		return auth.Principal{}, errors.New("denied")
	}
}

type groupMedia struct{ closeFails bool }

func (*groupMedia) PrepareMeeting(context.Context, string) error { return nil }
func (m *groupMedia) CloseMeeting(context.Context, string) error {
	if m.closeFails {
		return errors.New("unavailable")
	}
	return nil
}
func (*groupMedia) IssueMeeting(w http.ResponseWriter, employee, name, id string, camera, screen bool) {
	_ = json.NewEncoder(w).Encode(map[string]any{"employee": employee, "id": id, "camera": camera})
}

func TestChannelMembershipAndMeetingsPostgres(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool := testdb.Open(t, ctx)
	if _, err := migrations.Apply(ctx, pool); err != nil {
		t.Fatal(err)
	}
	testdb.Exec(t, ctx, pool, `INSERT INTO workspaces(id,slug,name) VALUES($1,'team','Team'),
        ('99000000-0000-4000-8000-000000000006','other','Other')`, workspace)
	testdb.Exec(t, ctx, pool, `INSERT INTO users(id,email,display_name,disabled_at) VALUES
       ($1,'a@example.test','A',NULL),($2,'b@example.test','B',NULL),($3,'disabled@example.test','Disabled',now()),($4,'d@example.test','D',NULL),($5,'c@example.test','C',NULL)`,
		organizer, teammate, inactive, foreign, thirdEmployee)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspace_members(workspace_id,user_id) VALUES($1,$2),($1,$3),($1,$4),
        ('99000000-0000-4000-8000-000000000006',$5),($1,$6)`, workspace, organizer, teammate, inactive, foreign, thirdEmployee)

	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_assignments(workspace_id,user_id,role_id)
        SELECT workspace_id,$2,id FROM rbac_roles WHERE workspace_id=$1 AND system_key='workspace_owner'`, workspace, organizer)
	store := repository.Messaging{Pool: pool}
	verifier := groupVerifier{}
	media := &groupMedia{}
	router := httpapi.NewRouter(service.Health{}, service.Messaging{Store: store}, verifier, nil)
	httpapi.Channels{Store: store, Media: media}.Register(router, verifier)
	request := func(actor, method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body)).WithContext(ctx)
		if actor != "" {
			req.Header.Set("Authorization", "Bearer "+actor)
		}
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		return response
	}
	expect := func(status int, r *httptest.ResponseRecorder) {
		t.Helper()
		if r.Code != status {
			t.Fatalf("want %d, got %d: %s", status, r.Code, r.Body)
		}
	}
	base := "/api/v1/conversations"
	create := func(name, visibility string) service.Conversation {
		response := request(organizer, "POST", base, `{"workspace_id":"`+workspace+`","kind":"channel","name":"`+name+
			`","visibility":"`+visibility+`","description":" Planning " }`)
		expect(201, response)
		var c service.Conversation
		if err := json.Unmarshal(response.Body.Bytes(), &c); err != nil {
			t.Fatal(err)
		}
		if c.Description != "Planning" || c.ID == "" {
			t.Fatalf("unexpected channel %+v", c)
		}
		return c
	}
	channel := create("#Engineering", "private")
	if channel.Name != "engineering" {
		t.Fatal(channel.Name)
	}
	body := `{"workspace_id":"` + workspace + `","kind":"channel","name":"engineering","visibility":"public"}`
	expect(401, request("", "POST", base, body))
	expect(409, request(organizer, "POST", base, body))
	expect(403, request(foreign, "POST", base, body))
	expect(400, request(organizer, "POST", base, `{"workspace_id":"`+workspace+`","kind":"channel","name":"bad--name","visibility":"private"}`))
	path := base + "/" + channel.ID
	member := func(actor, action, target string) *httptest.ResponseRecorder {
		var body string
		if target != "" {
			body = `{"employee_id":"` + target + `"}`
		}
		return request(actor, "POST", path+"/channel-membership/"+action, body)
	}
	expect(404, request(teammate, "GET", path+"/members", ""))
	expect(404, member(teammate, "join", ""))
	expect(404, member(organizer, "add", foreign))
	expect(404, member(organizer, "add", inactive))
	expect(204, member(organizer, "add", teammate))
	expect(409, member(organizer, "add", teammate))
	expect(403, member(teammate, "remove", organizer))
	expect(409, member(organizer, "leave", ""))
	expect(200, request(teammate, "GET", path+"/members", ""))

	open := create("announcements", "public")
	discovery := request(teammate, "GET", "/api/v1/channels/discover?workspace_id="+workspace, "")
	expect(200, discovery)
	if !bytes.Contains(discovery.Body.Bytes(), []byte(open.ID)) || bytes.Contains(discovery.Body.Bytes(), []byte(channel.ID)) {
		t.Fatal("incorrect public discovery")
	}
	expect(204, request(teammate, "POST", base+"/"+open.ID+"/channel-membership/join", ""))
	expect(204, request(teammate, "POST", base+"/"+open.ID+"/channel-membership/leave", ""))

	responses := make(chan *httptest.ResponseRecorder, 2)
	var group sync.WaitGroup
	for _, actor := range []string{organizer, teammate} {
		group.Go(func() { responses <- request(actor, "POST", path+"/meetings", `{"kind":"video"}`) })
	}
	group.Wait()
	one, two := <-responses, <-responses
	if one.Code+two.Code != 401 {
		t.Fatalf("want 201 and 200, got %d and %d: %s / %s", one.Code, two.Code, one.Body, two.Body)
	}
	var first, second service.Meeting
	_ = json.Unmarshal(one.Body.Bytes(), &first)
	_ = json.Unmarshal(two.Body.Bytes(), &second)
	if first.ID == "" || first.ID != second.ID {
		t.Fatal("start created two meetings")
	}
	meeting := "/api/v1/meetings/" + first.ID
	expect(404, request(foreign, "POST", meeting+"/token", ""))
	expect(401, request("", "POST", meeting+"/token", ""))
	expect(200, request(teammate, "POST", meeting+"/token", ""))
	nonHost := organizer
	if first.CreatedBy == organizer {
		nonHost = teammate
	}
	expect(403, request(nonHost, "POST", meeting+"/end", ""))
	independent := request(organizer, "POST", base+"/"+open.ID+"/meetings", `{"kind":"voice"}`)
	expect(201, independent)
	if bytes.Contains(independent.Body.Bytes(), []byte(first.ID)) {
		t.Fatal("room id was reused")
	}
	media.closeFails = true
	expect(202, request(first.CreatedBy, "POST", meeting+"/end", ""))
	queued, err := store.PendingMeetingClosures(ctx)
	if err != nil || len(queued) != 1 || queued[0] != first.ID {
		t.Fatalf("closure not persisted: %v %v", queued, err)
	}
	expect(409, request(teammate, "POST", meeting+"/token", ""))
	media.closeFails = false
	expect(200, request(first.CreatedBy, "POST", meeting+"/end", ""))
	expect(204, member(organizer, "add", thirdEmployee))
	employees := []string{organizer, teammate, thirdEmployee}
	for _, host := range employees {
		response := request(host, "POST", path+"/meetings", `{"kind":"video"}`)
		expect(201, response)
		var started service.Meeting
		if err := json.Unmarshal(response.Body.Bytes(), &started); err != nil || !started.CanEnd || started.CreatedBy != host {
			t.Fatalf("incorrect organizer response: %+v, %v", started, err)
		}
		meetingPath := "/api/v1/meetings/" + started.ID
		for _, viewer := range employees {
			if viewer != host {
				expect(403, request(viewer, "POST", meetingPath+"/end", ""))
			}
			response := request(viewer, "GET", path+"/meetings/active", "")
			expect(200, response)
			var snapshot struct{ Meeting *service.Meeting }
			if err := json.Unmarshal(response.Body.Bytes(), &snapshot); err != nil || snapshot.Meeting == nil ||
				snapshot.Meeting.ID != started.ID || snapshot.Meeting.CanEnd != (viewer == host) {
				t.Fatalf("incorrect active meeting permissions for %s: %s, %v", viewer, response.Body, err)
			}
		}
		expect(200, request(host, "POST", meetingPath+"/end", ""))
	}
	response := request(organizer, "POST", path+"/meetings", `{"kind":"video"}`)
	expect(201, response)
	if err := json.Unmarshal(response.Body.Bytes(), &second); err != nil {
		t.Fatal(err)
	}
	if second.ID == first.ID {
		t.Fatal("ended room was reused")
	}
	secondPath := "/api/v1/meetings/" + second.ID
	expect(403, request(teammate, "POST", secondPath+"/end", ""))
	expect(200, request(teammate, "POST", secondPath+"/token", ""))
	expect(204, member(organizer, "remove", teammate))
	expect(404, request(teammate, "POST", secondPath+"/token", ""))
	expect(409, request(organizer, "POST", secondPath+"/token", ""))
	expect(404, request(teammate, "GET", path+"/messages", ""))

	expect(204, member(organizer, "add", teammate))
	response = request(organizer, "POST", path+"/meetings", `{"kind":"voice"}`)
	expect(201, response)
	var third service.Meeting
	if err := json.Unmarshal(response.Body.Bytes(), &third); err != nil {
		t.Fatal(err)
	}
	thirdToken := "/api/v1/meetings/" + third.ID + "/token"
	expect(200, request(teammate, "POST", thirdToken, ""))
	testdb.Exec(t, ctx, pool, "UPDATE users SET disabled_at=now() WHERE id=$1", teammate)
	expect(404, request(teammate, "POST", thirdToken, ""))
	retired, err := store.RetireInvalidMeetings(ctx)
	if err != nil || len(retired) != 1 || retired[0].ID != third.ID {
		t.Fatalf("disabled grant was not retired: %v %v", retired, err)
	}
	expect(409, request(organizer, "POST", thirdToken, ""))
}
