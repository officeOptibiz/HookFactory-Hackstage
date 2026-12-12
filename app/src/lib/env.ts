/**
 * Server-side config. Names match /.env.example at the repo root.
 * Until Supabase is configured the app runs in "mock" mode and serves demo data,
 * so the frontend works on Railway before the backend exists.
 */
export const env = {
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  supabaseKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
  storageBucket: process.env.SUPABASE_BUCKET || "hookfactory-private",
  workerUrl: process.env.WORKER_URL ?? "",
  workerToken: process.env.WORKER_TOKEN ?? "",
  appBaseUrl: process.env.APP_BASE_URL ?? "",
  signedUrlTtl: Number(process.env.SIGNED_URL_TTL_SECONDS || 900),
  magicLinkTtlMinutes: Number(process.env.MAGIC_LINK_TTL_MINUTES || 60),
};

export type DataMode = "mock" | "live";
export const dataMode: DataMode = env.supabaseUrl && env.supabaseKey ? "live" : "mock";
