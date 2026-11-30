import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { buildOpenApi } from '../scripts/openapi';
import { AUTHENTICATED_WITHOUT_PERMISSION, isPublicRoute } from '../src/utils/publicRoutes';
import { enumerateRoutes } from '../src/utils/routeRegistry';
import { PERMISSIONS } from '@herbarium/shared';

const routes = enumerateRoutes(buildApp() as unknown as { router: object }, isPublicRoute);

describe('route security inventory', () => {
  it('finds the real route table', () => { expect(routes.length).toBeGreaterThan(120); });
  it('requires authentication on every route that is not explicitly public', () => {
    const open = routes.filter((r) => !r.public && !r.authenticated).map((r) => `${r.method} ${r.path}`);
    expect(open).toEqual([]);
  });
  it('requires a named permission on every authenticated route, except a reviewed allow-list', () => {
    const unguarded = routes.filter((r) => !r.public && r.permissions.length === 0).map((r) => `${r.method} ${r.path}`).sort();
    expect(unguarded).toEqual(Object.keys(AUTHENTICATED_WITHOUT_PERMISSION).sort());
  });
  it('keeps the public surface small and read-mostly', () => {
    const pub = routes.filter((r) => r.public).map((r) => `${r.method} ${r.path}`).sort();
    expect(pub).toEqual(['GET /api/v1/health', 'GET /api/v1/public/files/:id', 'GET /api/v1/public/specimens/:code', 'POST /api/v1/auth/login', 'POST /api/v1/auth/logout', 'POST /api/v1/auth/refresh']);
  });
  it('only references permissions that exist', () => {
    const known = new Set<string>(PERMISSIONS);
    expect(routes.flatMap((r) => r.permissions).filter((p) => !known.has(p))).toEqual([]);
  });
  it('never exposes destructive deletes of scientific records', () => {
    const deletes = routes.filter((r) => r.method === 'DELETE').map((r) => r.path).sort();
    expect(deletes).toEqual(['/api/v1/research/projects/:id/members/:userId', '/api/v1/research/projects/:id/specimens/:specimenId', '/api/v1/search/saved/:id']);
  });
  it('generates an OpenAPI document that mirrors the table', () => {
    const doc = buildOpenApi(routes); const ops = Object.values(doc.paths).flatMap((p) => Object.keys(p));
    expect(ops.length).toBe(routes.length);
    const spec = (doc.paths['/api/v1/specimens/{id}/archive'] as Record<string, { 'x-required-permissions': string[]; security: unknown[] }>).post!;
    expect(spec['x-required-permissions']).toEqual(['specimen:archive']); expect(spec.security).toEqual([{ bearerAuth: [] }]);
    expect((doc.paths['/api/v1/auth/login'] as Record<string, { security: unknown[] }>).post!.security).toEqual([]);
  });
});
