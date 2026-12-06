package repository

import (
	"context"

	"github.com/jackc/pgx/v5"
	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

func (r Messaging) ListEmployees(ctx context.Context, employee, workspace, term string) ([]service.Member, error) {
	var result []service.Member
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := authz.Lock(ctx, tx, workspace, false); err != nil {
			return err
		}
		if err := requireWorkspaceMember(ctx, tx, employee, workspace); err != nil {
			return err
		}
		if err := authz.Require(ctx, tx, employee, "dm.discover_members", authz.Scope{Workspace: workspace}); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT u.id::text,u.display_name,rbac_badges(u.id,w.workspace_id),coalesce(p.availability,'active'),
			ARRAY(SELECT d.name FROM rbac_department_members dm JOIN rbac_departments d ON d.workspace_id=dm.workspace_id AND d.id=dm.department_id
				WHERE dm.workspace_id=w.workspace_id AND dm.user_id=u.id AND dm.removed_at IS NULL
				AND rbac_can($2,w.workspace_id,'department.view',d.id) ORDER BY d.name)
            FROM workspace_members w JOIN users u ON u.id=w.user_id LEFT JOIN employee_profiles p ON p.user_id=u.id
            WHERE w.workspace_id=$1 AND w.user_id<>$2 AND w.removed_at IS NULL AND NOT w.rbac_suspended AND u.disabled_at IS NULL
            AND rbac_can(u.id,w.workspace_id,'dm.read') AND strpos(lower(u.display_name),lower($3))>0
            ORDER BY lower(u.display_name),u.id LIMIT 40`, workspace, employee, term)
		if err != nil {
			return err
		}
		result, err = pgx.CollectRows(rows, pgx.RowToStructByPos[service.Member])
		return err
	})
	return result, err
}
