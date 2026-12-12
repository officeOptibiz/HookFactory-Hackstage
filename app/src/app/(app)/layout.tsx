import { AppShell } from "@/components/AppShell";

// All logged-in screens share the sidebar shell.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
