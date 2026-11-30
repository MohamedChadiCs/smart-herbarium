import pino from 'pino';
import { env } from './env';

export const logger = pino({
  level: env.NODE_ENV === 'test' && !process.env.DEBUG_LOG ? 'silent' : env.LOG_LEVEL,
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.password_hash', '*.token', '*.refreshToken', '*.accessToken'],
    censor: '[redacted]',
  },
});
