/**
 * Role-based access control model shared by the API (enforcement) and the
 * web client (UI affordances only — the client is never trusted).
 */

export const SYSTEM_ROLES = ['USER', 'ADMIN'] as const;
export type SystemRole = (typeof SYSTEM_ROLES)[number];

export const ORG_ROLES = ['OWNER', 'ADMIN', 'MEMBER'] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export const PROJECT_ROLES = ['OWNER', 'EDITOR', 'VIEWER'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export type ProjectAction =
  | 'project:read'
  | 'project:update'
  | 'project:delete'
  | 'project:manage_members'
  | 'environment:write'
  | 'scene:write'
  | 'gis:write'
  | 'sensor:write'
  | 'alert:acknowledge'
  | 'simulation:run'
  | 'simulation:configure'
  | 'asset:upload'
  | 'audit:read';

const PROJECT_MATRIX: Record<ProjectRole, ReadonlySet<ProjectAction>> = {
  VIEWER: new Set<ProjectAction>(['project:read']),
  EDITOR: new Set<ProjectAction>([
    'project:read',
    'project:update',
    'environment:write',
    'scene:write',
    'gis:write',
    'sensor:write',
    'alert:acknowledge',
    'simulation:run',
    'simulation:configure',
    'asset:upload',
  ]),
  OWNER: new Set<ProjectAction>([
    'project:read',
    'project:update',
    'project:delete',
    'project:manage_members',
    'environment:write',
    'scene:write',
    'gis:write',
    'sensor:write',
    'alert:acknowledge',
    'simulation:run',
    'simulation:configure',
    'asset:upload',
    'audit:read',
  ]),
};

export function projectRoleAllows(role: ProjectRole | null | undefined, action: ProjectAction): boolean {
  if (!role) return false;
  return PROJECT_MATRIX[role].has(action);
}

const ROLE_RANK: Record<ProjectRole, number> = { VIEWER: 1, EDITOR: 2, OWNER: 3 };

/** Returns the stronger of two project roles (used when org admins inherit access). */
export function maxProjectRole(a: ProjectRole | null, b: ProjectRole | null): ProjectRole | null {
  if (!a) return b;
  if (!b) return a;
  return ROLE_RANK[a] >= ROLE_RANK[b] ? a : b;
}

/**
 * Effective project role for a user:
 *  - explicit project membership
 *  - organization OWNER/ADMIN inherit OWNER on all org projects
 *  - organization MEMBER inherits VIEWER on org projects
 *  - system ADMIN inherits OWNER (platform administration)
 */
export function effectiveProjectRole(input: {
  systemRole: SystemRole;
  orgRole: OrgRole | null;
  projectRole: ProjectRole | null;
}): ProjectRole | null {
  let role: ProjectRole | null = input.projectRole;
  if (input.orgRole === 'OWNER' || input.orgRole === 'ADMIN') role = maxProjectRole(role, 'OWNER');
  else if (input.orgRole === 'MEMBER') role = maxProjectRole(role, 'VIEWER');
  if (input.systemRole === 'ADMIN') role = maxProjectRole(role, 'OWNER');
  return role;
}
