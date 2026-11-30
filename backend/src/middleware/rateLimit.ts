import rateLimit from 'express-rate-limit';
import { env } from '../config/env';

const make = (windowMs: number, limit: number) => rateLimit({
  windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  skip: () => !env.RATE_LIMIT_ENABLED,
  handler: (req, res) => {
    res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests, try again later', details: [], requestId: req.requestId } });
  },
});

export const globalLimiter = make(60_000, 300);
export const loginLimiter = make(15 * 60_000, 20);
export const publicLimiter = make(60_000, 60);
export const externalLimiter = make(60_000, 30);
