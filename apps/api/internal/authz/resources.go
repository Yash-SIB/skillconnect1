package authz

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"skillconnect/api/internal/service"
)

func (a Admin) SaveDepartment(ctx context.Context, actor, workspace, id string, input DepartmentInput) (string, error) {
	input.Name = strings.TrimSpace(input.Name)
	if !trimmed(input.Name, input.Description) {
		return "", service.InputError("Invalid department")
	}
	err := a.write(ctx, workspace, func(tx pgx.Tx) error {
		action := "department.created"
		if id == "" {
			if err := Require(ctx, tx, actor, "department.create", Scope{Workspace: workspace}); err != nil {
				return err
			}
			if err := tx.QueryRow(ctx, "INSERT INTO rbac_departments(workspace_id,name,description) VALUES($1,$2,$3) RETURNING id::text", workspace, input.Name, input.Description).Scan(&id); err != nil {
				return err
			}
		} else {
			action = "department.updated"
			if err := Require(ctx, tx, actor, "department.update", Scope{Workspace: workspace, Department: id}); err != nil {
				return err
			}
			tag, err := tx.Exec(ctx, "UPDATE rbac_departments SET name=$3,description=$4 WHERE workspace_id=$1 AND id=$2", workspace, id, input.Name, input.Description)
			if err != nil {
				return err
			}
			if tag.RowsAffected() != 1 {
				return service.ErrNotFound
			}
		}
		return audit(ctx, tx, workspace, actor, action, id, id)
	})
	return id, err
}

func (a Admin) DepartmentMember(ctx context.Context, actor, workspace, id, target string, add bool) error {
	return a.write(ctx, workspace, func(tx pgx.Tx) error {
		verb := "remove"
		if add {
			verb = "add"
		}
		if err := Require(ctx, tx, actor, "department.member."+verb, Scope{Workspace: workspace, Department: id}); err != nil {
			return err
		}
		if add {
			if err := Require(ctx, tx, target, "workspace.view", Scope{Workspace: workspace}); err != nil {
				return service.ErrNotFound
			}
			tag, err := tx.Exec(ctx, "INSERT INTO rbac_department_members(workspace_id,department_id,user_id) VALUES($1,$2,$3) ON CONFLICT(workspace_id,department_id,user_id) DO UPDATE SET removed_at=NULL WHERE rbac_department_members.removed_at IS NOT NULL", workspace, id, target)
			if err != nil || tag.RowsAffected() == 0 {
				return err
			}
		} else {
			if actor == target {
				return service.ErrForbidden
			}
			// Rejoining does not restore historical grants.
			if _, err := tx.Exec(ctx, "UPDATE rbac_assignments SET revoked_at=now() WHERE workspace_id=$1 AND department_id=$2 AND user_id=$3 AND revoked_at IS NULL", workspace, id, target); err != nil {
				return err
			}
			tag, err := tx.Exec(ctx, "UPDATE rbac_department_members SET removed_at=now() WHERE workspace_id=$1 AND department_id=$2 AND user_id=$3 AND removed_at IS NULL", workspace, id, target)
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				return service.ErrNotFound
			}
		}
		return audit(ctx, tx, workspace, actor, "department.member."+verb, target, id)
	})
}

func (a Admin) SetSuspended(ctx context.Context, actor, workspace, target string, suspend bool) error {
	if strings.EqualFold(actor, target) {
		return service.ErrForbidden
	}
	return a.write(ctx, workspace, func(tx pgx.Tx) error {
		verb := "activate"
		if suspend {
			verb = "deactivate"
		}
		if err := Require(ctx, tx, actor, "member."+verb, Scope{Workspace: workspace}); err != nil {
			return err
		}
		var actorRank, targetRank int
		var owner bool
		if err := tx.QueryRow(ctx, `SELECT
          (SELECT coalesce(max(rank),0) FROM rbac_applicable($1,$2,NULL,NULL)),
          coalesce(max(r.rank),0),coalesce(bool_or(r.system_key='workspace_owner'),false)
          FROM rbac_assignments a JOIN rbac_roles r ON r.workspace_id=a.workspace_id AND r.id=a.role_id
          WHERE a.workspace_id=$2 AND a.user_id=$3 AND a.revoked_at IS NULL AND r.disabled_at IS NULL`,
			actor, workspace, target).Scan(&actorRank, &targetRank, &owner); err != nil {
			return err
		}
		// Ownership changes require their own protected workflow.
		if owner || targetRank >= actorRank {
			return service.ErrForbidden
		}
		tag, err := tx.Exec(ctx, `UPDATE workspace_members SET rbac_suspended=$3,rbac_auth_epoch=rbac_auth_epoch+1
            WHERE workspace_id=$1 AND user_id=$2 AND removed_at IS NULL AND rbac_suspended IS DISTINCT FROM $3`, workspace, target, suspend)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return service.ErrNotFound
		}
		return audit(ctx, tx, workspace, actor, "member."+verb, target, "", auditChange{Before: map[string]any{"active": suspend}, After: map[string]any{"active": !suspend}})
	})
}

var channelOverrideKeys = map[string]bool{
	"channel.view": true, "channel.member.list": true, "message.read": true, "message.send": true,
	"channel.announcement.publish": true, "meeting.start": true, "meeting.join": true, "call.screen_share": true,
}

func (a Admin) SaveChannelPolicy(ctx context.Context, actor, workspace, id string, p ChannelPolicy) error {
	if (p.Visibility != "public" && p.Visibility != "private") || (p.DepartmentID != "" && !ValidID(p.DepartmentID)) ||
		len(p.RequiredRoles) > 32 || len(p.Overrides) > 64 {
		return service.InputError("Invalid channel policy")
	}
	for _, id := range p.RequiredRoles {
		if !ValidID(id) {
			return service.InputError("Invalid required role")
		}
	}
	for _, o := range p.Overrides {
		if !ValidID(o.RoleID) || !channelOverrideKeys[o.Permission] {
			return service.InputError("Invalid channel override")
		}
	}
	return a.write(ctx, workspace, func(tx pgx.Tx) error {
		var department string
		var protected, archived bool
		var revision string
		err := tx.QueryRow(ctx, `SELECT xmin::text,coalesce(department_id::text,''),protected_channel,archived_at IS NOT NULL FROM conversations
            WHERE workspace_id=$1 AND id=$2 AND kind='channel' FOR NO KEY UPDATE`, workspace, id).Scan(&revision, &department, &protected, &archived)
		if errors.Is(err, pgx.ErrNoRows) {
			return service.ErrNotFound
		}
		if err != nil {
			return err
		}
		if err := RequireConversation(ctx, tx, actor, id, "channel.manage_permissions"); err != nil {
			return err
		}
		if p.Revision != revision {
			return service.ErrConflict
		}
		if !strings.EqualFold(department, p.DepartmentID) {
			if err := Require(ctx, tx, actor, "channel.manage_permissions", Scope{Workspace: workspace, Department: p.DepartmentID}); err != nil {
				return err
			}
		}
		if p.Archived != archived {
			if !p.Archived || protected || p.Protected {
				return service.ErrForbidden
			}
			if err := RequireConversation(ctx, tx, actor, id, "channel.archive"); err != nil {
				return err
			}
		}
		// Never let a policy editor give their own account an effective override they did not have.
		for _, o := range p.Overrides {
			r, err := lookupRole(ctx, tx, workspace, o.RoleID)
			if err != nil {
				return err
			}
			if r.system == "guest" || r.system == "workspace_owner" {
				return service.ErrForbidden
			}
			if o.Allowed {
				if err := RequireConversation(ctx, tx, actor, id, o.Permission); err != nil {
					return err
				}
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE conversations SET department_id=NULLIF($3,'')::uuid,channel_visibility=$4,
            protected_channel=$5,announcement_only=$6,archived_at=CASE WHEN $7 THEN coalesce(archived_at,now()) ELSE NULL END
            WHERE workspace_id=$1 AND id=$2`, workspace, id, p.DepartmentID, p.Visibility, p.Protected, p.Announcement, p.Archived); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "DELETE FROM rbac_channel_roles WHERE workspace_id=$1 AND channel_id=$2", workspace, id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "DELETE FROM rbac_channel_overrides WHERE workspace_id=$1 AND channel_id=$2", workspace, id); err != nil {
			return err
		}
		for _, r := range p.RequiredRoles {
			if _, err := lookupRole(ctx, tx, workspace, r); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, "INSERT INTO rbac_channel_roles(workspace_id,channel_id,role_id) VALUES($1,$2,$3)", workspace, id, r); err != nil {
				return err
			}
		}
		for _, o := range p.Overrides {
			if _, err := tx.Exec(ctx, "INSERT INTO rbac_channel_overrides(workspace_id,channel_id,role_id,permission,allowed) VALUES($1,$2,$3,$4,$5)", workspace, id, o.RoleID, o.Permission, o.Allowed); err != nil {
				return err
			}
		}
		return audit(ctx, tx, workspace, actor, "channel.policy.updated", id, p.DepartmentID, auditChange{
			Before: map[string]any{"protected": protected, "archived": archived},
			After:  map[string]any{"protected": p.Protected, "archived": p.Archived, "announcement_only": p.Announcement, "restricted_role_count": len(p.RequiredRoles)},
		})
	})
}

var channelSlug = regexp.MustCompile("^[a-z0-9]+(?:-[a-z0-9]+)*$")

func (a Admin) UpdateChannel(ctx context.Context, actor, workspace, id, name, description string) error {
	name = strings.ToLower(strings.TrimPrefix(strings.TrimSpace(name), "#"))
	description = strings.TrimSpace(description)
	if len(name) > 64 || !channelSlug.MatchString(name) || utf8.RuneCountInString(description) > 500 || strings.ContainsRune(description, 0) {
		return service.InputError("Invalid channel name or description")
	}
	return a.write(ctx, workspace, func(tx pgx.Tx) error {
		if err := RequireConversation(ctx, tx, actor, id, "channel.update"); err != nil {
			return err
		}
		var department string
		err := tx.QueryRow(ctx, `UPDATE conversations SET channel_name=$3,channel_description=$4
            WHERE workspace_id=$1 AND id=$2 AND kind='channel' RETURNING coalesce(department_id::text,'')`, workspace, id, name, description).Scan(&department)
		if errors.Is(err, pgx.ErrNoRows) {
			return service.ErrNotFound
		}
		if err != nil {
			return err
		}
		return audit(ctx, tx, workspace, actor, "channel.details.updated", id, department)
	})
}

func (a Admin) ArchiveChannel(ctx context.Context, actor, workspace, id string) error {
	return a.write(ctx, workspace, func(tx pgx.Tx) error {
		if err := RequireConversation(ctx, tx, actor, id, "channel.archive"); err != nil {
			return err
		}
		var department string
		err := tx.QueryRow(ctx, `UPDATE conversations SET archived_at=now() WHERE workspace_id=$1 AND id=$2 AND kind='channel'
          AND NOT protected_channel AND archived_at IS NULL RETURNING coalesce(department_id::text,'')`, workspace, id).Scan(&department)
		if errors.Is(err, pgx.ErrNoRows) {
			return service.ErrConflict
		}
		if err != nil {
			return err
		}
		return audit(ctx, tx, workspace, actor, "channel.archived", id, department)
	})
}

const roleJSON = `jsonb_build_object('id',r.id,'revision',r.xmin::text,'name',r.name,'description',r.description,'rank',r.rank,'color',r.color,
    'system',r.system_key IS NOT NULL,'assigned_members',(
      SELECT count(DISTINCT a.user_id) FROM rbac_assignments a JOIN workspace_members w ON w.workspace_id=a.workspace_id AND w.user_id=a.user_id
          JOIN users u ON u.id=a.user_id
      WHERE a.workspace_id=r.workspace_id AND a.role_id=r.id AND a.revoked_at IS NULL AND w.removed_at IS NULL
        AND NOT w.rbac_suspended AND u.disabled_at IS NULL AND (a.channel_id IS NULL OR rbac_conversation_can($1,a.channel_id,'view'))),
    'permissions',ARRAY(SELECT permission FROM rbac_system_grants sg WHERE sg.system_key=r.system_key
    UNION SELECT permission FROM rbac_role_grants rg WHERE rg.workspace_id=r.workspace_id AND rg.role_id=r.id))`

func (a Admin) Read(ctx context.Context, actor, workspace, section, id, cursor string) (json.RawMessage, error) {
	var out json.RawMessage
	err := pgx.BeginFunc(ctx, a.Pool, func(tx pgx.Tx) error {
		if err := Lock(ctx, tx, workspace, false); err != nil {
			return err
		}
		scope := Scope{Workspace: workspace}
		permission := map[string]string{"roles": "role.list", "permissions": "role.list", "members": "member.list", "assignments": "role.list",
			"departments": "department.view", "audit": "audit.read", "capabilities": "workspace.view"}[section]
		if section == "audit" && id != "" {
			scope.Department = id
		}
		if permission != "" {
			if err := Require(ctx, tx, actor, permission, scope); err != nil {
				return err
			}
		}
		var query string
		switch section {
		case "capabilities":
			query = `SELECT to_jsonb(ARRAY(SELECT key FROM rbac_permissions WHERE enabled AND rbac_can($1,$2,key) ORDER BY key))`
		case "roles":
			query = `SELECT coalesce(jsonb_agg(item ORDER BY rank DESC,name),'[]'::jsonb) FROM
                (SELECT ` + roleJSON + ` AS item,rank,name FROM rbac_roles r WHERE workspace_id=$2
                AND disabled_at IS NULL AND ($3='' OR id=NULLIF($3,'')::uuid) ORDER BY rank DESC,name LIMIT 100) r`
		case "permissions":
			query = `SELECT coalesce(jsonb_agg(jsonb_build_object('key',key,'category',category,'enabled',enabled) ORDER BY key),'[]'::jsonb) FROM rbac_permissions`
		case "members":
			query = `SELECT coalesce(jsonb_agg(row ORDER BY row->>'display_name',row->>'id'),'[]'::jsonb) FROM (
                SELECT jsonb_build_object('id',u.id,'display_name',u.display_name,'active',NOT m.rbac_suspended AND u.disabled_at IS NULL) ||
                    CASE WHEN rbac_can($1,$2,'member.view') THEN jsonb_build_object('organization',jsonb_build_object(
                        'designation',coalesce(m.designation,''),'office_location',coalesce(m.office_location,''),
                        'employment_joined_on',coalesce(to_char(m.employment_joined_on,'YYYY-MM-DD'),''),
                        'manager',CASE WHEN mu.id IS NOT NULL THEN jsonb_build_object('id',mu.id,'display_name',mu.display_name) END))
                    ELSE '{}'::jsonb END row
                FROM workspace_members m JOIN users u ON u.id=m.user_id
                LEFT JOIN workspace_members mw ON mw.workspace_id=m.workspace_id AND mw.user_id=m.manager_id AND mw.removed_at IS NULL
                LEFT JOIN users mu ON mu.id=mw.user_id WHERE m.workspace_id=$2 AND m.removed_at IS NULL
                AND strpos(lower(u.display_name),lower($3))>0
                AND (coalesce($4::jsonb->>'status','')='' OR ($4::jsonb->>'status'='active')=(NOT m.rbac_suspended AND u.disabled_at IS NULL))
                AND (coalesce($4::jsonb->>'department','')='' OR EXISTS(SELECT 1 FROM rbac_department_members d
                    WHERE d.workspace_id=m.workspace_id AND d.user_id=m.user_id AND d.removed_at IS NULL
                     AND d.department_id=NULLIF($4::jsonb->>'department','')::uuid))
                AND (coalesce($4::jsonb->>'role','')='' OR EXISTS(SELECT 1 FROM rbac_assignments a JOIN rbac_roles r
                    ON r.workspace_id=a.workspace_id AND r.id=a.role_id
                    WHERE a.workspace_id=m.workspace_id AND a.user_id=m.user_id AND a.revoked_at IS NULL AND r.disabled_at IS NULL
                      AND (a.channel_id IS NULL OR rbac_conversation_can($1,a.channel_id,'view'))
                      AND a.role_id=NULLIF($4::jsonb->>'role','')::uuid))
                ORDER BY u.display_name,u.id LIMIT 100) m`
		case "assignments":
			query = `SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'role_id',r.id,'name',r.name,'color',r.color,
                'department_id',a.department_id,'channel_id',a.channel_id) ORDER BY r.rank DESC),'[]'::jsonb)
                FROM rbac_assignments a JOIN rbac_roles r ON r.workspace_id=a.workspace_id AND r.id=a.role_id
                WHERE a.workspace_id=$2 AND a.user_id=$3::uuid AND a.revoked_at IS NULL AND r.disabled_at IS NULL
                AND (a.channel_id IS NULL OR rbac_conversation_can($1,a.channel_id,'view'))`
		case "department":
			manages, err := Can(ctx, tx, actor, "department.manage", Scope{Workspace: workspace, Department: id})
			if err != nil {
				return err
			}
			if !manages {
				if err := Require(ctx, tx, actor, "channel.create", Scope{Workspace: workspace, Department: id}); err != nil {
					return err
				}
			}
			query = `SELECT jsonb_build_object(
               'members',coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'display_name',u.display_name,
                     'active',NOT w.rbac_suspended AND u.disabled_at IS NULL) ORDER BY u.display_name,u.id)
                   FROM rbac_department_members m JOIN workspace_members w ON w.workspace_id=m.workspace_id AND w.user_id=m.user_id
                   JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$2 AND m.department_id=d.id AND m.removed_at IS NULL AND w.removed_at IS NULL),'[]'::jsonb),
               'channels',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.channel_name) ORDER BY c.channel_name)
                   FROM conversations c WHERE c.workspace_id=$2 AND c.department_id=d.id AND rbac_conversation_can($1,c.id,'view')),'[]'::jsonb))
               FROM rbac_departments d WHERE d.workspace_id=$2 AND d.id=$3::uuid`
		case "departments":
			query = `SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'description',description,'can_create_channels',rbac_can($1,$2,'channel.create',id),'can_read_audit',rbac_can($1,$2,'audit.read',id)) ORDER BY name),'[]'::jsonb)
                FROM rbac_departments WHERE workspace_id=$2`
		case "channel":
			if err := RequireConversation(ctx, tx, actor, id, "channel.manage_permissions"); err != nil {
				return err
			}
			query = `SELECT jsonb_build_object('revision',c.xmin::text,'visibility',c.channel_visibility,'department_id',coalesce(c.department_id::text,''),
                'protected',c.protected_channel,'announcement_only',c.announcement_only,'archived',c.archived_at IS NOT NULL,
                'required_roles',ARRAY(SELECT role_id FROM rbac_channel_roles WHERE workspace_id=$2 AND channel_id=c.id),
                'overrides',coalesce((SELECT jsonb_agg(jsonb_build_object('role_id',role_id,'permission',permission,'allowed',allowed))
                FROM rbac_channel_overrides WHERE workspace_id=$2 AND channel_id=c.id),'[]'::jsonb))
                FROM conversations c WHERE c.workspace_id=$2 AND c.id=$3::uuid AND c.kind='channel'`
		case "conversation":
			if err := RequireConversation(ctx, tx, actor, id, "view"); err != nil {
				return err
			}
			query = `SELECT to_jsonb(ARRAY(SELECT p FROM unnest(ARRAY['read','send','message.edit_own','message.delete_own','channel.member.list','call.start','meeting.start','meeting.join','channel.archive','channel.update']) p
                WHERE rbac_conversation_can($1,c.id,p) AND (p<>'channel.archive' OR (NOT c.protected_channel AND c.archived_at IS NULL)))) FROM conversations c WHERE c.workspace_id=$2 AND c.id=$3::uuid`
		case "audit":
			query = `SELECT coalesce(jsonb_agg(to_jsonb(log) ORDER BY log.id::bigint DESC),'[]'::jsonb) FROM (
                SELECT id::text,actor_id,action,target_id,details,request_id,created_at FROM rbac_audit
                WHERE workspace_id=$2 AND ($4='' OR id<NULLIF($4,'')::bigint)
                AND ($3='' OR details->>'department_id'=$3)
                AND (action NOT LIKE 'channel.%' OR rbac_conversation_can($1,target_id,'view'))
                ORDER BY rbac_audit.id DESC LIMIT 50) log`
		default:
			return service.ErrNotFound
		}
		// Every branch has the same bound arguments; the CTE gives unused ones concrete types.
		err := tx.QueryRow(ctx, `WITH parameters AS (SELECT $1::uuid,$2::uuid,$3::text,$4::text) `+query, actor, workspace, id, cursor).Scan(&out)
		if errors.Is(err, pgx.ErrNoRows) {
			return service.ErrNotFound
		}
		if err != nil || section != "roles" || cursor == "" || id == "" {
			return err
		}
		var preview struct {
			Target string
			AssignmentInput
		}
		if err := json.Unmarshal([]byte(cursor), &preview); err != nil {
			return err
		}
		preview.RoleID = id
		allowed, err := canAssignRole(ctx, tx, actor, workspace, preview.Target, preview.AssignmentInput)
		if err != nil {
			return err
		}
		var items []map[string]any
		if err := json.Unmarshal(out, &items); err != nil {
			return err
		}
		if len(items) == 1 {
			items[0]["can_assign"] = allowed
		}
		out, err = json.Marshal(items)
		return err
	})
	return out, err
}
