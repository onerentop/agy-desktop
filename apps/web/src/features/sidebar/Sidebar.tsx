import { useAppStore } from "../../stores/appStore.ts";
import { CollapsedSidebar } from "./CollapsedSidebar.tsx";
import { ExpandedSidebar } from "./ExpandedSidebar.tsx";

export function Sidebar() {
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  return sidebarCollapsed ? <CollapsedSidebar /> : <ExpandedSidebar />;
}
