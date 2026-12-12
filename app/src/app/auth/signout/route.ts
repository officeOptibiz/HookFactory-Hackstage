import { relativeRedirect } from "@/lib/redirect";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST() {
  const sb = await supabaseServer();
  await sb.auth.signOut();
  const res = relativeRedirect("/", 303);
  res.cookies.delete("hf_seen");
  return res;
}
