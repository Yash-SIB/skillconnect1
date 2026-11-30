package calls

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/testdb"
	"skillconnect/api/migrations"
)

const a = "f0000000-0000-4000-8000-000000000002"
const b = "f0000000-0000-4000-8000-000000000003"
const outsider = "f0000000-0000-4000-8000-000000000006"
const dm = "f0000000-0000-4000-8000-000000000005"
const testCall = "00000000-0000-4000-8000-000000000010"
const tabA = "00000000-0000-4000-8000-000000000020"
const tabB = "00000000-0000-4000-8000-000000000021"
const tabC = "00000000-0000-4000-8000-000000000022"

type inviteVerifier struct{}

func (inviteVerifier) Verify(_ context.Context, supplied string) (auth.Principal, error) {
	switch supplied {
	case a, b, outsider:
		return auth.Principal{EmployeeID: supplied, SessionID: "fixture"}, nil
	}
	return auth.Principal{}, errors.New("invalid")
}

func TestInvitationsPostgres(t *testing.T) {
	ctx := context.Background()
	pool := testdb.Open(t, ctx)
	if _, err := migrations.Apply(ctx, pool); err != nil {
		t.Fatal(err)
	}
	testdb.Exec(t, ctx, pool, "INSERT INTO users(id,email,display_name) VALUES($1,'a@example.test','A'),($2,'b@example.test','B'),($3,'c@example.test','C')", a, b, outsider)
	const ws = "f0000000-0000-4000-8000-000000000001"
	const channel = "f0000000-0000-4000-8000-000000000004"
	testdb.Exec(t, ctx, pool, "INSERT INTO workspaces(id,slug,name) VALUES($1,'test','Test')", ws)
	testdb.Exec(t, ctx, pool, "INSERT INTO workspace_members(workspace_id,user_id) VALUES($1,$2),($1,$3),($1,$4)", ws, a, b, outsider)
	testdb.Exec(t, ctx, pool, "INSERT INTO conversations(id,workspace_id,kind,channel_name,channel_visibility) VALUES ($1,$2,'channel','general','private')", channel, ws)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "INSERT INTO conversations(id,workspace_id,kind,dm_user_low,dm_user_high) VALUES ($1,$2,'dm',$3,$4)", dm, ws, a, b); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, "INSERT INTO conversation_members(workspace_id,conversation_id,user_id,conversation_kind,dm_peer_id) VALUES ($1,$2,$3,'dm',$4),($1,$2,$4,'dm',$3)", ws, dm, a, b); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}

	media := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }))
	defer media.Close()
	events := make(chan [2]string, 16)
	invites := Invitations{Pool: pool, Notify: func(first, second string) { events <- [2]string{first, second} }, Media: &Handler{endpoint: "ws" + strings.TrimPrefix(media.URL, "http"), key: "dev", secret: []byte("test"), now: time.Now}}
	mux := http.NewServeMux()
	invites.Register(mux, inviteVerifier{})
	request := func(method, path, id, tab, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if id != "" {
			r.Header.Set("Authorization", "Bearer "+id)
		}
		r.Header.Set("X-Call-Tab", tab)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	expect := func(code int, w *httptest.ResponseRecorder) {
		t.Helper()
		if w.Code != code {
			t.Fatalf("want %d, got %d: %s", code, w.Code, w.Body)
		}
	}
	start := "/api/v1/conversations/" + dm + "/calls"
	action := "/api/v1/calls/" + testCall + "/"
	active := "/api/v1/calls/active"
	body := "{\"id\":\"" + testCall + "\",\"kind\":\"voice\"}"
	expect(401, request("POST", start, "", tabA, body))
	expect(404, request("POST", start, outsider, tabA, body))
	expect(404, request("POST", "/api/v1/conversations/"+channel+"/calls", a, tabA, body))
	testdb.Exec(t, ctx, pool, "UPDATE users SET disabled_at=now() WHERE id=$1", b)
	expect(404, request("POST", start, a, tabA, body))
	testdb.Exec(t, ctx, pool, "UPDATE users SET disabled_at=NULL WHERE id=$1", b)
	expect(201, request("POST", start, a, tabA, body))
	expect(200, request("POST", start, a, tabA, body))
	expect(409, request("POST", start, b, tabB, strings.ReplaceAll(body, testCall, "00000000-0000-4000-8000-000000000011")))
	select {
	case got := <-events:
		if got != [2]string{a, b} {
			t.Fatal(got)
		}
	default:
		t.Fatal("missing notification")
	}
	if len(events) != 0 {
		t.Fatal("duplicate invalidation")
	}
	if w := request("GET", active, b, tabB, ""); w.Code != 200 || !strings.Contains(w.Body.String(), "ringing") {
		t.Fatal("recovery did not find ringing invitation")
	}
	if w := request("GET", active, outsider, tabC, ""); strings.TrimSpace(w.Body.String()) != "{}" {
		t.Fatal("outsider got invitation")
	}
	expect(403, request("POST", action+"accept", a, tabA, ""))
	expect(403, request("POST", action+"decline", a, tabA, ""))
	expect(403, request("POST", action+"cancel", b, tabB, ""))
	expect(404, request("POST", action+"token", a, tabA, ""))
	var wg sync.WaitGroup
	results := make(chan struct {
		tab    string
		status int
	}, 2)
	for _, tab := range []string{tabB, tabC} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results <- struct {
				tab    string
				status int
			}{tab, request("POST", action+"accept", b, tab, "").Code}
		}()
	}
	wg.Wait()
	close(results)
	winner := ""
	for result := range results {
		if result.status == 200 {
			if winner != "" {
				t.Fatal("both tabs accepted")
			}
			winner = result.tab
		} else if result.status != 403 {
			t.Fatalf("losing tab: %d", result.status)
		}
	}
	if winner == "" {
		t.Fatal("no winning tab")
	}
	expect(200, request("POST", action+"token", b, winner, ""))
	expect(404, request("POST", action+"token", outsider, tabC, ""))
	testdb.Exec(t, ctx, pool, "UPDATE users SET disabled_at=now() WHERE id=$1", b)
	expect(404, request("POST", action+"token", b, winner, ""))
	expect(404, request("POST", action+"token", a, tabA, ""))
	testdb.Exec(t, ctx, pool, "UPDATE users SET disabled_at=NULL WHERE id=$1", b)
	expect(200, request("POST", action+"end", a, tabA, ""))
	expect(404, request("POST", action+"token", b, winner, ""))
	testdb.Exec(t, ctx, pool, "UPDATE calls SET status='ringing',expires_at=now()-interval '1 second' WHERE id=$1", testCall)
	expect(409, request("POST", action+"accept", b, winner, ""))
	if w := request("GET", active, a, tabA, ""); !strings.Contains(w.Body.String(), "missed") {
		t.Fatal("missed state not recoverable")
	}
	testdb.Exec(t, ctx, pool, "UPDATE calls SET created_at=now()-interval '6 seconds' WHERE id=$1", testCall)
	startResults := make(chan int, 2)
	for index, employee := range []string{a, b} {
		id := []string{"00000000-0000-4000-8000-000000000013", "00000000-0000-4000-8000-000000000014"}[index]
		req := strings.ReplaceAll(body, testCall, id)
		wg.Go(func() { startResults <- request("POST", start, employee, tabA, req).Code })
	}
	wg.Wait()
	first, second := <-startResults, <-startResults
	if !(first == 201 && second == 409 || first == 409 && second == 201) {
		t.Fatalf("simultaneous starts: got %d and %d, want 201 and 409", first, second)
	}
}
