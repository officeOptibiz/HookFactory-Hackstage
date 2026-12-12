/**
 * Server-side config. Names match /.env.example at the repo root.
 * Until DATABASE_URL is set the API runs in "mock" mode and serves demo data,
 * so the frontend works on Railway before the backend exists.
 */
export const env = {
  databaseUrl: process.env.DATABASE_URL ?? "",
  workerUrl: process.env.WORKER_URL ?? "",
  workerToken: process.env.WORKER_TOKEN ?? "",
  appBaseUrl: process.env.APP_BASE_URL ?? "",
};

export type DataMode = "mock" | "live";
export const dataMode: DataMode = env.databaseUrl ? "live" : "mock";
