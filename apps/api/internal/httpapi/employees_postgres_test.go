package httpapi_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"skillconnect/api/internal/httpapi"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
	"skillconnect/api/internal/testdb"
	"skillconnect/api/migrations"
)

func TestEmployeeDirectoryAndConcurrentDMPostgres(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	pool := testdb.Open(t, ctx)
	if _, err := migrations.Apply(ctx, pool); err != nil {
		t.Fatal(err)
	}
	disabled := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4"
	removed := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5"
	testdb.Exec(t, ctx, pool, `INSERT INTO users(id,email,display_name,disabled_at) VALUES
      ($1,'alex@example.test','Alex',NULL),($2,'blair@example.test','Blair',NULL),
      ($3,'casey@example.test','Casey',NULL),($4,'disabled@example.test','Disabled',now()),
      ($5,'removed@example.test','Removed',NULL)`, alex, blair, casey, disabled, removed)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspaces(id,slug,name) VALUES($1,'first','First'),($2,'other','Other')`, mainWorkspace, otherWorkspace)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspace_members(workspace_id,user_id,removed_at)
       VALUES($1,$3,NULL),($1,$4,NULL),($2,$5,NULL),($1,$6,NULL),($1,$7,now())`,
		mainWorkspace, otherWorkspace, alex, blair, casey, disabled, removed)
	notices := make(chan string, 6)
	router := httpapi.NewRouter(service.Health{}, service.Messaging{
		Store: repository.Messaging{Pool: pool}, NotifyConversation: func(id string) { notices <- id },
	}, trustedTestVerifier{}, nil)
	path := "/api/v1/employees?workspace_id=" + mainWorkspace
	expectStatus(t, request(router, "GET", path, "", ""), 401)
	expectStatus(t, request(router, "GET", path, casey, ""), 403)
	expectStatus(t, request(router, "GET", path+"&q="+strings.Repeat("x", 101), alex, ""), 400)
	found := request(router, "GET", path+"&q=bLa", alex, "")
	expectStatus(t, found, 200)
	if result := decode[struct {
		Employees []service.Member `json:"employees"`
	}](t, found); len(result.Employees) != 1 || result.Employees[0].ID != blair {
		t.Fatal("directory returned ineligible employees or failed name matching")
	}
	all := request(router, "GET", path, alex, "")
	expectStatus(t, all, 200)
	if got := all.Body.String(); strings.Contains(got, "example.test") || strings.Contains(got, "Disabled") || strings.Contains(got, "Removed") ||
		strings.Contains(got, "Casey") || strings.Contains(got, "Alex") {
		t.Fatalf("Unexpected directory fields: %s", got)
	}

	const conversationPath = "/api/v1/conversations"
	body := func(peer string) string {
		return `{"workspace_id":"` + mainWorkspace + `","kind":"dm","peer_id":"` + peer + `"}`
	}
	for _, peer := range []string{casey, disabled, removed} {
		expectStatus(t, request(router, "POST", conversationPath, alex, body(peer)), 404)
	}
	type result struct {
		code     int
		location string
	}
	replies := make(chan result, 2)
	var group sync.WaitGroup
	for _, pair := range [][2]string{{alex, blair}, {blair, alex}} {
		group.Go(func() {
			res := request(router, "POST", conversationPath, pair[0], body(pair[1]))
			var conv service.Conversation
			if err := json.Unmarshal(res.Body.Bytes(), &conv); err != nil {
				replies <- result{code: res.Code}
				return
			}
			replies <- result{res.Code, conv.ID}
		})
	}
	group.Wait()
	first, second := <-replies, <-replies
	if first.location == "" || first.location != second.location || first.code+second.code != http.StatusCreated+http.StatusOK {
		t.Fatalf("concurrent DM must create one row: %+v %+v", first, second)
	}
	if len(notices) != 2 {
		t.Fatalf("want two targeted invalidations, got %d", len(notices))
	}
	actor, peer := <-notices, <-notices
	if actor == peer || (actor != alex && actor != blair) || (peer != alex && peer != blair) {
		t.Fatal("DM invalidation escaped its pair")
	}
}
