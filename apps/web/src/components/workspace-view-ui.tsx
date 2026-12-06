import type { ComponentProps, ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import Alert02Icon from "@hugeicons/core-free-icons/Alert02Icon";
import RefreshIcon from "@hugeicons/core-free-icons/RefreshIcon";

export type WorkspaceIcon = ComponentProps<typeof HugeiconsIcon>["icon"];

export function WorkspaceAction({ icon, tone = "secondary", children, className, ...props }: ComponentProps<"button"> & {
  icon: WorkspaceIcon; tone?: "secondary" | "accent" | "primary" | "danger";
}) {
  return <button type="button" {...props} className={"workspace-action" + (className ? " " + className : "")} data-tone={tone}>
    <HugeiconsIcon icon={icon} size={17} aria-hidden />
    <span>{children}</span>
  </button>;
}

export function WorkspaceEmpty({ icon, title, children }: { icon: WorkspaceIcon; title: string; children?: ReactNode }) {
  return <div className="library-empty" role="status">
    <span className="library-state-icon"><HugeiconsIcon icon={icon} size={27} aria-hidden /></span>
    <h2>{title}</h2>
    {children && <p>{children}</p>}
  </div>;
}

export function WorkspaceLoading({ label }: { label: string }) {
  return <div className="library-skeleton" role="status" aria-label={label}>
    <i aria-hidden /><i aria-hidden /><i aria-hidden />
  </div>;
}

export function WorkspaceLoadError({ message, retry }: { message: string; retry: () => void }) {
  return <div className="library-load-error" role="alert">
    <HugeiconsIcon icon={Alert02Icon} size={21} aria-hidden />
    <p>{message}</p>
    <WorkspaceAction icon={RefreshIcon} onClick={retry}>Retry</WorkspaceAction>
  </div>;
}

