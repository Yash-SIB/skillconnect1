package repository

import (
	"context"

	"github.com/jackc/pgx/v5"

	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

func validateMessageMentions(ctx context.Context, tx pgx.Tx, actor, conversation, body, previousBody string) error {
	mentions := service.MessageMentions(body)
	if len(mentions) == 0 {
		return nil
	}
	if err := authz.RequireConversation(ctx, tx, actor, conversation, "channel.member.list"); err != nil {
		return err
	}
	previous := make(map[service.MessageMention]bool)
	for _, mention := range service.MessageMentions(previousBody) {
		previous[mention] = true
	}
	for _, mention := range mentions {
		var eligible bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM users u WHERE u.id=$2 AND (u.display_name=$3 OR $4)
			AND rbac_conversation_can(u.id,$1,'view'))`, conversation, mention.ID, mention.Label, previous[mention]).Scan(&eligible)
		if err != nil {
			return err
		}
		if !eligible {
			return service.InputError("mention a current member of this conversation")
		}
	}
	return nil
}
