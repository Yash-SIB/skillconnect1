\set ON_ERROR_STOP on
\if :{?workspace_id}
\else
  \echo Supply -v workspace_id=<uuid> and -v employee_id=<uuid>.
  \quit 1
\endif
\if :{?employee_id}
\else
  \echo Supply -v workspace_id=<uuid> and -v employee_id=<uuid>.
  \quit 1
\endif

BEGIN;
SELECT set_config('skillconnect.provision_workspace', :'workspace_id', true),
       set_config('skillconnect.provision_employee', :'employee_id', true);
DO $$
DECLARE
  workspace uuid := current_setting('skillconnect.provision_workspace')::uuid;
  employee uuid := current_setting('skillconnect.provision_employee')::uuid;
  owner_role uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(workspace::text, 223405));
  SELECT id INTO STRICT owner_role FROM rbac_roles WHERE workspace_id=workspace AND system_key='workspace_owner';
  IF NOT EXISTS(SELECT 1 FROM workspace_members w JOIN users u ON u.id=w.user_id
      WHERE w.workspace_id=workspace AND w.user_id=employee AND w.removed_at IS NULL
        AND NOT w.rbac_suspended AND u.disabled_at IS NULL) THEN
    RAISE EXCEPTION 'Select an active workspace member';
  END IF;
  IF EXISTS(SELECT 1 FROM rbac_assignments a WHERE a.workspace_id=workspace
      AND a.role_id=owner_role AND a.revoked_at IS NULL AND a.user_id<>employee) THEN
    RAISE EXCEPTION 'Workspace ownership has already been provisioned';
  END IF;
  INSERT INTO rbac_assignments(workspace_id,user_id,role_id) VALUES(workspace,employee,owner_role)
    ON CONFLICT DO NOTHING;
  IF FOUND THEN
    INSERT INTO rbac_audit(workspace_id,actor_id,action,target_id,details)
      VALUES(workspace,employee,'owner.provisioned',employee,jsonb_build_object('database_operator',current_user));
  END IF;
END $$;
COMMIT;
