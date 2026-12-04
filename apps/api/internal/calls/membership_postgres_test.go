package calls

import (
	"context"
	"errors"
	"testing"

	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
	"skillconnect/api/internal/testdb"
	"skillconnect/api/migrations"
)

func TestPostgresDMCallMembership(t *testing.T) {
	ctx := context.Background()
	pool := testdb.Open(t, ctx)
	if _, err := migrations.Apply(ctx, pool); err != nil {
		t.Fatal(err)
	}
	const workspace = "f0000000-0000-4000-8000-000000000001"
	const peer = "f0000000-0000-4000-8000-000000000003"
	const other = "f0000000-0000-4000-8000-000000000006"
	testdb.Exec(t, ctx, pool, "INSERT INTO users(id,email,display_name) VALUES ($1,'a@example.test','Employee A'),($2,'b@example.test','Employee B'),($3,'c@example.test','Other')", employee, peer, other)
	testdb.Exec(t, ctx, pool, "INSERT INTO workspaces(id,slug,name) VALUES($1,'calls-test','Calls test')", workspace)
	testdb.Exec(t, ctx, pool, "INSERT INTO workspace_members(workspace_id,user_id) VALUES($1,$2),($1,$3),($1,$4)", workspace, employee, peer, other)
	testdb.Exec(t, ctx, pool, `INSERT INTO rbac_assignments(workspace_id,user_id,role_id)
        SELECT workspace_id,$2,id FROM rbac_roles WHERE workspace_id=$1 AND system_key='workspace_owner'`, workspace, employee)
	store := repository.Messaging{Pool: pool}
	dm, _, err := store.CreateConversation(ctx, employee, service.ConversationInput{WorkspaceID: workspace, Kind: "dm", PeerID: peer})
	if err != nil {
		t.Fatal(err)
	}
	channel, _, err := store.CreateConversation(ctx, employee, service.ConversationInput{WorkspaceID: workspace, Kind: "channel", Name: "general", Visibility: "private"})
	if err != nil {
		t.Fatal(err)
	}
	for id, want := range map[string]string{employee: "Employee A", peer: "Employee B"} {
		if got, err := store.CallParticipant(ctx, id, dm.ID); err != nil || got != want {
			t.Fatalf("legitimate participant denied: %v", err)
		}
	}
	if _, err := store.CallParticipant(ctx, other, dm.ID); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("nonmember got %v", err)
	}
	if _, err := store.CallParticipant(ctx, employee, channel.ID); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("channel got %v", err)
	}
	testdb.Exec(t, ctx, pool, "UPDATE users SET disabled_at=now() WHERE id=$1", peer)
	if _, err := store.CallParticipant(ctx, employee, dm.ID); !errors.Is(err, service.ErrForbidden) {
		t.Fatalf("inactive peer got %v", err)
	}
}
