
\set ON_ERROR_STOP on
\if :{?mvp_confirm}
\else
  \echo Explicit -v mvp_confirm=on is required.
  \quit
\endif
\if :mvp_confirm
\else
  \quit
\endif

BEGIN;
DO $$
BEGIN
    IF current_database() <> 'skillconnect_mvp' OR
       coalesce(inet_server_addr()::text, '') NOT IN ('127.0.0.1/32', '::1/128', '127.0.0.1', '::1') THEN
        RAISE EXCEPTION 'Use only the dedicated loopback skillconnect_mvp database';
    END IF;
END $$;

INSERT INTO users (id, email, display_name) VALUES
 ('f0000000-0000-4000-8000-000000000002', 'employee-a@example.test', 'Employee A'),
 ('f0000000-0000-4000-8000-000000000003', 'employee-b@example.test', 'Employee B'),
 ('f0000000-0000-4000-8000-000000000006', 'employee-c@example.test', 'Employee C')
ON CONFLICT (id) DO NOTHING;

INSERT INTO workspaces (id, slug, name) VALUES
 ('f0000000-0000-4000-8000-000000000001', 'mvp-fixture', 'Skillinabox MVP')
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
    IF (SELECT count(*) FROM users WHERE
        (id, email) IN (('f0000000-0000-4000-8000-000000000002'::uuid, 'employee-a@example.test'),
                        ('f0000000-0000-4000-8000-000000000003'::uuid, 'employee-b@example.test'),
                        ('f0000000-0000-4000-8000-000000000006'::uuid, 'employee-c@example.test'))
         AND oidc_subject IS NULL) <> 3 OR
       NOT EXISTS (SELECT 1 FROM workspaces WHERE id='f0000000-0000-4000-8000-000000000001' AND slug='mvp-fixture') THEN
        RAISE EXCEPTION 'Fixture collides with existing records';
    END IF;
END $$;

INSERT INTO workspace_members (workspace_id, user_id)
SELECT 'f0000000-0000-4000-8000-000000000001', id FROM users
WHERE id IN ('f0000000-0000-4000-8000-000000000002','f0000000-0000-4000-8000-000000000003','f0000000-0000-4000-8000-000000000006')
ON CONFLICT DO NOTHING;

INSERT INTO conversations (id,workspace_id,kind,channel_name,channel_visibility,dm_user_low,dm_user_high) VALUES
 ('f0000000-0000-4000-8000-000000000004','f0000000-0000-4000-8000-000000000001','channel','general','private',NULL,NULL),
 ('f0000000-0000-4000-8000-000000000005','f0000000-0000-4000-8000-000000000001','dm',NULL,NULL,
  'f0000000-0000-4000-8000-000000000002','f0000000-0000-4000-8000-000000000003')
ON CONFLICT (id) DO NOTHING;

INSERT INTO conversation_members (workspace_id,conversation_id,user_id,conversation_kind,dm_peer_id)
SELECT c.workspace_id,c.id,m.user_id,c.kind,
 CASE WHEN c.kind='dm' THEN CASE WHEN c.dm_user_low=m.user_id THEN c.dm_user_high ELSE c.dm_user_low END END
FROM conversations c JOIN workspace_members m ON m.workspace_id=c.workspace_id
WHERE c.workspace_id='f0000000-0000-4000-8000-000000000001'
  AND ((c.id='f0000000-0000-4000-8000-000000000004' AND c.kind='channel' AND c.channel_name='general')
    OR (c.id='f0000000-0000-4000-8000-000000000005' AND c.kind='dm'
      AND c.dm_user_low='f0000000-0000-4000-8000-000000000002' AND c.dm_user_high='f0000000-0000-4000-8000-000000000003'))
  AND m.user_id IN ('f0000000-0000-4000-8000-000000000002','f0000000-0000-4000-8000-000000000003')
ON CONFLICT DO NOTHING;
COMMIT;

