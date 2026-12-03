package repository

import (
	"context"

	"github.com/jackc/pgx/v5"
	"skillconnect/api/internal/service"
)

func (r Messaging) ListEmployees(ctx context.Context, employee, workspace, term string) ([]service.Member, error) {
	var result []service.Member
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := requireWorkspaceMember(ctx, tx, employee, workspace); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT u.id::text,u.display_name
            FROM workspace_members w JOIN users u ON u.id=w.user_id
            WHERE w.workspace_id=$1 AND w.user_id<>$2 AND w.removed_at IS NULL AND u.disabled_at IS NULL
            AND strpos(lower(u.display_name),lower($3))>0
            ORDER BY lower(u.display_name),u.id LIMIT 40`, workspace, employee, term)
		if err != nil {
			return err
		}
		result, err = pgx.CollectRows(rows, pgx.RowToStructByPos[service.Member])
		return err
	})
	return result, err
}
