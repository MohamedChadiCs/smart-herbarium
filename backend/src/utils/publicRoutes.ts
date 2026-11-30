/** Routes that are intentionally reachable without a bearer token. Everything else must authenticate. */
export const isPublicRoute = (method: string, path: string): boolean =>
  path.startsWith('/api/v1/public/') ||
  (method === 'GET' && path === '/api/v1/health') ||
  (method === 'POST' && ['/api/v1/auth/login', '/api/v1/auth/refresh', '/api/v1/auth/logout'].includes(path));

/**
 * Authenticated routes that deliberately carry NO permission check, with the reason. Adding a route to this list
 * is a security decision that must be reviewed: the route test fails for any unlisted authenticated route lacking a permission.
 */
export const AUTHENTICATED_WITHOUT_PERMISSION: Record<string, string> = {
  'GET /api/v1/auth/me': 'returns the caller\'s own profile',
  'GET /api/v1/notifications': 'own notifications only', 'GET /api/v1/notifications/unread-count': 'own notifications only',
  'POST /api/v1/notifications/read-all': 'own notifications only', 'GET /api/v1/notifications/preferences': 'own preferences only',
  'PUT /api/v1/notifications/preferences': 'own preferences only', 'POST /api/v1/notifications/:id/read': 'own notifications only',
  'GET /api/v1/observations/categories': 'reference data',
  'GET /api/v1/files/:id': 'authorised against the owning specimen, project or observation inside the handler',
};
