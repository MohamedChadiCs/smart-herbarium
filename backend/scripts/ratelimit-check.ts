process.env.RATE_LIMIT_ENABLED = 'true';
import request from 'supertest';
const { buildApp } = await import('../src/app'); const { pool } = await import('../src/database/db');
const app = buildApp(); const codes: number[] = [];
for (let i = 0; i < 24; i++) codes.push((await request(app).post('/api/v1/auth/login').send({ email: 'nobody@example.org', password: 'wrong-password-123' })).status);
console.log('statuses:', codes.join(','), '| first 429 at attempt', codes.indexOf(429) + 1);
const pub = []; for (let i = 0; i < 65; i++) pub.push((await request(app).get('/api/v1/public/specimens/aaaaaaaaaaaaaaaa')).status);
console.log('public endpoint first 429 at request', pub.indexOf(429) + 1);
await pool.end();
