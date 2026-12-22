ALTER TABLE workspace_members
    ADD COLUMN designation text CHECK (designation = btrim(designation) AND length(designation) BETWEEN 1 AND 120 AND designation !~ '[[:cntrl:]]'),
    ADD COLUMN office_location text CHECK (office_location = btrim(office_location) AND length(office_location) BETWEEN 1 AND 100 AND office_location !~ '[[:cntrl:]]'),
    ADD COLUMN employment_joined_on date CHECK (employment_joined_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
    ADD COLUMN manager_id uuid,
    ADD CONSTRAINT employee_manager_same_workspace FOREIGN KEY (workspace_id, manager_id)
        REFERENCES workspace_members(workspace_id, user_id),
    ADD CONSTRAINT employee_manager_not_self CHECK (manager_id IS NULL OR manager_id <> user_id);

CREATE INDEX employee_manager_lookup ON workspace_members(workspace_id, manager_id) WHERE manager_id IS NOT NULL;
CREATE INDEX employee_office_location ON workspace_members(workspace_id, lower(office_location)) WHERE office_location IS NOT NULL;

-- Serialize reporting-line changes within a workspace, including operator imports.
CREATE FUNCTION employee_reporting_line_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.manager_id IS NULL THEN
        RETURN NEW;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.workspace_id::text, 223405));
    IF EXISTS (
        WITH RECURSIVE managers(id) AS (
            SELECT NEW.manager_id
            UNION
            SELECT m.manager_id FROM workspace_members m JOIN managers a ON m.user_id = a.id
            WHERE m.workspace_id = NEW.workspace_id AND m.manager_id IS NOT NULL
        ) SELECT 1 FROM managers WHERE id = NEW.user_id
    ) THEN
        RAISE EXCEPTION 'Reporting relationship would create a cycle' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER employee_reporting_line BEFORE INSERT OR UPDATE OF manager_id ON workspace_members
    FOR EACH ROW EXECUTE FUNCTION employee_reporting_line_check();
