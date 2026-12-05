package repository

import (
	"context"

	"github.com/jackc/pgx/v5"

	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

func validateMessageMentions(ctx context.Context, tx pgx.Tx, actor, conversation, body string) error {
	mentions := service.MessageMentions(body)
	if len(mentions) == 0 {
		return nil
	}
	if err := authz.RequireConversation(ctx, tx, actor, conversation, "channel.member.list"); err != nil {
		return err
	}
	for _, mention := range mentions {
		var eligible bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM users u WHERE u.id=$2 AND u.display_name=$3
			AND rbac_conversation_can(u.id,$1,'view'))`, conversation, mention.ID, mention.Label).Scan(&eligible)
		if err != nil {
			return err
		}
		if !eligible {
			return service.InputError("mention a current member of this conversation")
		}
	}
	return nil
}
