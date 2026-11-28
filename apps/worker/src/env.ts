export interface WorkerEnv {
  DB: D1Database;
  ASSETS: Fetcher;
  R2_MEDIA?: R2Bucket;
  APP_ORIGIN: string;
  MEDIA_PUBLIC_BASE_URL?: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REDIRECT_URI: string;
  SESSION_PEPPER: string;
  SESSION_TTL_SECONDS: string;
  SESSION_SLIDE_THRESHOLD_SECONDS: string;
}

export interface RequestContextOptions {
  nowMs?: number;
  fetchImpl?: typeof fetch;
}
