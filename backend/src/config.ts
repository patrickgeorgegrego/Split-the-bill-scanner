import path from 'node:path';

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: string;
  corsOrigins: string[] | '*';
  databasePath: string;
  maxUploadBytes: number;
  geminiApiKey: string | null;
  geminiModel: string;
}

function parseCorsOrigins(raw: string | undefined): string[] | '*' {
  if (!raw || raw.trim() === '' || raw.trim() === '*') {
    return '*';
  }
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const port = Number(process.env.PORT || 3001);
  const maxUploadMb = Number(process.env.MAX_UPLOAD_MB || 10);
  const dbPathRaw = process.env.DATABASE_PATH || './data/splitsnap.db';
  const databasePath =
    dbPathRaw === ':memory:' ? ':memory:' : path.resolve(process.cwd(), dbPathRaw);

  return {
    port: Number.isFinite(port) && port > 0 ? port : 3001,
    host: process.env.HOST || '0.0.0.0',
    nodeEnv: process.env.NODE_ENV || 'development',
    corsOrigins: parseCorsOrigins(process.env.CORS_ORIGINS),
    databasePath,
    maxUploadBytes:
      (Number.isFinite(maxUploadMb) && maxUploadMb > 0 ? maxUploadMb : 10) * 1024 * 1024,
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || null,
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
    ...overrides,
  };
}
