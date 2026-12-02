import type { RoleCode } from '@herbarium/shared';

export interface AuthContext {
  userId: string;
  sessionFamilyId: string;
  email: string;
  fullName: string;
  institutionId: string | null;
  roles: RoleCode[];
  permissions: Set<string>;
  herbariumIds: string[];
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      auth?: AuthContext;
    }
  }
}
export {};
