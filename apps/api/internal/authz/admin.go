package authz

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"skillconnect/api/internal/service"
)

type Admin struct {
	Pool   *pgxpool.Pool
	Notify func(string)
}

type RoleInput struct {
	Revision    string   `json:"revision"`
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Color       string   `json:"color"`
	Rank        int      `json:"rank"`
	Permissions []string `json:"permissions"`
}

type AssignmentInput struct {
	RoleID       string `json:"role_id"`
	DepartmentID string `json:"department_id"`
	ChannelID    string `json:"channel_id"`
}

type DepartmentInput struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

type ChannelPolicy struct {
	Revision      string     `json:"revision"`
	DepartmentID  string     `json:"department_id"`
	Visibility    string     `json:"visibility"`
	Protected     bool       `json:"protected"`
	Announcement  bool       `json:"announcement_only"`
	Archived      bool       `json:"archived"`
	RequiredRoles []string   `json:"required_roles"`
	Overrides     []Override `json:"overrides"`
}

type Override struct {
	RoleID     string `json:"role_id"`
	Permission string `json:"permission"`
	Allowed    bool   `json:"allowed"`
}

func (a Admin) write(ctx context.Context, workspace string, op func(pgx.Tx) error) error {
	var employees []string
	err := pgx.BeginFunc(ctx, a.Pool, func(tx pgx.Tx) error {
		if err := Lock(ctx, tx, workspace, true); err != nil {
			return err
		}
		if err := op(tx); err != nil {
			return err
		}
		if err := retireMedia(ctx, tx, workspace); err != nil {
			return err
		}
		if a.Notify == nil {
			return nil
		}
		rows, err := tx.Query(ctx, "SELECT user_id::text FROM workspace_members WHERE workspace_id=$1 AND removed_at IS NULL", workspace)
		if err != nil {
			return err
		}
		employees, err = pgx.CollectRows(rows, pgx.RowTo[string])
		return err
	})
	if err == nil && a.Notify != nil {
		for _, employee := range employees {
			a.Notify(employee)
		}
	}
	var dbErr *pgconn.PgError
	if errors.As(err, &dbErr) && (dbErr.Code == "23505" || dbErr.Code == "23503") {
		return service.ErrConflict
	}
	return err
}

// Retire the application records before scheduling SFU cleanup. Re-granting
// permission cannot reactivate the database record. Previously issued credentials
// still depend on revocation at the SFU admission boundary.
func retireMedia(ctx context.Context, tx pgx.Tx, workspace string) error {
	if _, err := tx.Exec(ctx, `UPDATE channel_meetings m SET ended_at=now()
       WHERE m.workspace_id=$1 AND m.ended_at IS NULL AND (
          NOT rbac_conversation_can(m.created_by,m.conversation_id,'meeting.join')
          OR EXISTS(SELECT 1 FROM channel_meeting_grants g WHERE g.meeting_id=m.id
             AND (NOT rbac_conversation_can(g.employee_id,m.conversation_id,'meeting.join')
                OR (g.screen_granted AND NOT rbac_conversation_can(g.employee_id,m.conversation_id,'call.screen_share')))))`, workspace); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE calls c SET status='ended',ended_at=now() FROM conversations d
       WHERE d.workspace_id=$1 AND d.id=c.conversation_id AND c.status='accepted'
       AND (NOT rbac_conversation_can(c.caller_id,c.conversation_id,'call.join') OR NOT rbac_conversation_can(c.callee_id,c.conversation_id,'call.join')
            OR (c.caller_screen_granted AND NOT rbac_conversation_can(c.caller_id,c.conversation_id,'call.screen_share'))
            OR (c.callee_screen_granted AND NOT rbac_conversation_can(c.callee_id,c.conversation_id,'call.screen_share')))`, workspace)
	return err
}

type auditChange struct {
	Before map[string]any `json:"before,omitempty"`
	After  map[string]any `json:"after,omitempty"`
}

func audit(ctx context.Context, tx pgx.Tx, workspace, actor, action, target, department string, changes ...auditChange) error {
	details := map[string]any{}
	if department != "" {
		details["department_id"] = department
	}
	if len(changes) > 0 {
		details["change"] = changes[0]
	}
	_, err := tx.Exec(ctx, "INSERT INTO rbac_audit(workspace_id,actor_id,action,target_id,details) VALUES($1,$2,$3,$4,$5)",
		workspace, actor, action, target, details)
	return err
}

type role struct {
	revision    string
	rank        int
	system      string
	permissions []string
}

func lookupRole(ctx context.Context, tx pgx.Tx, workspace, id string) (role, error) {
	var r role
	err := tx.QueryRow(ctx, `SELECT xmin::text,rank,coalesce(system_key,''),ARRAY(
        SELECT permission FROM rbac_system_grants s WHERE s.system_key=r.system_key
        UNION SELECT permission FROM rbac_role_grants g WHERE g.workspace_id=r.workspace_id AND g.role_id=r.id)
        FROM rbac_roles r WHERE workspace_id=$1 AND id=$2 AND disabled_at IS NULL`, workspace, id).Scan(&r.revision, &r.rank, &r.system, &r.permissions)
	if errors.Is(err, pgx.ErrNoRows) {
		return r, service.ErrNotFound
	}
	return r, err
}

func delegation(ctx context.Context, tx pgx.Tx, actor string, scope Scope, permission string, r role) error {
	if err := Require(ctx, tx, actor, permission, scope); err != nil {
		return err
	}
	var rank int
	err := tx.QueryRow(ctx, `SELECT coalesce(max(a.rank),0)
        FROM rbac_applicable($1,$2,NULLIF($3,'')::uuid,NULLIF($4,'')::uuid) a
        WHERE EXISTS(SELECT 1 FROM rbac_system_grants s WHERE s.system_key=a.system_key AND s.permission=$5)
           OR EXISTS(SELECT 1 FROM rbac_role_grants g WHERE g.workspace_id=$2 AND g.role_id=a.role_id AND g.permission=$5)`,
		actor, scope.Workspace, scope.Department, scope.Channel, permission).Scan(&rank)
	if err != nil {
		return err
	}
	if r.rank >= rank || r.system == "workspace_owner" || r.system == "guest" {
		return service.ErrForbidden
	}
	for _, key := range r.permissions {
		if err := Require(ctx, tx, actor, key, scope); err != nil {
			return err
		}
	}
	return nil
}

func trimmed(name, description string) bool {
	return name == strings.TrimSpace(name) && name != "" && utf8.RuneCountInString(name) <= 80 &&
		utf8.RuneCountInString(description) <= 500 && !strings.ContainsRune(name+description, 0)
}

var roleColor = regexp.MustCompile("^#[0-9a-fA-F]{6}$")

func (a Admin) SaveRole(ctx context.Context, actor, workspace, id string, input RoleInput, disable bool) (string, error) {
	if !disable {
		input.Name = strings.TrimSpace(input.Name)
		if !trimmed(input.Name, input.Description) || !roleColor.MatchString(input.Color) || input.Rank < 1 || input.Rank >= 100 || len(input.Permissions) > 64 {
			return "", service.InputError("Invalid role controls")
		}
		slices.Sort(input.Permissions)
		input.Permissions = slices.Compact(input.Permissions)
	}
	permission, action := "role.create", "role.created"
	if id != "" {
		permission, action = "role.update", "role.updated"
	}
	if disable {
		permission, action = "role.delete", "role.disabled"
	}
	err := a.write(ctx, workspace, func(tx pgx.Tx) error {
		scope := Scope{Workspace: workspace}
		var before map[string]any
		if err := Require(ctx, tx, actor, permission, scope); err != nil {
			return err
		}
		if id != "" {
			previous, err := lookupRole(ctx, tx, workspace, id)
			if err != nil {
				return err
			}
			before = map[string]any{"rank": previous.rank, "permission_count": len(previous.permissions), "active": true}
			if previous.system != "" {
				return service.ErrForbidden
			}
			if !disable && input.Revision != previous.revision {
				return service.ErrConflict
			}
			var assigned bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM rbac_assignments
                WHERE workspace_id=$1 AND role_id=$2 AND user_id=$3 AND revoked_at IS NULL)`, workspace, id, actor).Scan(&assigned); err != nil {
				return err
			}
			if assigned {
				return service.ErrForbidden
			}
			if err := delegation(ctx, tx, actor, scope, permission, previous); err != nil {
				return err
			}
		}
		if disable {
			if _, err := tx.Exec(ctx, "UPDATE rbac_roles SET disabled_at=now() WHERE workspace_id=$1 AND id=$2", workspace, id); err != nil {
				return err
			}
			return audit(ctx, tx, workspace, actor, action, id, "", auditChange{Before: before, After: map[string]any{"active": false}})
		}
		if err := Require(ctx, tx, actor, "role.manage_permissions", scope); err != nil {
			return err
		}
		for _, key := range input.Permissions {
			// Custom roles cannot become a second mechanism for delegation or account management.
			if strings.HasPrefix(key, "role.") || strings.HasPrefix(key, "member.") || key == "channel.manage_permissions" {
				return service.ErrForbidden
			}
		}
		if err := delegation(ctx, tx, actor, scope, permission, role{rank: input.Rank, permissions: input.Permissions}); err != nil {
			return err
		}
		if id == "" {
			if err := tx.QueryRow(ctx, `INSERT INTO rbac_roles(workspace_id,name,description,color,rank)
                    VALUES($1,$2,$3,$4,$5) RETURNING id::text`, workspace, input.Name, input.Description, input.Color, input.Rank).Scan(&id); err != nil {
				return err
			}
		} else {
			if _, err := tx.Exec(ctx, "UPDATE rbac_roles SET name=$3,description=$4,color=$5,rank=$6 WHERE workspace_id=$1 AND id=$2", workspace, id, input.Name, input.Description, input.Color, input.Rank); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, "DELETE FROM rbac_role_grants WHERE workspace_id=$1 AND role_id=$2", workspace, id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "INSERT INTO rbac_role_grants SELECT $1,$2,unnest($3::text[])", workspace, id, input.Permissions); err != nil {
			return err
		}
		return audit(ctx, tx, workspace, actor, action, id, "", auditChange{Before: before, After: map[string]any{"rank": input.Rank, "permission_count": len(input.Permissions), "active": true}})
	})
	return id, err
}

func assignmentScope(ctx context.Context, tx pgx.Tx, actor, workspace string, input AssignmentInput) (Scope, error) {
	scope := Scope{Workspace: workspace, Department: input.DepartmentID, Channel: input.ChannelID}
	if scope.Channel == "" {
		return scope, nil
	}
	err := tx.QueryRow(ctx, "SELECT coalesce(department_id::text,'') FROM conversations WHERE workspace_id=$1 AND id=$2 AND kind='channel'", workspace, scope.Channel).Scan(&scope.Department)
	if errors.Is(err, pgx.ErrNoRows) {
		return scope, service.ErrNotFound
	}
	if err != nil {
		return scope, err
	}
	return scope, RequireConversation(ctx, tx, actor, scope.Channel, "view")
}

func roleScopeAllowed(r role, input AssignmentInput) bool {
	switch r.system {
	case "it_administrator":
		return input.DepartmentID == "" && input.ChannelID == ""
	case "department_head":
		return input.DepartmentID != ""
	case "team_lead":
		return input.DepartmentID != "" || input.ChannelID != ""
	default:
		return true
	}
}

func assignmentTargetEligible(ctx context.Context, tx pgx.Tx, workspace, target, department string) (bool, error) {
	var eligible bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM workspace_members w JOIN users u ON u.id=w.user_id WHERE w.workspace_id=$1
                AND w.user_id=$2 AND w.removed_at IS NULL AND NOT w.rbac_suspended AND u.disabled_at IS NULL
                AND ($3 = '' OR EXISTS(SELECT 1 FROM rbac_department_members d WHERE d.workspace_id=w.workspace_id AND d.user_id=w.user_id
                     AND d.department_id=NULLIF($3,'')::uuid AND d.removed_at IS NULL)))`,
		workspace, target, department).Scan(&eligible)
	return eligible, err
}

// canAssignRole previews the same scope, delegation and eligibility checks used by the mutation.
func canAssignRole(ctx context.Context, tx pgx.Tx, actor, workspace, target string, input AssignmentInput) (bool, error) {
	if strings.EqualFold(actor, target) {
		return false, nil
	}
	scope, err := assignmentScope(ctx, tx, actor, workspace, input)
	if errors.Is(err, service.ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	r, err := lookupRole(ctx, tx, workspace, input.RoleID)
	if errors.Is(err, service.ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !roleScopeAllowed(r, input) {
		return false, nil
	}
	err = delegation(ctx, tx, actor, scope, "role.assign", r)
	if errors.Is(err, service.ErrForbidden) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return assignmentTargetEligible(ctx, tx, workspace, target, input.DepartmentID)
}

func (a Admin) ChangeAssignment(ctx context.Context, actor, workspace, target, revoke string, input AssignmentInput) (string, error) {
	if strings.EqualFold(actor, target) {
		return "", service.ErrForbidden
	}
	if revoke == "" && (!ValidID(input.RoleID) || (input.DepartmentID != "" && !ValidID(input.DepartmentID)) ||
		(input.ChannelID != "" && !ValidID(input.ChannelID)) || (input.DepartmentID != "" && input.ChannelID != "")) {
		return "", service.InputError("Invalid role assignment")
	}
	id := revoke
	err := a.write(ctx, workspace, func(tx pgx.Tx) error {
		permission, action := "role.assign", "role.assigned"
		if revoke != "" {
			permission, action = "role.revoke", "role.revoked"
			err := tx.QueryRow(ctx, `SELECT role_id::text,coalesce(department_id::text,''),coalesce(channel_id::text,'')
                FROM rbac_assignments WHERE workspace_id=$1 AND id=$2 AND user_id=$3 AND revoked_at IS NULL`,
				workspace, revoke, target).Scan(&input.RoleID, &input.DepartmentID, &input.ChannelID)
			if errors.Is(err, pgx.ErrNoRows) {
				return service.ErrNotFound
			}
			if err != nil {
				return err
			}
		}
		scope, err := assignmentScope(ctx, tx, actor, workspace, input)
		if err != nil {
			return err
		}
		r, err := lookupRole(ctx, tx, workspace, input.RoleID)
		if err != nil {
			return err
		}
		if err := delegation(ctx, tx, actor, scope, permission, r); err != nil {
			return err
		}
		if !roleScopeAllowed(r, input) {
			return service.ErrForbidden
		}
		if revoke != "" {
			if _, err := tx.Exec(ctx, "UPDATE rbac_assignments SET revoked_at=now() WHERE workspace_id=$1 AND id=$2", workspace, id); err != nil {
				return err
			}
		} else {
			eligible, err := assignmentTargetEligible(ctx, tx, workspace, target, input.DepartmentID)
			if err != nil {
				return err
			}
			if !eligible {
				return service.ErrNotFound
			}
			err = tx.QueryRow(ctx, `INSERT INTO rbac_assignments(workspace_id,user_id,role_id,department_id,channel_id,assigned_by)
                VALUES($1,$2,$3,NULLIF($4,'')::uuid,NULLIF($5,'')::uuid,$6)
                ON CONFLICT DO NOTHING RETURNING id::text`, workspace, target, input.RoleID, input.DepartmentID, input.ChannelID, actor).Scan(&id)
			if errors.Is(err, pgx.ErrNoRows) {
				return tx.QueryRow(ctx, `SELECT id::text FROM rbac_assignments WHERE workspace_id=$1 AND user_id=$2 AND role_id=$3
                    AND department_id IS NOT DISTINCT FROM NULLIF($4,'')::uuid
                    AND channel_id IS NOT DISTINCT FROM NULLIF($5,'')::uuid AND revoked_at IS NULL`,
					workspace, target, input.RoleID, input.DepartmentID, input.ChannelID).Scan(&id)
			}
			if err != nil {
				return err
			}
		}
		return audit(ctx, tx, workspace, actor, action, id, scope.Department)
	})
	return id, err
}
