
ALTER TABLE workspace_members ADD COLUMN rbac_suspended boolean NOT NULL DEFAULT false,
    ADD COLUMN rbac_auth_epoch bigint NOT NULL DEFAULT 0;

CREATE TABLE rbac_permissions (
    key text PRIMARY KEY,
    category text NOT NULL,
    enabled boolean NOT NULL
);
INSERT INTO rbac_permissions VALUES
  ('workspace.view','workspace',true),
  ('workspace.manage','workspace',false),
  ('workspace.transfer_ownership','workspace',false),
  ('member.list','member',true),
  ('member.view','member',true),
  ('member.manage','member',false),
  ('member.activate','member',true),
  ('member.deactivate','member',true),
  ('role.list','role',true),
  ('role.create','role',true),
  ('role.update','role',true),
  ('role.delete','role',true),
  ('role.assign','role',true),
  ('role.revoke','role',true),
  ('role.manage_permissions','role',true),
  ('department.view','department',true),
  ('department.create','department',true),
  ('department.update','department',true),
  ('department.manage','department',true),
  ('department.member.add','department',true),
  ('department.member.remove','department',true),
  ('channel.discover','channel',true),
  ('channel.view','channel',true),
  ('channel.join','channel',true),
  ('channel.create','channel',true),
  ('channel.manage','channel',true),
  ('channel.update','channel',true),
  ('channel.archive','channel',true),
  ('channel.restore','channel',false),
  ('channel.delete','channel',false),
  ('channel.manage_permissions','channel',true),
  ('channel.member.list','channel',true),
  ('channel.member.add','channel',true),
  ('channel.member.remove','channel',true),
  ('channel.announcement.publish','channel',true),
  ('message.read','message',true),
  ('message.send','message',true),
  ('message.edit_own','message',false),
  ('message.delete_own','message',false),
  ('message.moderate','message',false),
  ('message.pin','message',false),
  ('dm.create','dm',true),
  ('dm.discover_members','dm',true),
  ('dm.read','dm',true),
  ('dm.send','dm',true),
  ('call.start','call',true),
  ('call.accept','call',true),
  ('call.join','call',true),
  ('call.end','call',true),
  ('call.screen_share','call',true),
  ('meeting.start','meeting',true),
  ('meeting.join','meeting',true),
  ('meeting.manage','meeting',true),
  ('meeting.end','meeting',true),
  ('meeting.remove_participant','meeting',false),
  ('attachment.upload','attachment',false),
  ('attachment.download','attachment',false),
  ('attachment.delete','attachment',false),
  ('audit.read','audit',true),
  ('audit.export','audit',false);

CREATE TABLE rbac_system_roles (
    key text PRIMARY KEY,
    name text NOT NULL,
    rank integer NOT NULL UNIQUE CHECK (rank BETWEEN 1 AND 100),
    color text NOT NULL
);
INSERT INTO rbac_system_roles VALUES
  ('workspace_owner','Workspace Owner',100,'#EAB308'),
  ('it_administrator','IT Administrator',90,'#EF4444'),
  ('department_head','Department Head',70,'#8B5CF6'),
  ('team_lead','Team Lead',60,'#3B82F6'),
  ('employee','Employee',40,'#22C55E'),
  ('intern','Intern',20,'#F97316'),
  ('guest','Guest',10,'#94A3B8');

CREATE TABLE rbac_system_grants (
    system_key text NOT NULL REFERENCES rbac_system_roles(key),
    permission text NOT NULL REFERENCES rbac_permissions(key),
    PRIMARY KEY (system_key,permission)
);
INSERT INTO rbac_system_grants VALUES
  ('workspace_owner','workspace.view'),
  ('workspace_owner','department.view'),
  ('workspace_owner','channel.discover'),
  ('workspace_owner','channel.view'),
  ('workspace_owner','channel.join'),
  ('workspace_owner','channel.member.list'),
  ('workspace_owner','message.read'),
  ('workspace_owner','message.send'),
  ('workspace_owner','dm.create'),
  ('workspace_owner','dm.discover_members'),
  ('workspace_owner','dm.read'),
  ('workspace_owner','dm.send'),
  ('workspace_owner','call.start'),
  ('workspace_owner','call.accept'),
  ('workspace_owner','call.join'),
  ('workspace_owner','call.end'),
  ('workspace_owner','call.screen_share'),
  ('workspace_owner','meeting.start'),
  ('workspace_owner','meeting.join'),
  ('workspace_owner','meeting.end'),
  ('workspace_owner','channel.create'),
  ('workspace_owner','channel.manage'),
  ('workspace_owner','channel.update'),
  ('workspace_owner','channel.archive'),
  ('workspace_owner','channel.manage_permissions'),
  ('workspace_owner','channel.member.add'),
  ('workspace_owner','channel.member.remove'),
  ('workspace_owner','channel.announcement.publish'),
  ('workspace_owner','meeting.manage'),
  ('workspace_owner','audit.read'),
  ('workspace_owner','member.list'),
  ('workspace_owner','member.view'),
  ('workspace_owner','member.activate'),
  ('workspace_owner','member.deactivate'),
  ('workspace_owner','role.list'),
  ('workspace_owner','role.create'),
  ('workspace_owner','role.update'),
  ('workspace_owner','role.delete'),
  ('workspace_owner','role.assign'),
  ('workspace_owner','role.revoke'),
  ('workspace_owner','role.manage_permissions'),
  ('workspace_owner','department.create'),
  ('workspace_owner','department.update'),
  ('workspace_owner','department.manage'),
  ('workspace_owner','department.member.add'),
  ('workspace_owner','department.member.remove'),
  ('it_administrator','workspace.view'),
  ('it_administrator','department.view'),
  ('it_administrator','channel.discover'),
  ('it_administrator','channel.view'),
  ('it_administrator','channel.join'),
  ('it_administrator','channel.member.list'),
  ('it_administrator','message.read'),
  ('it_administrator','message.send'),
  ('it_administrator','dm.create'),
  ('it_administrator','dm.discover_members'),
  ('it_administrator','dm.read'),
  ('it_administrator','dm.send'),
  ('it_administrator','call.start'),
  ('it_administrator','call.accept'),
  ('it_administrator','call.join'),
  ('it_administrator','call.end'),
  ('it_administrator','call.screen_share'),
  ('it_administrator','meeting.start'),
  ('it_administrator','meeting.join'),
  ('it_administrator','meeting.end'),
  ('it_administrator','channel.create'),
  ('it_administrator','channel.manage'),
  ('it_administrator','channel.update'),
  ('it_administrator','channel.archive'),
  ('it_administrator','channel.manage_permissions'),
  ('it_administrator','channel.member.add'),
  ('it_administrator','channel.member.remove'),
  ('it_administrator','channel.announcement.publish'),
  ('it_administrator','meeting.manage'),
  ('it_administrator','audit.read'),
  ('it_administrator','member.list'),
  ('it_administrator','member.view'),
  ('it_administrator','member.activate'),
  ('it_administrator','member.deactivate'),
  ('it_administrator','role.list'),
  ('it_administrator','role.create'),
  ('it_administrator','role.update'),
  ('it_administrator','role.delete'),
  ('it_administrator','role.assign'),
  ('it_administrator','role.revoke'),
  ('it_administrator','role.manage_permissions'),
  ('it_administrator','department.create'),
  ('it_administrator','department.update'),
  ('it_administrator','department.manage'),
  ('it_administrator','department.member.add'),
  ('it_administrator','department.member.remove'),
  ('department_head','workspace.view'),
  ('department_head','department.view'),
  ('department_head','channel.discover'),
  ('department_head','channel.view'),
  ('department_head','channel.join'),
  ('department_head','channel.member.list'),
  ('department_head','message.read'),
  ('department_head','message.send'),
  ('department_head','dm.create'),
  ('department_head','dm.discover_members'),
  ('department_head','dm.read'),
  ('department_head','dm.send'),
  ('department_head','call.start'),
  ('department_head','call.accept'),
  ('department_head','call.join'),
  ('department_head','call.end'),
  ('department_head','call.screen_share'),
  ('department_head','meeting.start'),
  ('department_head','meeting.join'),
  ('department_head','meeting.end'),
  ('department_head','channel.create'),
  ('department_head','channel.manage'),
  ('department_head','channel.update'),
  ('department_head','channel.archive'),
  ('department_head','channel.member.add'),
  ('department_head','channel.member.remove'),
  ('department_head','channel.announcement.publish'),
  ('department_head','meeting.manage'),
  ('department_head','audit.read'),
  ('team_lead','workspace.view'),
  ('team_lead','department.view'),
  ('team_lead','channel.discover'),
  ('team_lead','channel.view'),
  ('team_lead','channel.join'),
  ('team_lead','channel.member.list'),
  ('team_lead','message.read'),
  ('team_lead','message.send'),
  ('team_lead','dm.create'),
  ('team_lead','dm.discover_members'),
  ('team_lead','dm.read'),
  ('team_lead','dm.send'),
  ('team_lead','call.start'),
  ('team_lead','call.accept'),
  ('team_lead','call.join'),
  ('team_lead','call.end'),
  ('team_lead','call.screen_share'),
  ('team_lead','meeting.start'),
  ('team_lead','meeting.join'),
  ('team_lead','meeting.end'),
  ('team_lead','channel.create'),
  ('team_lead','channel.manage'),
  ('team_lead','channel.update'),
  ('team_lead','channel.archive'),
  ('team_lead','channel.member.add'),
  ('team_lead','channel.member.remove'),
  ('team_lead','channel.announcement.publish'),
  ('team_lead','meeting.manage'),
  ('employee','workspace.view'),
  ('employee','department.view'),
  ('employee','channel.discover'),
  ('employee','channel.view'),
  ('employee','channel.join'),
  ('employee','channel.member.list'),
  ('employee','message.read'),
  ('employee','message.send'),
  ('employee','dm.create'),
  ('employee','dm.discover_members'),
  ('employee','dm.read'),
  ('employee','dm.send'),
  ('employee','call.start'),
  ('employee','call.accept'),
  ('employee','call.join'),
  ('employee','call.end'),
  ('employee','call.screen_share'),
  ('employee','meeting.start'),
  ('employee','meeting.join'),
  ('employee','meeting.end'),
  ('intern','workspace.view'),
  ('intern','department.view'),
  ('intern','channel.discover'),
  ('intern','channel.view'),
  ('intern','channel.join'),
  ('intern','channel.member.list'),
  ('intern','message.read'),
  ('intern','message.send'),
  ('intern','dm.create'),
  ('intern','dm.discover_members'),
  ('intern','dm.read'),
  ('intern','dm.send'),
  ('intern','call.start'),
  ('intern','call.accept'),
  ('intern','call.join'),
  ('intern','call.end'),
  ('intern','call.screen_share'),
  ('intern','meeting.join'),
  ('intern','meeting.end');

CREATE TABLE rbac_roles (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES workspaces(id),
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
    description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
    rank integer NOT NULL CHECK (rank BETWEEN 1 AND 100),
    color text NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
    system_key text REFERENCES rbac_system_roles(key),
    disabled_at timestamptz,
    PRIMARY KEY(workspace_id,id),
    UNIQUE(workspace_id,system_key),
    CHECK (system_key IS NOT NULL OR rank < 100),
    CHECK (system_key IS NULL OR disabled_at IS NULL)
);
CREATE UNIQUE INDEX rbac_role_names ON rbac_roles(workspace_id,lower(name)) WHERE disabled_at IS NULL;

CREATE TABLE rbac_role_grants (
    workspace_id uuid NOT NULL,
    role_id uuid NOT NULL,
    permission text NOT NULL REFERENCES rbac_permissions(key),
    PRIMARY KEY(workspace_id,role_id,permission),
    FOREIGN KEY(workspace_id,role_id) REFERENCES rbac_roles(workspace_id,id)
);

CREATE TABLE rbac_departments (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES workspaces(id),
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
    description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
    PRIMARY KEY(workspace_id,id)
);
CREATE UNIQUE INDEX rbac_department_names ON rbac_departments(workspace_id,lower(name));
CREATE TABLE rbac_department_members (
    workspace_id uuid NOT NULL,
    department_id uuid NOT NULL,
    user_id uuid NOT NULL,
    removed_at timestamptz,
    PRIMARY KEY(workspace_id,department_id,user_id),
    FOREIGN KEY(workspace_id,department_id) REFERENCES rbac_departments(workspace_id,id),
    FOREIGN KEY(workspace_id,user_id) REFERENCES workspace_members(workspace_id,user_id)
);

ALTER TABLE conversations
    ADD COLUMN department_id uuid,
    ADD COLUMN announcement_only boolean NOT NULL DEFAULT false,
    ADD COLUMN protected_channel boolean NOT NULL DEFAULT false,
    ADD COLUMN archived_at timestamptz,
    ADD CONSTRAINT rbac_channel_department FOREIGN KEY(workspace_id,department_id)
        REFERENCES rbac_departments(workspace_id,id),
    ADD CONSTRAINT rbac_channel_policy_kind CHECK(kind='channel' OR
        (department_id IS NULL AND NOT announcement_only AND NOT protected_channel AND archived_at IS NULL));

CREATE TABLE rbac_assignments (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role_id uuid NOT NULL,
    department_id uuid,
    channel_id uuid,
    channel_kind text GENERATED ALWAYS AS ('channel'::text) STORED,
    assigned_by uuid,
    assigned_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz,
    PRIMARY KEY(workspace_id,id),
    FOREIGN KEY(workspace_id,user_id) REFERENCES workspace_members(workspace_id,user_id),
    FOREIGN KEY(workspace_id,assigned_by) REFERENCES workspace_members(workspace_id,user_id),
    FOREIGN KEY(workspace_id,role_id) REFERENCES rbac_roles(workspace_id,id),
    FOREIGN KEY(workspace_id,department_id,user_id) REFERENCES rbac_department_members(workspace_id,department_id,user_id),
    FOREIGN KEY(workspace_id,channel_id,channel_kind) REFERENCES conversations(workspace_id,id,kind),
    CHECK (num_nonnulls(department_id,channel_id)<=1)
);
CREATE UNIQUE INDEX rbac_assignment_active ON rbac_assignments(workspace_id,user_id,role_id,department_id,channel_id)
    NULLS NOT DISTINCT WHERE revoked_at IS NULL;

CREATE TABLE rbac_channel_roles (
    workspace_id uuid NOT NULL,
    channel_id uuid NOT NULL,
    channel_kind text GENERATED ALWAYS AS ('channel'::text) STORED,
    role_id uuid NOT NULL,
    PRIMARY KEY(workspace_id,channel_id,role_id),
    FOREIGN KEY(workspace_id,channel_id,channel_kind) REFERENCES conversations(workspace_id,id,kind),
    FOREIGN KEY(workspace_id,role_id) REFERENCES rbac_roles(workspace_id,id)
);
CREATE TABLE rbac_channel_overrides (
    workspace_id uuid NOT NULL,
    channel_id uuid NOT NULL,
    channel_kind text GENERATED ALWAYS AS ('channel'::text) STORED,
    role_id uuid NOT NULL,
    permission text NOT NULL REFERENCES rbac_permissions(key),
    allowed boolean NOT NULL,
    PRIMARY KEY(workspace_id,channel_id,role_id,permission),
    FOREIGN KEY(workspace_id,channel_id,channel_kind) REFERENCES conversations(workspace_id,id,kind),
    FOREIGN KEY(workspace_id,role_id) REFERENCES rbac_roles(workspace_id,id),
    CHECK (permission IN ('channel.view','channel.member.list','message.read','message.send',
           'channel.announcement.publish','meeting.start','meeting.join','call.screen_share'))
);

CREATE TABLE rbac_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id uuid NOT NULL REFERENCES workspaces(id),
    actor_id uuid NOT NULL,
    action text NOT NULL,
    target_id uuid NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    request_id uuid NOT NULL DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY(workspace_id,actor_id) REFERENCES workspace_members(workspace_id,user_id)
);
CREATE INDEX rbac_audit_page ON rbac_audit(workspace_id,id DESC);

CREATE FUNCTION rbac_seed_roles() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    INSERT INTO rbac_roles(workspace_id,name,rank,color,system_key)
      SELECT NEW.id,name,rank,color,key FROM rbac_system_roles;
    RETURN NEW;
END $$;
CREATE TRIGGER rbac_workspace_roles AFTER INSERT ON workspaces
    FOR EACH ROW EXECUTE FUNCTION rbac_seed_roles();
INSERT INTO rbac_roles(workspace_id,name,rank,color,system_key)
    SELECT w.id,r.name,r.rank,r.color,r.key FROM workspaces w CROSS JOIN rbac_system_roles r;

CREATE FUNCTION rbac_seed_member() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    INSERT INTO rbac_assignments(workspace_id,user_id,role_id)
      SELECT NEW.workspace_id,NEW.user_id,id FROM rbac_roles
      WHERE workspace_id=NEW.workspace_id AND system_key='employee';
    RETURN NEW;
END $$;
CREATE TRIGGER rbac_member_baseline AFTER INSERT ON workspace_members
    FOR EACH ROW EXECUTE FUNCTION rbac_seed_member();
INSERT INTO rbac_assignments(workspace_id,user_id,role_id)
    SELECT m.workspace_id,m.user_id,r.id FROM workspace_members m JOIN rbac_roles r
      ON r.workspace_id=m.workspace_id AND r.system_key='employee';

-- Translate existing channel management to channel-scoped grants. No elevated workspace role is inferred.
INSERT INTO rbac_assignments(workspace_id,user_id,role_id,channel_id)
SELECT c.workspace_id,m.user_id,r.id,c.id
FROM conversations c JOIN conversation_members m ON m.workspace_id=c.workspace_id AND m.conversation_id=c.id
JOIN workspace_members w ON w.workspace_id=m.workspace_id AND w.user_id=m.user_id
JOIN rbac_roles r ON r.workspace_id=c.workspace_id AND r.system_key='team_lead'
WHERE c.kind='channel' AND m.left_at IS NULL AND w.removed_at IS NULL
  AND (w.role IN ('owner','admin') OR c.channel_creator=m.user_id);

CREATE FUNCTION rbac_applicable(actor uuid, workspace uuid, department uuid, channel uuid)
RETURNS TABLE(role_id uuid, system_key text, rank integer)
LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
    SELECT r.id,r.system_key,r.rank
    FROM rbac_assignments a JOIN rbac_roles r ON r.workspace_id=a.workspace_id AND r.id=a.role_id
    JOIN workspace_members w ON w.workspace_id=a.workspace_id AND w.user_id=a.user_id
    JOIN users u ON u.id=a.user_id
    WHERE a.workspace_id=workspace AND a.user_id=actor AND a.revoked_at IS NULL
      AND r.disabled_at IS NULL AND w.removed_at IS NULL AND NOT w.rbac_suspended AND u.disabled_at IS NULL
      AND (a.department_id IS NULL OR (a.department_id=department AND EXISTS(
          SELECT 1 FROM rbac_department_members dm WHERE dm.workspace_id=a.workspace_id AND dm.department_id=a.department_id
          AND dm.user_id=a.user_id AND dm.removed_at IS NULL)))
      AND (a.channel_id IS NULL OR a.channel_id=channel)
      AND (r.system_key IS DISTINCT FROM 'department_head' OR a.department_id IS NOT NULL)
      AND (r.system_key IS DISTINCT FROM 'team_lead' OR a.department_id IS NOT NULL OR a.channel_id IS NOT NULL)
      AND (r.system_key NOT IN ('workspace_owner','it_administrator') OR (a.department_id IS NULL AND a.channel_id IS NULL)
           OR r.system_key IS NULL)
$$;

CREATE FUNCTION rbac_eligible(actor uuid, workspace uuid, department uuid, channel uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
    SELECT NOT EXISTS (SELECT 1 FROM rbac_channel_roles p WHERE p.workspace_id=workspace AND p.channel_id=channel)
       OR EXISTS (SELECT 1 FROM rbac_channel_roles p
          JOIN rbac_applicable(actor,workspace,department,channel) a USING(role_id)
          WHERE p.workspace_id=workspace AND p.channel_id=channel)
$$;

CREATE FUNCTION rbac_can(actor uuid, workspace uuid, requested text, department uuid DEFAULT NULL, channel uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
    WITH applicable AS MATERIALIZED (SELECT * FROM rbac_applicable(actor,workspace,department,channel)),
    overrides AS MATERIALIZED (
        SELECT o.allowed FROM rbac_channel_overrides o JOIN applicable a USING(role_id)
        WHERE o.workspace_id=workspace AND o.channel_id=channel AND o.permission=requested
    )
    SELECT EXISTS(SELECT 1 FROM rbac_permissions p WHERE p.key=requested AND p.enabled)
       AND NOT EXISTS(SELECT 1 FROM overrides WHERE NOT allowed)
       AND (EXISTS(SELECT 1 FROM overrides WHERE allowed)
            OR EXISTS(SELECT 1 FROM applicable a JOIN rbac_system_grants g ON g.system_key=a.system_key
                      WHERE g.permission=requested)
            OR EXISTS(SELECT 1 FROM applicable a JOIN rbac_role_grants g USING(role_id)
                      WHERE g.workspace_id=workspace AND g.permission=requested AND a.system_key IS NULL))
$$;


-- Membership remains mandatory for content, including administrators.
CREATE FUNCTION rbac_conversation_can(actor uuid, conversation uuid, requested text)
RETURNS boolean LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
    SELECT EXISTS (
        SELECT 1 FROM conversations c
        JOIN conversation_members m ON m.workspace_id=c.workspace_id AND m.conversation_id=c.id
        JOIN workspace_members w ON w.workspace_id=m.workspace_id AND w.user_id=m.user_id
        JOIN users u ON u.id=m.user_id
        WHERE c.id=conversation AND m.user_id=actor AND m.left_at IS NULL
          AND w.removed_at IS NULL AND NOT w.rbac_suspended AND u.disabled_at IS NULL
          AND CASE WHEN c.kind='dm' THEN
              rbac_can(actor,c.workspace_id,'dm.read') AND rbac_can(actor,c.workspace_id,
                  CASE requested WHEN 'channel.member.list' THEN 'dm.read' WHEN 'view' THEN 'dm.read' WHEN 'read' THEN 'dm.read' WHEN 'send' THEN 'dm.send' ELSE requested END)
          ELSE rbac_eligible(actor,c.workspace_id,c.department_id,c.id)
              AND rbac_can(actor,c.workspace_id,'channel.view',c.department_id,c.id)
              AND (requested='view' OR
                  rbac_can(actor,c.workspace_id,
                      CASE requested WHEN 'read' THEN 'message.read' WHEN 'send' THEN 'message.send' ELSE requested END,
                      c.department_id,c.id))
              AND (requested NOT IN ('send','meeting.start','meeting.join','call.screen_share') OR c.archived_at IS NULL)
              AND (requested<>'send' OR NOT c.announcement_only
                   OR rbac_can(actor,c.workspace_id,'channel.announcement.publish',c.department_id,c.id))
          END
    )
$$;

CREATE FUNCTION rbac_guard_system_role() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    IF OLD.system_key IS NOT NULL THEN
        RAISE EXCEPTION 'System role definitions cannot be modified';
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    IF NEW.system_key IS NOT NULL THEN RAISE EXCEPTION 'Custom roles cannot become system roles'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER rbac_system_role_immutable BEFORE UPDATE OR DELETE ON rbac_roles
    FOR EACH ROW EXECUTE FUNCTION rbac_guard_system_role();


ALTER TABLE channel_meeting_grants ADD COLUMN screen_granted boolean NOT NULL DEFAULT true;
ALTER TABLE calls ADD COLUMN caller_screen_granted boolean NOT NULL DEFAULT true,
    ADD COLUMN callee_screen_granted boolean NOT NULL DEFAULT true;

-- The directory and roster expose only workspace-wide system badges.
CREATE FUNCTION rbac_badges(actor uuid, workspace uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path FROM CURRENT AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('name',r.name,'color',r.color) ORDER BY r.rank DESC),'[]'::jsonb)
    FROM rbac_applicable(actor,workspace,NULL,NULL) a
    JOIN rbac_system_roles r ON r.key=a.system_key
$$;

