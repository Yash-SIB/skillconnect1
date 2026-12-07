package repository

import (
	"context"

	"github.com/jackc/pgx/v5"

	"skillconnect/api/internal/service"
)

// Create at most one notification per recipient and message. An explicit mention
// takes precedence over a reply, and muting a parent suppresses reply notices only.
func addMessageNotifications(ctx context.Context, tx pgx.Tx, message service.Message) ([]string, error) {
	mentions := make([]string, 0)
	for _, mention := range service.MessageMentions(message.Body) {
		mentions = append(mentions, mention.ID)
	}
	if len(mentions) == 0 && message.ParentID == "" {
		return nil, nil
	}

	rows, err := tx.Query(ctx, `WITH candidates AS (
		SELECT unnest($5::uuid[]) AS user_id, 'mention' AS kind
		UNION ALL
		SELECT parent.sender_id, 'reply'
		FROM messages parent
		WHERE parent.id=NULLIF($6,'')::uuid AND parent.workspace_id=$1 AND parent.conversation_id=$2
		  AND parent.deleted_at IS NULL AND NOT EXISTS (
		    SELECT 1 FROM personal_message_items p
		    WHERE p.workspace_id=$1 AND p.user_id=parent.sender_id AND p.kind='muted' AND p.message_id=parent.id
		  )
	)
	INSERT INTO message_notifications (workspace_id,conversation_id,user_id,message_id,kind,created_at)
	SELECT DISTINCT ON (user_id) $1,$2,user_id,$3,kind,$7 FROM candidates
	WHERE user_id<>$4 AND rbac_conversation_can(user_id,$2,'read')
	ORDER BY user_id,kind
	ON CONFLICT (message_id,user_id) DO NOTHING
	RETURNING user_id::text`, message.WorkspaceID, message.ConversationID, message.ID, message.SenderID, mentions, message.ParentID, message.CreatedAt)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// All reads and mutations use the same visibility predicate. The inbox returns
// references only, so opening a result still uses the authorized message API.
const visibleNotifications = `WITH visible AS (
	SELECT n.id,n.kind,n.conversation_id,n.message_id,n.created_at,n.read_at
	FROM message_notifications n JOIN messages m ON m.id=n.message_id
	WHERE n.workspace_id=$1 AND n.user_id=$2 AND m.deleted_at IS NULL
	  AND rbac_conversation_can($2,n.conversation_id,'read')
	UNION ALL
	SELECT p.id,p.kind,p.conversation_id,p.message_id,p.due_at,p.reminder_read_at
	FROM personal_message_items p JOIN messages m ON m.id=p.message_id
	WHERE p.workspace_id=$1 AND p.user_id=$2 AND p.kind='reminder' AND p.due_at<=now()
	  AND m.deleted_at IS NULL AND rbac_conversation_can($2,p.conversation_id,'read')
) `

func (r Messaging) NotificationInbox(ctx context.Context, employee, workspace string) (service.NotificationInbox, error) {
	inbox := service.NotificationInbox{Items: []service.Notification{}}
	err := r.profileTransaction(ctx, employee, workspace, false, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, visibleNotifications+`SELECT
			coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY page.created_at DESC,page.id DESC) FROM (
				SELECT * FROM visible ORDER BY created_at DESC,id DESC LIMIT 100
			) page),'[]'::jsonb),
			(SELECT count(*) FROM visible WHERE read_at IS NULL)`, workspace, employee).Scan(&inbox.Items, &inbox.Unread)
	})
	return inbox, err
}

// An empty ID marks all currently visible, due notifications. Both sources
// are updated within one statement, so a future reminder stays unread.
func (r Messaging) ReadNotifications(ctx context.Context, employee, workspace, kind, id string) (bool, error) {
	var changed bool
	err := r.profileTransaction(ctx, employee, workspace, false, func(tx pgx.Tx) error {
		var found int
		err := tx.QueryRow(ctx, visibleNotifications+`, selected AS (
			SELECT id,kind,created_at FROM visible WHERE $3='' OR (kind=$3 AND id=NULLIF($4,'')::uuid)
		), messages_read AS (
			UPDATE message_notifications n SET read_at=now() FROM selected s
			WHERE s.kind IN ('mention','reply') AND s.id=n.id AND n.read_at IS NULL
			RETURNING 1
		), reminders_read AS (
			UPDATE personal_message_items p SET reminder_read_at=now() FROM selected s
			WHERE s.kind='reminder' AND p.id=s.id AND p.due_at=s.created_at AND p.due_at<=now() AND p.reminder_read_at IS NULL
			RETURNING 1
		) SELECT (SELECT count(*) FROM selected),
			(EXISTS (SELECT 1 FROM messages_read) OR EXISTS (SELECT 1 FROM reminders_read))`, workspace, employee, kind, id).Scan(&found, &changed)
		if err == nil && id != "" && found == 0 {
			return service.ErrNotFound
		}
		return err
	})
	return changed && err == nil, err
}
