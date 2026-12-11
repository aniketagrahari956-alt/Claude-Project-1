import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  COOKIE_SECURE: bool.default(false),
  STORAGE_DRIVER: z.enum(['local']).default('local'),
  STORAGE_DIR: z.string().default('./storage'),
  MAX_UPLOAD_MB: z.coerce.number().min(1).max(500).default(50),
  SENSOR_SIMULATOR_ENABLED: bool.default(true),
  SENSOR_SIMULATOR_TICK_MS: z.coerce.number().int().min(250).default(2000),
  READING_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),
  /** credential attempts per IP per 15 min (raise only for automated test environments) */
  AUTH_RATE_LIMIT: z.coerce.number().int().min(1).max(10000).default(20),
  MAX_ACTIVE_SIMULATIONS: z.coerce.number().int().min(1).max(100).default(8),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** number of reverse proxies in front of the API (for client IP / rate limiting) */
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
});

export type Config = z.infer<typeof schema>;

function load(): Config {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${msg}`);
  }
  const cfg = parsed.data;
  if (cfg.NODE_ENV === 'production' && /change-me/.test(cfg.JWT_SECRET)) {
    throw new Error('JWT_SECRET must be changed from the template value in production');
  }
  return cfg;
}

export const config = load();
export const corsOrigins = config.CORS_ORIGINS.split(',')
  .map((s) => s.trim())
  .filter(Boolean);
