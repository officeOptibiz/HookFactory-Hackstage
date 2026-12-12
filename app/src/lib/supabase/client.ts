"use client";

import { createBrowserClient } from "@supabase/ssr";

export const STORAGE_BUCKET = "hookfactory-private";

let client: ReturnType<typeof createBrowserClient> | null = null;

/** Browser Supabase client (publishable key + the user's session cookie). */
export function supabaseBrowser() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null; // mock mode
  client ??= createBrowserClient(url, key);
  return client;
}
