import type { IconName } from "@/components/icon";

export type WorkspaceTool = "home" | "saved" | "todo" | "reminder" | "directories" | "me" | "apps";
export type WorkspaceSection = "home" | "chat" | "work" | "people" | "me" | "more";

export const workspaceSections = [
  { id: "home", label: "Home", icon: "home", destination: "home" },
  { id: "chat", label: "Chat", icon: "chat", destination: undefined },
  { id: "work", label: "Work", icon: "book", destination: "saved" },
  { id: "people", label: "People", icon: "users", destination: "directories" },
  { id: "me", label: "Me", icon: "smile", destination: "me" },
  { id: "more", label: "More", icon: "grid", destination: "apps" },
] as const satisfies readonly { id: WorkspaceSection; label: string; icon: IconName; destination: WorkspaceTool | undefined }[];

export const toolSection: Record<WorkspaceTool, WorkspaceSection> = {
  home: "home", saved: "work", todo: "work", reminder: "work", directories: "people", me: "me", apps: "more",
};
