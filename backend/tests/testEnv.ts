export const testEnv: Record<string, string> = {
  NODE_ENV: 'test',
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://herb:herbpass@localhost:5432/herbarium_test',
  JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-123456',
  LOCKOUT_MAX_ATTEMPTS: '3',
  LOCKOUT_MINUTES: '15',
  RATE_LIMIT_ENABLED: 'false',
  STORAGE_DIR: '/tmp/herbarium-test-storage',
  MAX_UPLOAD_MB: '1',
  EXTERNAL_TIMEOUT_MS: '300',
  PUBLIC_BASE_URL: 'https://herbarium.test',
  CORS_ORIGINS: 'http://localhost:5173',
};
