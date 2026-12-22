package httpapi_test

import (
	"context"
	"net/url"
	"strings"
	"testing"
	"time"

	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/httpapi"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
	"skillconnect/api/internal/testdb"
	"skillconnect/api/migrations"
)

type organizationTestVerifier struct{ extra map[string]bool }

func (v organizationTestVerifier) Verify(ctx context.Context, assertion string) (auth.Principal, error) {
	if v.extra[assertion] {
		return auth.Principal{EmployeeID: assertion, SessionID: "test-session"}, nil
	}
	return (trustedTestVerifier{}).Verify(ctx, assertion)
}

func TestOrganizationDirectoryPostgres(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	pool := testdb.Open(t, ctx)
	if _, err := migrations.Apply(ctx, pool); err != nil {
		t.Fatal(err)
	}
	const outsider = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa9"
	const department = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa10"
	const restricted = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa13"
	const limitedRole = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa14"
	testdb.Exec(t, ctx, pool, `INSERT INTO users(id,email,display_name) VALUES
		($1,'alex@example.test','Alex'),($2,'blair@example.test','Blair'),($3,'casey@example.test','Casey'),($4,'other@example.test','Other employee'),($5,'limited@example.test','Limited employee')`, alex, blair, casey, outsider, restricted)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspaces(id,slug,name) VALUES($1,'org-main','Main'),($2,'org-other','Other')`, mainWorkspace, otherWorkspace)
	testdb.Exec(t, ctx, pool, `INSERT INTO workspace_members(workspace_id,user_id) VALUES($1,$3),($1,$4),($1,$5),($2,$6),($1,$7)`, mainWorkspace, otherWorkspace, alex, blair, casey, outsider, restricted)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_assignments(workspace_id,user_id,role_id) SELECT workspace_id,$2,id FROM rbac_roles WHERE workspace_id=$1 AND system_key='workspace_owner'`, mainWorkspace, alex)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_departments(workspace_id,id,name) VALUES($1,$2,'Synthetic Engineering')`, mainWorkspace, department)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_department_members(workspace_id,department_id,user_id) VALUES($1,$2,$3)`, mainWorkspace, department, blair)
	testdb.Exec(t, ctx, pool, `UPDATE workspace_members SET designation='QA Analyst',office_location='Synthetic Mumbai',employment_joined_on='2024-05-17',manager_id=$3 WHERE workspace_id=$1 AND user_id=$2`, mainWorkspace, blair, alex)
	testdb.Exec(t, ctx, pool, `UPDATE workspace_members SET designation='Engineer',office_location='Synthetic Pune' WHERE workspace_id=$1 AND user_id=$2`, mainWorkspace, casey)
	testdb.Exec(t, ctx, pool, `UPDATE workspace_members SET designation='Other secret designation',office_location='Other office' WHERE workspace_id=$1 AND user_id=$2`, otherWorkspace, outsider)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_roles(workspace_id,id,name,rank,color) VALUES($1,$2,'Limited discovery',30,'#123456')`, mainWorkspace, limitedRole)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_role_grants(workspace_id,role_id,permission) VALUES($1,$2,'workspace.view'),($1,$2,'dm.discover_members'),($1,$2,'dm.read')`, mainWorkspace, limitedRole)
	testdb.Exec(t, ctx, pool, `UPDATE rbac_assignments SET revoked_at=now() WHERE workspace_id=$1 AND user_id=$2`, mainWorkspace, restricted)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_assignments(workspace_id,user_id,role_id) VALUES($1,$2,$3)`, mainWorkspace, restricted, limitedRole)
	store := repository.Messaging{Pool: pool}
	verifier := organizationTestVerifier{extra: map[string]bool{outsider: true, restricted: true}}
	router := httpapi.NewRouter(service.Health{}, service.Messaging{Store: store}, verifier, nil)
	httpapi.Profiles{Store: store}.Register(router, verifier)
	httpapi.Administration{Store: authz.Admin{Pool: pool}}.Register(router, verifier)
	directory := "/api/v1/employees?workspace_id=" + mainWorkspace + "&view=organization"
	query := func(actor, filter string) service.DirectoryPage {
		t.Helper()
		res := request(router, "GET", directory+filter, actor, "")
		expectStatus(t, res, 200)
		return decode[service.DirectoryPage](t, res)
	}
	for _, filter := range []string{"&q=analyst", "&office_location=" + url.QueryEscape("synthetic mumbai"), "&department_id=" + department, "&q=engineering"} {
		page := query(alex, filter)
		if len(page.Employees) != 1 || page.Employees[0].ID != blair {
			t.Fatalf("directory filter %s returned %+v", filter, page.Employees)
		}
		org := page.Employees[0].Organization
		if org.Designation != "QA Analyst" || org.OfficeLocation != "Synthetic Mumbai" || org.Manager == nil || org.Manager.ID != alex || org.Manager.DisplayName != "Alex" {
			t.Fatalf("incorrect organization projection: %+v", org)
		}
		if len(page.Departments) != 1 || len(page.Locations) != 2 {
			t.Fatal("directory facets did not include authorized records across filters")
		}
	}
	limited := query(restricted, "&q=analyst")
	if len(limited.Employees) != 1 || len(limited.Employees[0].Departments) != 0 || len(limited.Departments) != 0 {
		t.Fatal("department visibility leaked")
	}
	if len(query(restricted, "&department_id="+department).Employees) != 0 {
		t.Fatal("department filter leaked hidden membership")
	}
	if len(query(alex, "&q=Other+secret").Employees) != 0 {
		t.Fatal("cross-workspace organization data leaked")
	}
	expectStatus(t, request(router, "GET", directory, outsider, ""), 403)
	expectStatus(t, request(router, "GET", directory, "", ""), 401)
	for _, filter := range []string{"&offset=-1", "&offset=abc", "&department_id=invalid", "&availability=unknown"} {
		expectStatus(t, request(router, "GET", directory+filter, alex, ""), 400)
	}
	legacy := request(router, "GET", "/api/v1/employees?workspace_id="+mainWorkspace+"&q=Blair", alex, "")
	expectStatus(t, legacy, 200)
	if strings.Contains(legacy.Body.String(), "organization") {
		t.Fatal("DM picker projection changed")
	}
	peer := request(router, "GET", "/api/v1/employees/"+blair+"/profile?workspace_id="+mainWorkspace+"&view=organization", casey, "")
	expectStatus(t, peer, 200)
	profile := decode[service.DirectoryProfile](t, peer)
	if profile.Organization.Designation != "QA Analyst" || profile.Organization.Manager == nil || len(profile.Departments) != 1 {
		t.Fatal("directory profile omitted permitted fields")
	}
	for _, key := range []string{"email", "phone", "biography", "employment_joined_on", "notifications", "timezone"} {
		if strings.Contains(peer.Body.String(), `"`+key+`"`) {
			t.Fatalf("directory profile disclosed %s", key)
		}
	}
	self := "/api/v1/me/profile?workspace_id=" + mainWorkspace
	result := request(router, "GET", self, blair, "")
	expectStatus(t, result, 200)
	own := decode[service.EmployeeProfile](t, result)
	if own.Organization.EmploymentJoinedOn != "2024-05-17" || own.Organization.Manager == nil || own.Email != "blair@example.test" {
		t.Fatal("own organization record did not load")
	}
	for _, body := range []string{`{"designation":"CEO"}`, `{"office_location":"Other"}`, `{"manager_id":"` + casey + `"}`, `{"employment_joined_on":"2020-01-01"}`, `{"employment_status":"active"}`, `{"organization":{}}`} {
		expectStatus(t, request(router, "PATCH", self, blair, body), 400)
	}
	adminPath := "/api/v1/members?workspace_id=" + mainWorkspace + "&q=Blair"
	admin := request(router, "GET", adminPath, alex, "")
	expectStatus(t, admin, 200)
	if !strings.Contains(admin.Body.String(), `"employment_joined_on":"2024-05-17"`) {
		t.Fatal("member.view administration projection missing")
	}
	expectStatus(t, request(router, "GET", adminPath, blair, ""), 403)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_role_grants(workspace_id,role_id,permission) VALUES($1,$2,'member.list')`, mainWorkspace, limitedRole)
	limitedAdmin := request(router, "GET", adminPath, restricted, "")
	expectStatus(t, limitedAdmin, 200)
	if strings.Contains(limitedAdmin.Body.String(), `"organization"`) || !strings.Contains(limitedAdmin.Body.String(), `"display_name":"Blair"`) {
		t.Fatal("member.list without member.view must not disclose organization details")
	}
	for _, actor := range []string{alex, blair} {
		expectStatus(t, request(router, "PATCH", "/api/v1/members/"+blair+"/organization?workspace_id="+mainWorkspace, actor, `{"designation":"CEO"}`), 404)
	}
	testdb.Exec(t, ctx, pool, `WITH generated AS (INSERT INTO users(email,display_name) SELECT 'synthetic-'||n||'@example.test','Z Fixture '||lpad(n::text,2,'0') FROM generate_series(1,42) n RETURNING id) INSERT INTO workspace_members(workspace_id,user_id) SELECT $1,id FROM generated`, mainWorkspace)
	first := query(alex, "")
	if len(first.Employees) != 40 || first.NextOffset == nil || *first.NextOffset != 40 {
		t.Fatal("first directory page invalid")
	}
	second := query(alex, "&offset=40")
	if len(second.Employees) != 5 || second.NextOffset != nil {
		t.Fatalf("second directory page invalid: %d", len(second.Employees))
	}
	seen := map[string]bool{}
	for _, entry := range append(first.Employees, second.Employees...) {
		if seen[entry.ID] {
			t.Fatal("duplicate employee across pages")
		}
		seen[entry.ID] = true
	}
	testdb.Exec(t, ctx, pool, `UPDATE workspace_members SET rbac_suspended=true WHERE workspace_id=$1 AND user_id=$2`, mainWorkspace, alex)
	if entries := query(casey, "&q=analyst").Employees; len(entries) != 1 || entries[0].Organization.Manager != nil {
		t.Fatal("inactive manager exposed in directory")
	}
}
