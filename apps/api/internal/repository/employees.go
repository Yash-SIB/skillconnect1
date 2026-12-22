package repository

import (
	"context"

	"github.com/jackc/pgx/v5"
	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

const directoryEligible = `w.workspace_id=$1 AND w.user_id<>$2 AND w.removed_at IS NULL AND NOT w.rbac_suspended AND u.disabled_at IS NULL
    AND rbac_can(u.id,w.workspace_id,'dm.read')`

const directoryDepartments = `ARRAY(SELECT d.name FROM rbac_department_members dm JOIN rbac_departments d ON d.workspace_id=dm.workspace_id AND d.id=dm.department_id
    WHERE dm.workspace_id=w.workspace_id AND dm.user_id=u.id AND dm.removed_at IS NULL
    AND rbac_can($2,w.workspace_id,'department.view',d.id) ORDER BY d.name)`

func (r Messaging) ListEmployees(ctx context.Context, employee, workspace, term string) ([]service.Member, error) {
	var result []service.Member
	err := pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if err := authz.Lock(ctx, tx, workspace, false); err != nil {
			return err
		}
		if err := requireWorkspaceMember(ctx, tx, employee, workspace); err != nil {
			return err
		}
		if err := authz.Require(ctx, tx, employee, "dm.discover_members", authz.Scope{Workspace: workspace}); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT u.id::text,u.display_name,rbac_badges(u.id,w.workspace_id),coalesce(p.availability,'active'),`+directoryDepartments+`
            FROM workspace_members w JOIN users u ON u.id=w.user_id LEFT JOIN employee_profiles p ON p.user_id=u.id
            WHERE `+directoryEligible+` AND strpos(lower(u.display_name),lower($3))>0
            ORDER BY lower(u.display_name),u.id LIMIT 40`, workspace, employee, term)
		if err != nil {
			return err
		}
		result, err = pgx.CollectRows(rows, pgx.RowToStructByPos[service.Member])
		return err
	})
	return result, err
}

// Directory data is workspace-scoped and exposes only organizational fields intended for coworkers.
func (r Messaging) ListEmployeeDirectory(ctx context.Context, actor, workspace string, q service.DirectoryQuery) (page service.DirectoryPage, err error) {
	page.Employees = []service.DirectoryEmployee{}
	page.Departments = []service.DepartmentOption{}
	page.Locations = []string{}
	err = r.profileTransaction(ctx, actor, workspace, false, func(tx pgx.Tx) error {
		if err := authz.Require(ctx, tx, actor, "dm.discover_members", authz.Scope{Workspace: workspace}); err != nil {
			return err
		}
		const size = 40
		rows, err := tx.Query(ctx, `SELECT u.id::text,u.display_name,rbac_badges(u.id,w.workspace_id),coalesce(p.availability,'active'),`+directoryDepartments+`,
			coalesce(w.designation,''),coalesce(w.office_location,''),coalesce(mu.id::text,''),coalesce(mu.display_name,'')
			FROM workspace_members w JOIN users u ON u.id=w.user_id LEFT JOIN employee_profiles p ON p.user_id=u.id
			LEFT JOIN users mu ON mu.id=w.manager_id AND rbac_can(mu.id,w.workspace_id,'dm.read')
			WHERE `+directoryEligible+`
			AND ($3='' OR strpos(lower(u.display_name),lower($3))>0 OR strpos(lower(coalesce(w.designation,'')),lower($3))>0
			 OR strpos(lower(coalesce(w.office_location,'')),lower($3))>0 OR EXISTS (
			 SELECT 1 FROM unnest(`+directoryDepartments+`) name WHERE strpos(lower(name),lower($3))>0))
			AND ($4='' OR EXISTS(SELECT 1 FROM rbac_department_members dm WHERE dm.workspace_id=w.workspace_id AND dm.user_id=u.id
			 AND dm.department_id=nullif($4,'')::uuid AND dm.removed_at IS NULL AND rbac_can($2,w.workspace_id,'department.view',dm.department_id)))
			AND ($5='' OR lower(w.office_location)=lower($5)) AND ($6='' OR coalesce(p.availability,'active')=$6)
			ORDER BY lower(u.display_name),u.id LIMIT $7 OFFSET $8`, workspace, actor, q.Search, q.DepartmentID, q.OfficeLocation, q.Availability, size+1, q.Offset)
		if err != nil {
			return err
		}
		for rows.Next() {
			var entry service.DirectoryEmployee
			var manager service.EmployeeReference
			if err := rows.Scan(&entry.ID, &entry.DisplayName, &entry.Roles, &entry.Availability, &entry.Departments,
				&entry.Organization.Designation, &entry.Organization.OfficeLocation, &manager.ID, &manager.DisplayName); err != nil {
				rows.Close()
				return err
			}
			if manager.ID != "" {
				entry.Organization.Manager = &manager
			}
			page.Employees = append(page.Employees, entry)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		if len(page.Employees) > size {
			next := q.Offset + size
			page.NextOffset = &next
			page.Employees = page.Employees[:size]
		}
		// Filter options come from all discoverable coworkers, not just the visible page.
		departments, err := tx.Query(ctx, `SELECT DISTINCT d.id::text,d.name FROM workspace_members w JOIN users u ON u.id=w.user_id
			JOIN rbac_department_members dm ON dm.workspace_id=w.workspace_id AND dm.user_id=u.id AND dm.removed_at IS NULL
			JOIN rbac_departments d ON d.workspace_id=dm.workspace_id AND d.id=dm.department_id
			WHERE `+directoryEligible+` AND rbac_can($2,w.workspace_id,'department.view',d.id) ORDER BY d.name,d.id::text`, workspace, actor)
		if err != nil {
			return err
		}
		page.Departments, err = pgx.CollectRows(departments, pgx.RowToStructByPos[service.DepartmentOption])
		if err != nil {
			return err
		}
		locations, err := tx.Query(ctx, `SELECT min(w.office_location) FROM workspace_members w JOIN users u ON u.id=w.user_id
			WHERE `+directoryEligible+` AND w.office_location IS NOT NULL GROUP BY lower(w.office_location) ORDER BY min(w.office_location)`, workspace, actor)
		if err != nil {
			return err
		}
		page.Locations, err = pgx.CollectRows(locations, pgx.RowTo[string])
		return err
	})
	return
}
