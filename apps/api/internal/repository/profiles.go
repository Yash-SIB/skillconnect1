package repository

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

func (r Messaging) profileTransaction(ctx context.Context, actor, workspace string, write bool, fn func(pgx.Tx) error) error {
	return pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := authz.Lock(ctx, tx, workspace, false); err != nil {
			return err
		}
		if write {
			if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text, 223406))", actor); err != nil {
				return err
			}
		}
		if err := requireWorkspaceMember(ctx, tx, actor, workspace); err != nil {
			return err
		}
		return fn(tx)
	})
}

func ownProfile(ctx context.Context, tx pgx.Tx, actor, workspace string) (service.EmployeeProfile, error) {
	var p service.EmployeeProfile
	var manager service.EmployeeReference
	err := tx.QueryRow(ctx, `SELECT u.id::text,u.display_name,coalesce(p.availability,'active'),coalesce(p.custom_status,''),
		u.email,coalesce(p.phone,''),coalesce(p.biography,''),coalesce(p.timezone,$3),
		ARRAY(SELECT d.name FROM rbac_department_members dm JOIN rbac_departments d
		  ON d.workspace_id=dm.workspace_id AND d.id=dm.department_id
		  WHERE dm.workspace_id=$2 AND dm.user_id=$1 AND dm.removed_at IS NULL ORDER BY d.name),
		w.joined_at, CASE WHEN p.notifications_paused_until > now() THEN p.notifications_paused_until END,
		coalesce(w.designation,''),coalesce(w.office_location,''),coalesce(to_char(w.employment_joined_on,'YYYY-MM-DD'),''),
		coalesce(mu.id::text,''),coalesce(mu.display_name,'')
		FROM users u JOIN workspace_members w ON w.user_id=u.id AND w.workspace_id=$2
		LEFT JOIN employee_profiles p ON p.user_id=u.id
		LEFT JOIN users mu ON mu.id=w.manager_id AND rbac_can(mu.id,w.workspace_id,'workspace.view') WHERE u.id=$1`, actor, workspace, service.DefaultProfileTimezone).
		Scan(&p.ID, &p.DisplayName, &p.Availability, &p.Status, &p.Email, &p.Phone, &p.Biography, &p.Timezone,
			&p.Departments, &p.WorkspaceJoinedAt, &p.Notifications.PausedUntil, &p.Organization.Designation, &p.Organization.OfficeLocation,
			&p.Organization.EmploymentJoinedOn, &manager.ID, &manager.DisplayName)
	if manager.ID != "" {
		p.Organization.Manager = &manager
	}
	return p, err
}

func (r Messaging) OwnProfile(ctx context.Context, actor, workspace string) (p service.EmployeeProfile, err error) {
	err = r.profileTransaction(ctx, actor, workspace, false, func(tx pgx.Tx) error {
		p, err = ownProfile(ctx, tx, actor, workspace)
		return err
	})
	return
}

func (r Messaging) PublicProfile(ctx context.Context, actor, workspace, target, conversation string) (p service.PublicProfile, err error) {
	err = r.profileTransaction(ctx, actor, workspace, false, func(tx pgx.Tx) error {
		e := tx.QueryRow(ctx, `SELECT u.id::text,u.display_name,coalesce(p.availability,'active'),coalesce(p.custom_status,'')
			FROM conversations c JOIN users u ON u.id=$3 LEFT JOIN employee_profiles p ON p.user_id=u.id
			WHERE c.id=$4 AND c.workspace_id=$2
			  AND rbac_conversation_can($1,c.id,'read') AND rbac_conversation_can(u.id,c.id,'view')`,
			actor, workspace, target, conversation).Scan(&p.ID, &p.DisplayName, &p.Availability, &p.Status)
		if errors.Is(e, pgx.ErrNoRows) {
			return service.ErrNotFound
		}
		return e
	})
	return
}

// DirectoryProfile shares the same coworker-visible organization projection as employee discovery.
func (r Messaging) DirectoryProfile(ctx context.Context, actor, workspace, target string) (p service.DirectoryProfile, err error) {
	err = r.profileTransaction(ctx, actor, workspace, false, func(tx pgx.Tx) error {
		if err := authz.Require(ctx, tx, actor, "dm.discover_members", authz.Scope{Workspace: workspace}); err != nil {
			return err
		}
		var manager service.EmployeeReference
		e := tx.QueryRow(ctx, `SELECT u.id::text,u.display_name,coalesce(p.availability,'active'),`+directoryDepartments+`,
			coalesce(w.designation,''),coalesce(w.office_location,''),coalesce(mu.id::text,''),coalesce(mu.display_name,'')
			FROM workspace_members w JOIN users u ON w.user_id=u.id LEFT JOIN employee_profiles p ON p.user_id=u.id
			LEFT JOIN users mu ON mu.id=w.manager_id AND rbac_can(mu.id,w.workspace_id,'dm.read')
			WHERE w.workspace_id=$1 AND w.user_id=$3 AND rbac_can($3,$1,'dm.read')`,
			workspace, actor, target).Scan(&p.ID, &p.DisplayName, &p.Availability, &p.Departments, &p.Organization.Designation,
			&p.Organization.OfficeLocation, &manager.ID, &manager.DisplayName)
		if manager.ID != "" {
			p.Organization.Manager = &manager
		}
		if errors.Is(e, pgx.ErrNoRows) {
			return service.ErrNotFound
		}
		return e
	})
	return
}

func (r Messaging) ChangeProfile(ctx context.Context, actor, workspace string, change service.UpdateProfile, availability *string) (service.EmployeeProfile, []string, error) {
	var p service.EmployeeProfile
	var rooms []string
	err := r.profileTransaction(ctx, actor, workspace, true, func(tx pgx.Tx) error {
		if change.DisplayName != nil {
			if _, err := tx.Exec(ctx, "UPDATE users SET display_name=$2 WHERE id=$1", actor, change.DisplayName); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `INSERT INTO employee_profiles(user_id,availability,custom_status,phone,biography,timezone)
			VALUES($1,coalesce($2,'active'),nullif($3,''),nullif($4,''),nullif($5,''),$6)
			ON CONFLICT (user_id) DO UPDATE SET availability=coalesce($2,employee_profiles.availability),
			custom_status=nullif(coalesce($3,employee_profiles.custom_status),''),
			phone=nullif(coalesce($4,employee_profiles.phone),''),
			biography=nullif(coalesce($5,employee_profiles.biography),''),timezone=coalesce($6,employee_profiles.timezone)`,
			actor, availability, change.Status, change.Phone, change.Biography, change.Timezone); err != nil {
			return err
		}
		var err error
		p, err = ownProfile(ctx, tx, actor, workspace)
		if err != nil || (change.DisplayName == nil && change.Status == nil && availability == nil) {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT conversation_id::text FROM conversation_members
			WHERE workspace_id=$2 AND user_id=$1 AND left_at IS NULL AND rbac_conversation_can($1,conversation_id,'view')`, actor, workspace)
		if err != nil {
			return err
		}
		rooms, err = pgx.CollectRows(rows, pgx.RowTo[string])
		return err
	})
	return p, rooms, err
}

func (r Messaging) ChangeNotificationPause(ctx context.Context, actor, workspace string, until *time.Time) (service.ProfileNotifications, error) {
	err := r.profileTransaction(ctx, actor, workspace, true, func(tx pgx.Tx) error {
		if until != nil {
			if err := service.ValidatePause(*until, time.Now()); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, `INSERT INTO employee_profiles(user_id,notifications_paused_until) VALUES($1,$2)
			ON CONFLICT (user_id) DO UPDATE SET notifications_paused_until=excluded.notifications_paused_until`, actor, until)
		return err
	})
	return service.ProfileNotifications{PausedUntil: until}, err
}

func (r Messaging) ProfileRoles(ctx context.Context, actor, workspace string) ([]service.ProfileRole, error) {
	var roles []service.ProfileRole
	err := r.profileTransaction(ctx, actor, workspace, false, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT a.id::text,r.name, CASE WHEN a.channel_id IS NOT NULL THEN 'channel'
			WHEN a.department_id IS NOT NULL THEN 'department' ELSE 'workspace' END,
			coalesce(c.channel_name,d.name,w.name)
			FROM rbac_assignments a JOIN rbac_roles r ON r.id=a.role_id AND r.workspace_id=a.workspace_id
			JOIN workspaces w ON w.id=a.workspace_id
			LEFT JOIN rbac_departments d ON d.workspace_id=a.workspace_id AND d.id=a.department_id
			LEFT JOIN conversations c ON c.workspace_id=a.workspace_id AND c.id=a.channel_id
			WHERE a.user_id=$1 AND a.workspace_id=$2 AND a.revoked_at IS NULL
			  AND EXISTS (SELECT 1 FROM rbac_applicable($1,$2,coalesce(a.department_id,c.department_id),a.channel_id) app WHERE app.role_id=a.role_id)
			  AND (a.channel_id IS NULL OR rbac_conversation_can($1,a.channel_id,'view'))
			ORDER BY r.rank DESC,r.name,4,a.id`, actor, workspace)
		if err != nil {
			return err
		}
		roles, err = pgx.CollectRows(rows, pgx.RowToStructByPos[service.ProfileRole])
		return err
	})
	return roles, err
}
