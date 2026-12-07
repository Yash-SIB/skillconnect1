package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

func withMessageAccess(ctx context.Context, tx pgx.Tx, employee, conversation string) error {
	if err := authz.ConversationLock(ctx, tx, conversation); err != nil {
		return err
	}
	return authz.RequireConversation(ctx, tx, employee, conversation, "read")
}

func lockMessage(ctx context.Context, tx pgx.Tx, conversation, message, lock string) (string, error) {
	var workspace string
	err := tx.QueryRow(ctx, `SELECT workspace_id::text FROM messages
		WHERE conversation_id=$1 AND id=$2 AND deleted_at IS NULL FOR `+lock, conversation, message).Scan(&workspace)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", service.ErrNotFound
	}
	return workspace, err
}

func (r Messaging) GetMessage(ctx context.Context, employee, conversation, id string) (service.Message, error) {
	var message service.Message
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := withMessageAccess(ctx, tx, employee, conversation); err != nil {
			return err
		}
		var err error
		message, err = messageAt(ctx, tx, employee, conversation, id)
		return err
	})
	return message, err
}

func (r Messaging) ChangeMessage(ctx context.Context, employee, conversation, id string, input service.MessageChange, remove bool) (service.Message, error) {
	var result service.Message
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := withMessageAccess(ctx, tx, employee, conversation); err != nil {
			return err
		}
		if _, err := sendAccess(ctx, tx, employee, conversation); err != nil {
			return err
		}
		permission := "message.edit_own"
		if remove {
			permission = "message.delete_own"
		}
		if err := authz.RequireConversation(ctx, tx, employee, conversation, permission); err != nil {
			return err
		}
		var author, originalBody string
		var revision int
		var forwarded bool
		err := tx.QueryRow(ctx, `SELECT sender_id::text,action_version,forwarded_from_id IS NOT NULL,body FROM messages WHERE conversation_id=$1
			AND id=$2 AND deleted_at IS NULL FOR NO KEY UPDATE`, conversation, id).Scan(&author, &revision, &forwarded, &originalBody)
		if errors.Is(err, pgx.ErrNoRows) {
			return service.ErrNotFound
		}
		if err != nil {
			return err
		}
		if author != employee || (forwarded && !remove) {
			return service.ErrNotFound
		}
		if revision != input.Version {
			return service.ErrConflict
		}
		if remove {
			_, err = tx.Exec(ctx, `UPDATE messages SET body='',forwarded_author=CASE WHEN forwarded_from_id IS NULL THEN NULL ELSE '' END,
				original_body_hash=NULL,deleted_at=clock_timestamp(),action_version=action_version+1 WHERE id=$1`, id)
		} else {
			if err := validateMessageMentions(ctx, tx, employee, conversation, input.Body, originalBody); err != nil {
				return err
			}
			_, err = tx.Exec(ctx, `UPDATE messages SET original_body_hash=coalesce(original_body_hash,sha256(convert_to(body,'UTF8'))),
				body=$2,edited_at=clock_timestamp(),action_version=action_version+1 WHERE id=$1`, id, input.Body)
		}
		if err != nil {
			return err
		}
		result, err = messageAt(ctx, tx, employee, conversation, id)
		return err
	})
	return result, err
}

func (r Messaging) React(ctx context.Context, employee, conversation, id, emoji string, add bool) (service.Message, bool, error) {
	var result service.Message
	var changed bool
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := withMessageAccess(ctx, tx, employee, conversation); err != nil {
			return err
		}
		workspace, err := lockMessage(ctx, tx, conversation, id, "NO KEY UPDATE")
		if err != nil {
			return err
		}
		query := `INSERT INTO message_reactions (workspace_id,conversation_id,message_id,user_id,emoji)
			VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`
		if !add {
			query = `DELETE FROM message_reactions WHERE workspace_id=$1 AND conversation_id=$2 AND message_id=$3 AND user_id=$4 AND emoji=$5`
		}
		tag, err := tx.Exec(ctx, query, workspace, conversation, id, employee, emoji)
		if err != nil {
			return err
		}
		changed = tag.RowsAffected() > 0
		if changed {
			if _, err := tx.Exec(ctx, `UPDATE messages SET action_version=action_version+1 WHERE id=$1`, id); err != nil {
				return err
			}
		}
		result, err = messageAt(ctx, tx, employee, conversation, id)
		return err
	})
	return result, changed && err == nil, err
}

func (r Messaging) Forward(ctx context.Context, employee, conversation, id string, input service.ForwardInput) (service.Message, bool, error) {
	var result service.Message
	var created bool
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := withMessageAccess(ctx, tx, employee, conversation); err != nil {
			return err
		}
		var workspace, body, author string
		// Only unrestricted, public workspace channels are exportable. Existing forward
		// snapshots and attachment-bearing messages are excluded.
		err := tx.QueryRow(ctx, `SELECT m.workspace_id::text,m.body,u.display_name
			FROM messages m JOIN conversations c ON c.id=m.conversation_id JOIN users u ON u.id=m.sender_id
			WHERE c.id=$1 AND m.id=$2 AND m.deleted_at IS NULL AND m.forwarded_from_id IS NULL
			AND c.kind='channel' AND c.channel_visibility='public' AND c.department_id IS NULL
			AND NOT c.protected_channel AND NOT c.announcement_only AND c.archived_at IS NULL
			AND NOT EXISTS (SELECT 1 FROM rbac_channel_roles p WHERE p.channel_id=c.id)
			AND NOT EXISTS (SELECT 1 FROM rbac_channel_overrides p WHERE p.channel_id=c.id)
			AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.message_id=m.id)
			FOR SHARE OF m`, conversation, id).Scan(&workspace, &body, &author)
		if errors.Is(err, pgx.ErrNoRows) {
			return service.ErrNotFound
		}
		if err != nil {
			return err
		}
		var sameWorkspace bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM conversations WHERE id=$1 AND workspace_id=$2)`,
			input.Destination, workspace).Scan(&sameWorkspace); err != nil {
			return err
		}
		if !sameWorkspace {
			return service.ErrNotFound
		}
		if _, err := sendAccess(ctx, tx, employee, input.Destination); err != nil {
			return err
		}
		if err := authz.RequireConversation(ctx, tx, employee, input.Destination, "read"); err != nil {
			return err
		}
		body, err = service.ForwardMessageBody(body)
		if err != nil {
			return err
		}
		result, created, err = insertMessage(ctx, tx, employee, workspace, input.Destination,
			service.MessageInput{ClientID: input.ClientID, Body: body}, id, author)
		return err
	})
	return result, created && err == nil, err
}

func (r Messaging) Personal(ctx context.Context, employee, conversation, id, kind string, input service.PersonalInput, remove bool) error {
	return pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := withMessageAccess(ctx, tx, employee, conversation); err != nil {
			return err
		}
		if remove {
			_, err := tx.Exec(ctx, `DELETE FROM personal_message_items WHERE conversation_id=$1 AND user_id=$2 AND message_id=$3 AND kind=$4`,
				conversation, employee, id, kind)
			return err
		}
		workspace, err := lockMessage(ctx, tx, conversation, id, "SHARE")
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO personal_message_items
			(workspace_id,conversation_id,user_id,message_id,kind,title,due_at,completed)
			VALUES($1,$2,$3,$4,$5,$6,$7,$8)
			ON CONFLICT(workspace_id,user_id,kind,message_id) DO UPDATE SET title=excluded.title,
				reminder_read_at=CASE WHEN excluded.due_at IS DISTINCT FROM personal_message_items.due_at THEN NULL ELSE personal_message_items.reminder_read_at END,
				due_at=excluded.due_at,completed=excluded.completed,updated_at=clock_timestamp()`,
			workspace, conversation, employee, id, kind, input.Title, input.DueAt, input.Completed)
		return err
	})
}

func (r Messaging) ListPersonal(ctx context.Context, employee, workspace string) ([]service.PersonalItem, error) {
	var result []service.PersonalItem
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := authz.Lock(ctx, tx, workspace, false); err != nil {
			return err
		}
		if err := requireWorkspaceMember(ctx, tx, employee, workspace); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `WITH items AS MATERIALIZED (
			SELECT p.*,m.body,m.sender_id,m.deleted_at IS NULL AND rbac_conversation_can($1,p.conversation_id,'read') AS available
			FROM personal_message_items p JOIN messages m ON m.id=p.message_id
			WHERE p.user_id=$1 AND p.workspace_id=$2)
			SELECT items.id::text,kind,CASE WHEN available THEN message_id::text ELSE '' END,
				CASE WHEN available THEN conversation_id::text ELSE '' END,
				CASE WHEN available THEN title ELSE '' END,due_at,completed,available,items.created_at,updated_at,
				CASE WHEN available AND kind IN ('saved','todo') THEN body ELSE '' END,
				CASE WHEN available AND kind IN ('saved','todo') THEN u.display_name ELSE '' END
			FROM items JOIN users u ON u.id=items.sender_id ORDER BY CASE WHEN kind='reminder' THEN due_at END NULLS LAST,updated_at DESC,items.id`, employee, workspace)
		if err != nil {
			return err
		}
		result, err = pgx.CollectRows(rows, pgx.RowToStructByPos[service.PersonalItem])
		for i := range result {
			result[i].Preview = service.PersonalMessagePreview(result[i].Preview)
		}
		return err
	})
	return result, err
}

func (r Messaging) RemovePersonal(ctx context.Context, employee, workspace, id string) error {
	return pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := authz.Lock(ctx, tx, workspace, false); err != nil {
			return err
		}
		if err := requireWorkspaceMember(ctx, tx, employee, workspace); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `DELETE FROM personal_message_items WHERE workspace_id=$1 AND user_id=$2 AND id=$3`, workspace, employee, id)
		return err
	})
}

func (r Messaging) Unread(ctx context.Context, employee, conversation, id, version string) error {
	return pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := withMessageAccess(ctx, tx, employee, conversation); err != nil {
			return err
		}
		if version != "" {
			_, err := tx.Exec(ctx, `UPDATE read_receipts SET unread_from_message_id=NULL, marker_version=gen_random_uuid(),
				last_read_message_id=coalesce((SELECT id FROM messages WHERE conversation_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1),last_read_message_id),
				updated_at=clock_timestamp() WHERE conversation_id=$1 AND user_id=$2 AND marker_version=$3 AND unread_from_message_id=$4`,
				conversation, employee, version, id)
			return err
		}
		var workspace string
		err := tx.QueryRow(ctx, `SELECT workspace_id::text FROM messages WHERE conversation_id=$1 AND id=$2`, conversation, id).Scan(&workspace)
		if errors.Is(err, pgx.ErrNoRows) {
			return service.ErrNotFound
		}
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO read_receipts (workspace_id,conversation_id,user_id,last_read_message_id,unread_from_message_id)
			VALUES ($1,$2,$3,$4,$4) ON CONFLICT (workspace_id,conversation_id,user_id) DO UPDATE
			SET unread_from_message_id=excluded.unread_from_message_id,marker_version=gen_random_uuid(),updated_at=clock_timestamp()`,
			workspace, conversation, employee, id)
		return err
	})
}

func (r Messaging) ListUnread(ctx context.Context, employee, workspace string) ([]service.UnreadMarker, error) {
	var result []service.UnreadMarker
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := authz.Lock(ctx, tx, workspace, false); err != nil {
			return err
		}
		if err := requireWorkspaceMember(ctx, tx, employee, workspace); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT conversation_id::text,unread_from_message_id::text,marker_version::text
			FROM read_receipts WHERE user_id=$1 AND workspace_id=$2 AND unread_from_message_id IS NOT NULL
			AND rbac_conversation_can($1,conversation_id,'read')`, employee, workspace)
		if err != nil {
			return err
		}
		result, err = pgx.CollectRows(rows, pgx.RowToStructByPos[service.UnreadMarker])
		return err
	})
	return result, err
}
