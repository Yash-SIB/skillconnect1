import type { Metadata } from "next";
import { MVPWorkspace } from "./mvp-workspace";

export const metadata: Metadata = { title: "Live workspace | SkillConnect" };

export default function WorkspacePage() {
  return <MVPWorkspace />;
}
