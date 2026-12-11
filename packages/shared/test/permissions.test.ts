import { describe, expect, it } from 'vitest';
import { effectiveProjectRole, projectRoleAllows } from '../src/permissions';
import { createSceneObjectSchema, registerSchema, simulationParamsSchema } from '../src/schemas';
import { solarPosition, sunDirection } from '../src/solar';

describe('RBAC', () => {
  it('viewer can only read', () => {
    expect(projectRoleAllows('VIEWER', 'project:read')).toBe(true);
    expect(projectRoleAllows('VIEWER', 'scene:write')).toBe(false);
    expect(projectRoleAllows(null, 'project:read')).toBe(false);
  });
  it('editor cannot manage members or delete', () => {
    expect(projectRoleAllows('EDITOR', 'scene:write')).toBe(true);
    expect(projectRoleAllows('EDITOR', 'project:manage_members')).toBe(false);
    expect(projectRoleAllows('EDITOR', 'project:delete')).toBe(false);
  });
  it('effective role inheritance', () => {
    expect(effectiveProjectRole({ systemRole: 'USER', orgRole: null, projectRole: null })).toBeNull();
    expect(effectiveProjectRole({ systemRole: 'USER', orgRole: 'MEMBER', projectRole: null })).toBe('VIEWER');
    expect(effectiveProjectRole({ systemRole: 'USER', orgRole: 'MEMBER', projectRole: 'EDITOR' })).toBe('EDITOR');
    expect(effectiveProjectRole({ systemRole: 'USER', orgRole: 'ADMIN', projectRole: 'VIEWER' })).toBe('OWNER');
    expect(effectiveProjectRole({ systemRole: 'ADMIN', orgRole: null, projectRole: null })).toBe('OWNER');
  });
});

describe('schemas', () => {
  it('password policy', () => {
    expect(registerSchema.safeParse({ email: 'A@B.co', name: 'x', password: 'short1' }).success).toBe(false);
    const ok = registerSchema.parse({ email: 'A@B.co', name: 'x', password: 'longenough123' });
    expect(ok.email).toBe('a@b.co');
  });
  it('road requires centreline', () => {
    expect(createSceneObjectSchema.safeParse({ type: 'ROAD', name: 'r' }).success).toBe(false);
    expect(
      createSceneObjectSchema.safeParse({ type: 'ROAD', name: 'r', geometry: [{ x: 0, z: 0 }, { x: 1, z: 0 }] }).success,
    ).toBe(true);
  });
  it('rejects NaN / huge coordinates', () => {
    expect(createSceneObjectSchema.safeParse({ type: 'TREE', name: 't', position: [NaN, 0, 0] }).success).toBe(false);
    expect(createSceneObjectSchema.safeParse({ type: 'TREE', name: 't', position: [1e9, 0, 0] }).success).toBe(false);
  });
  it('simulation defaults', () => {
    const p = simulationParamsSchema.parse({});
    expect(p.traffic.desiredTimeHeadway).toBe(1.5);
    expect(p.dt).toBe(0.1);
  });
});

describe('solar position', () => {
  it('sun is high at noon on summer solstice at 40N and below horizon at midnight', () => {
    const noon = solarPosition(40, 172, 12);
    expect(noon.elevation).toBeGreaterThan(72);
    expect(noon.elevation).toBeLessThan(74);
    expect(solarPosition(40, 172, 0).elevation).toBeLessThan(0);
  });
  it('morning sun is in the east (+X)', () => {
    const d = sunDirection(solarPosition(40, 80, 8));
    expect(d[0]).toBeGreaterThan(0);
  });
});

describe('patch schemas', () => {
  it('do not inject defaults for omitted fields (zod 4 partial pitfall)', async () => {
    const { updateSceneObjectSchema, updateSensorSchema, updateProjectSchema, updateSimulationConfigSchema } = await import('../src/schemas');
    expect(updateSceneObjectSchema.parse({ name: 'x' })).toEqual({ name: 'x' });
    expect(updateSceneObjectSchema.parse({ building: { height: 30 } })).toEqual({ building: { height: 30 } });
    expect(updateSensorSchema.parse({ name: 's' })).toEqual({ name: 's' });
    expect(updateProjectSchema.parse({ name: 'p' })).toEqual({ name: 'p' });
    expect(updateSimulationConfigSchema.parse({ name: 'n' })).toEqual({ name: 'n' });
    expect(updateSceneObjectSchema.parse({ color: null })).toEqual({ color: null });
    expect(updateSceneObjectSchema.safeParse({ scale: [0, 1, 1] }).success).toBe(false);
  });
});
