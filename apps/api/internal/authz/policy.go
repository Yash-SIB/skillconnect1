package authz

import (
	"context"
	"errors"
	"regexp"

	"github.com/jackc/pgx/v5"
	"skillconnect/api/internal/service"
)

type Scope struct {
	Workspace  string
	Department string
	Channel    string
}

type Queryer interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

var uuid = regexp.MustCompile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

func ValidID(id string) bool { return uuid.MatchString(id) }

// Lock serializes policy updates with operations reading a policy and then writing.
func Lock(ctx context.Context, tx pgx.Tx, workspace string, exclusive bool) error {
	if exclusive {
		_, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text, 223405))", workspace)
		return err
	}
	_, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(hashtextextended($1::uuid::text, 223405))", workspace)
	return err
}

func ConversationLock(ctx context.Context, tx pgx.Tx, id string) error {
	var workspace string
	err := tx.QueryRow(ctx, "SELECT workspace_id::text FROM conversations WHERE id=$1", id).Scan(&workspace)
	if errors.Is(err, pgx.ErrNoRows) {
		return service.ErrNotFound
	}
	if err != nil {
		return err
	}
	return Lock(ctx, tx, workspace, false)
}

func Can(ctx context.Context, query Queryer, actor, permission string, scope Scope) (bool, error) {
	var ok bool
	err := query.QueryRow(ctx, "SELECT rbac_can($1,$2,$3,NULLIF($4,'')::uuid,NULLIF($5,'')::uuid)",
		actor, scope.Workspace, permission, scope.Department, scope.Channel).Scan(&ok)
	return ok, err
}

func Require(ctx context.Context, query Queryer, actor, permission string, scope Scope) error {
	ok, err := Can(ctx, query, actor, permission, scope)
	if err != nil {
		return err
	}
	if !ok {
		return service.ErrForbidden
	}
	return nil
}

func Conversation(ctx context.Context, query Queryer, actor, id, permission string) (bool, error) {
	var ok bool
	err := query.QueryRow(ctx, "SELECT rbac_conversation_can($1,$2,$3)", actor, id, permission).Scan(&ok)
	return ok, err
}

func RequireConversation(ctx context.Context, query Queryer, actor, id, permission string) error {
	ok, err := Conversation(ctx, query, actor, id, permission)
	if err != nil {
		return err
	}
	if !ok {
		return service.ErrNotFound
	}
	return nil
}
