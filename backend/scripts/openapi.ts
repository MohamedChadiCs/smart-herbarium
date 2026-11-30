import type { RouteInfo } from '../src/utils/routeRegistry';

export function buildOpenApi(routeList: RouteInfo[]) {
  const routes = [...routeList].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes) {
    const oa = r.path.replace(/:([A-Za-z]+)/g, '{$1}');
    const params = [...oa.matchAll(/\{([A-Za-z]+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string', ...(m[1]!.toLowerCase().endsWith('id') ? { format: 'uuid' } : {}) } }));
    (paths[oa] ??= {})[r.method.toLowerCase()] = {
      tags: [oa.split('/')[3] ?? 'root'], operationId: `${r.method.toLowerCase()}_${oa.replace(/[^A-Za-z0-9]+/g, '_')}`,
      parameters: params, security: r.public ? [] : [{ bearerAuth: [] }], 'x-required-permissions': r.permissions,
      responses: { '2XX': { description: 'Success. Body shape is defined by the route handler and its Zod schema.' }, default: { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } },
    };
  }
  return {
    openapi: '3.0.3', info: { title: 'Smart Herbarium API', version: '0.1.0', description: 'Route inventory generated from the running application. Request and response body schemas are NOT included: they live in the shared Zod schemas (shared/src). Permissions listed under x-required-permissions are all required.' },
    servers: [{ url: '/' }], paths,
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } }, schemas: { Error: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: { type: 'array', items: {} }, requestId: { type: 'string' } } } } } } },
  };
}
