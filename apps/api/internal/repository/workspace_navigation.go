package repository

import (
	"context"

	"github.com/jackc/pgx/v5"
	"skillconnect/api/internal/service"
)

func (r Messaging) Starred(ctx context.Context, employee, workspace string) ([]string, error) {
	var ids []string
	err := r.profileTransaction(ctx, employee, workspace, false, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT s.conversation_id::text FROM conversation_stars s JOIN conversations c
			ON c.id=s.conversation_id AND c.workspace_id=s.workspace_id
			WHERE s.workspace_id=$1 AND s.user_id=$2 AND rbac_conversation_can($2,c.id,'view')
			ORDER BY s.created_at DESC,s.conversation_id`, workspace, employee)
		if err != nil {
			return err
		}
		ids, err = pgx.CollectRows(rows, pgx.RowTo[string])
		return err
	})
	return ids, err
}

func (r Messaging) SetStar(ctx context.Context, employee, workspace, conversation string, starred bool) error {
	return r.profileTransaction(ctx, employee, workspace, false, func(tx pgx.Tx) error {
		if !starred {
			_, err := tx.Exec(ctx, `DELETE FROM conversation_stars WHERE workspace_id=$1 AND user_id=$2 AND conversation_id=$3`,
				workspace, employee, conversation)
			return err
		}
		tag, err := tx.Exec(ctx, `INSERT INTO conversation_stars(workspace_id,user_id,conversation_id)
			SELECT $1,$2,c.id FROM conversations c WHERE c.workspace_id=$1 AND c.id=$3 AND rbac_conversation_can($2,c.id,'view')
			ON CONFLICT (workspace_id,user_id,conversation_id) DO UPDATE SET created_at=conversation_stars.created_at`,
			workspace, employee, conversation)
		if err == nil && tag.RowsAffected() == 0 {
			return service.ErrNotFound
		}
		return err
	})
}

func (r Messaging) ClearSaved(ctx context.Context, employee, workspace string) error {
	return r.profileTransaction(ctx, employee, workspace, false, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `DELETE FROM personal_message_items WHERE workspace_id=$1 AND user_id=$2 AND kind='saved'`, workspace, employee)
		return err
	})
}

func (r Messaging) MoveSavedToTodo(ctx context.Context, employee, workspace, item string) error {
	return r.profileTransaction(ctx, employee, workspace, false, func(tx pgx.Tx) error {
		// The deleted row supplies the only valid input to the insert. A pre-existing
		// to-do keeps its title, due date and completion state.
		tag, err := tx.Exec(ctx, `WITH moved AS (
			DELETE FROM personal_message_items p USING messages m
			WHERE p.workspace_id=$1 AND p.user_id=$2 AND p.id=$3 AND p.kind='saved'
			AND m.id=p.message_id AND m.deleted_at IS NULL AND rbac_conversation_can($2,p.conversation_id,'read')
			RETURNING p.workspace_id,p.conversation_id,p.user_id,p.message_id
		), added AS (
			INSERT INTO personal_message_items(workspace_id,conversation_id,user_id,message_id,kind,title)
			SELECT workspace_id,conversation_id,user_id,message_id,'todo','Follow up on message' FROM moved
			ON CONFLICT (workspace_id,user_id,kind,message_id) DO NOTHING
		) SELECT * FROM moved`, workspace, employee, item)
		if err == nil && tag.RowsAffected() == 0 {
			return service.ErrNotFound
		}
		return err
	})
}
