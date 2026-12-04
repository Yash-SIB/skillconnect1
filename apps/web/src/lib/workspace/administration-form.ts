import type { AdminRole } from "../api/administration.ts";

export type RoleDraft = Pick<AdminRole, "revision" | "name" | "description" | "color" | "permissions"> & { rank: string };
export type AssignmentScope = "workspace" | "department" | "channel";

export function roleDraft(role?: AdminRole): RoleDraft {
  if (role) return { revision: role.revision, name: role.name, description: role.description, color: role.color,
    rank: String(role.rank), permissions: [...role.permissions] };
  return { revision: "", name: "", description: "", color: "#29BCE5", rank: "30", permissions: [] };
}

export function parseRank(value: string): number | undefined {
  if (!/^[0-9]+$/.test(value)) return;
  const rank = Number(value);
  if (rank >= 1 && rank <= 99) return rank;
}

export function normalizeRank(value: string) {
  const rank = parseRank(value);
  return rank === undefined ? value : String(rank);
}

export function assignmentScopes(role: Pick<AdminRole, "system" | "rank">): AssignmentScope[] {
  if (!role.system) return ["workspace", "department", "channel"];
  switch (role.rank) {
    case 100:
    case 10:
      return [];
    case 90:
      return ["workspace"];
    case 70:
      return ["department"];
    case 60:
      return ["department", "channel"];
    default:
      return ["workspace", "department", "channel"];
  }
}

export function roleDraftIsDirty(draft: RoleDraft, saved: RoleDraft) {
  return draft.name !== saved.name || draft.description !== saved.description ||
    draft.color.toLowerCase() !== saved.color.toLowerCase() || draft.rank !== saved.rank ||
    draft.permissions.length !== saved.permissions.length || draft.permissions.some(key => !saved.permissions.includes(key));
}

export function workspaceChildKey(kind: "conversation" | "administration", id = "") {
  return kind + ":" + id;
}
