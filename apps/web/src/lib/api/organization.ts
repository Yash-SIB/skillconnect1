import type { ApiMember } from "./models.ts";

export type EmployeeReference = { id: string; display_name: string };
export type DirectoryOrganization = { designation: string; office_location: string; manager: EmployeeReference | null };
export type EmployeeOrganization = DirectoryOrganization & { employment_joined_on: string };
export type DirectoryEmployee = ApiMember & { organization: DirectoryOrganization };
export type DepartmentOption = { id: string; name: string };
export type DirectoryPage = { employees: DirectoryEmployee[]; departments: DepartmentOption[]; locations: string[]; next_offset: number | null };
export type DirectoryFilters = { q: string; department_id: string; office_location: string; availability: string; offset: number };

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

export function isDirectoryOrganization(value: unknown): value is DirectoryOrganization {
  return record(value) && typeof value.designation === "string" && typeof value.office_location === "string" &&
    (value.manager === null || (record(value.manager) && typeof value.manager.id === "string" && typeof value.manager.display_name === "string"));
}

export function isEmployeeOrganization(value: unknown): value is EmployeeOrganization {
  if (!isDirectoryOrganization(value) || !("employment_joined_on" in value)) return false;
  const date = value.employment_joined_on;
  return typeof date === "string" && (date === "" || (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))));
}

export function organizationFields(organization: DirectoryOrganization | EmployeeOrganization): [string, string][] {
  const fields: [string, string][] = [
    ["Designation", organization.designation], ["Office location", organization.office_location],
    ["Reporting manager", organization.manager?.display_name ?? ""],
  ];
  if ("employment_joined_on" in organization) fields.push(["Employment joining date", organization.employment_joined_on
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(Date.parse(organization.employment_joined_on)) : ""]);
  return fields;
}
