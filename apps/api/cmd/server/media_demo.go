package main

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"skillconnect/api/internal/mvp"
)

func verifyLocalMediaDemoFixture(ctx context.Context, pool *pgxpool.Pool) error {
	if pool == nil {
		return errors.New("local media demo requires a separate synthetic PostgreSQL fixture")
	}
	db := pool.Config().ConnConfig
	if db.Host != "127.0.0.1" || db.Port == 5432 || db.Database != "skillconnect_mvp" || len(db.Fallbacks) != 0 {
		return errors.New("local media demo requires a disposable loopback skillconnect_mvp database on a non-default port without fallbacks")
	}

	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var synthetic bool
	err := pool.QueryRow(ctx, `SELECT
		(SELECT count(*)=1 FROM public.workspaces WHERE id=$1 AND slug='mvp-fixture')
		AND NOT EXISTS (SELECT 1 FROM public.workspaces WHERE id<>$1)
		AND NOT EXISTS (
			SELECT 1 FROM public.users
			WHERE oidc_subject IS NOT NULL OR (id,email) NOT IN (
				('f0000000-0000-4000-8000-000000000002'::uuid,'employee-a@example.test'),
				('f0000000-0000-4000-8000-000000000003'::uuid,'employee-b@example.test'),
				('f0000000-0000-4000-8000-000000000006'::uuid,'employee-c@example.test')
			)
		)`, mvp.Workspace).Scan(&synthetic)
	if err != nil || !synthetic {
		return errors.New("local media demo requires a database containing only the provisioned synthetic workspace and accounts")
	}
	return nil
}
