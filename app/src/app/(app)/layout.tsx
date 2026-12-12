import { AppShell } from "@/components/AppShell";
import { dataMode } from "@/lib/env";
import { currentUser } from "@/lib/supabase/server";

// All logged-in screens share the sidebar shell.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = dataMode === "live" ? await currentUser() : null;
  return <AppShell user={user?.email ? { email: user.email } : null}>{children}</AppShell>;
}
