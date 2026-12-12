import { createClient } from "@supabase/supabase-js";
import { env } from "../env";

/**
 * Service client (secret key, bypasses RLS). Server only, never imported by client code.
 * Used for one thing: signing clip URLs for magic-link visitors, after get_review()
 * has proven the token is valid for that clip. Optional: without SUPABASE_SECRET_KEY
 * the magic-link page shows the clip card without video.
 */
export function supabaseAdmin() {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!env.supabaseUrl || !key) return null;
  return createClient(env.supabaseUrl, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
