package migrations

import (
	"context"
	"errors"
	"io/fs"
	"testing"
	"testing/fstest"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"skillconnect/api/internal/testdb"
)

func TestOrganizationUpgradePreservesMembership(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool := testdb.Open(t, ctx)
	previous := fstest.MapFS{}
	names, err := fs.Glob(sqlFiles, "*.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range names {
		if name == "0011_employee_organization.sql" {
			continue
		}
		raw, err := sqlFiles.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		previous[name] = &fstest.MapFile{Data: raw}
	}
	if count, err := apply(ctx, pool, previous); err != nil || count != 10 {
		t.Fatalf("prior schema: %d %v", count, err)
	}
	const first = "10000000-0000-4000-8000-000000000001"
	const second = "10000000-0000-4000-8000-000000000002"
	const third = "10000000-0000-4000-8000-000000000003"
	const workspace = "10000000-0000-4000-8000-000000000011"
	const other = "10000000-0000-4000-8000-000000000012"
	mustExec(t, ctx, pool, `INSERT INTO users(id,email,display_name) VALUES ($1,'one@example.test','One'),($2,'two@example.test','Two'),($3,'three@example.test','Three')`, first, second, third)
	mustExec(t, ctx, pool, `INSERT INTO workspaces(id,slug,name) VALUES($1,'org','Org'),($2,'other','Other')`, workspace, other)
	mustExec(t, ctx, pool, `INSERT INTO workspace_members(workspace_id,user_id,joined_at) VALUES($1,$2,'2024-01-01'),($1,$3,'2024-02-01'),($4,$5,'2024-03-01')`, workspace, first, second, other, third)
	if count, err := Apply(ctx, pool); err != nil || count != 1 {
		t.Fatalf("upgrade: %d %v", count, err)
	}
	if count, err := Apply(ctx, pool); err != nil || count != 0 {
		t.Fatalf("repeat: %d %v", count, err)
	}
	var preserved int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM workspace_members WHERE designation IS NULL AND office_location IS NULL AND employment_joined_on IS NULL AND manager_id IS NULL AND joined_at IN ('2024-01-01','2024-02-01','2024-03-01')`).Scan(&preserved); err != nil || preserved != 3 {
		t.Fatalf("existing records changed: %d %v", preserved, err)
	}
	const setManager = `UPDATE workspace_members SET manager_id=$3 WHERE workspace_id=$1 AND user_id=$2`
	wantError(t, ctx, pool, "23514", setManager, workspace, first, first)
	wantError(t, ctx, pool, "23503", setManager, workspace, first, third)
	mustExec(t, ctx, pool, setManager, workspace, second, first)
	wantError(t, ctx, pool, "23514", setManager, workspace, first, second)
	mustExec(t, ctx, pool, `UPDATE workspace_members SET manager_id=NULL WHERE workspace_id=$1`, workspace)
	results := make(chan error, 2)
	for _, pair := range [][2]string{{first, second}, {second, first}} {
		go func() { _, err := pool.Exec(ctx, setManager, workspace, pair[0], pair[1]); results <- err }()
	}
	var succeeded, rejected int
	for range 2 {
		err := <-results
		var dbErr *pgconn.PgError
		if err == nil {
			succeeded++
		} else if errors.As(err, &dbErr) && dbErr.Code == "23514" {
			rejected++
		} else {
			t.Fatalf("unexpected concurrent manager assignment error: %v", err)
		}
	}
	if succeeded != 1 || rejected != 1 {
		t.Fatalf("concurrent cycle was not rejected: %d committed, %d rejected", succeeded, rejected)
	}
	mustExec(t, ctx, pool, `UPDATE workspace_members SET designation='Analyst',office_location='Synthetic Office',employment_joined_on='2023-09-01' WHERE workspace_id=$1 AND user_id=$2`, workspace, second)
	var allowed int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM rbac_permissions WHERE key='member.manage' AND enabled`).Scan(&allowed); err != nil || allowed != 0 {
		t.Fatalf("reserved capability changed: %d %v", allowed, err)
	}
}
