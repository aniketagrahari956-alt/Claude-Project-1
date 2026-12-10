/** Builds a simulation world from an environment's scene objects. */
import type { LocalXZ } from '@dt/shared';
import type { SimWorld } from '@dt/sim';
import { prisma } from '../db';

const isPts = (v: unknown): v is LocalXZ[] =>
  Array.isArray(v) && v.every((p) => p && typeof p === 'object' && Number.isFinite((p as LocalXZ).x) && Number.isFinite((p as LocalXZ).z));

function transformFootprint(fp: LocalXZ[], pos: [number, number], rotY: number, sx: number, sz: number): LocalXZ[] {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  // three.js Y rotation: x' = x cos + z sin ; z' = -x sin + z cos
  return fp.map((p) => {
    const x = p.x * sx;
    const z = p.z * sz;
    return { x: pos[0] + x * c + z * s, z: pos[1] - x * s + z * c };
  });
}

export async function buildSimWorld(environmentId: string): Promise<SimWorld> {
  const env = await prisma.environment.findUniqueOrThrow({ where: { id: environmentId } });
  const objs = await prisma.sceneObject.findMany({
    where: { environmentId, visible: true, type: { in: ['ROAD', 'BUILDING', 'ZONE', 'PROP', 'MODEL', 'MARKER'] } },
    include: { building: true },
  });
  const world: SimWorld = { roads: [], obstacles: [], zones: [], movers: [], originLat: env.originLat };
  for (const o of objs) {
    const props = (o.properties ?? {}) as Record<string, unknown>;
    if (o.type === 'ROAD' && isPts(o.geometry) && o.geometry.length >= 2) {
      world.roads.push({
        id: o.id,
        points: o.geometry,
        lanes: clampInt(props.lanes, 1, 8, 2),
        speedLimitKmh: clampNum(props.speedLimitKmh, 5, 140, 50),
        oneWay: props.oneWay === true,
      });
    } else if (o.type === 'BUILDING') {
      const fp = isPts(o.building?.footprint) && o.building!.footprint.length >= 3
        ? (o.building!.footprint as unknown as LocalXZ[])
        : [
            { x: -10, z: -10 },
            { x: 10, z: -10 },
            { x: 10, z: 10 },
            { x: -10, z: 10 },
          ];
      world.obstacles.push({ id: o.id, polygon: transformFootprint(fp, [o.posX, o.posZ], o.rotY, o.scaleX, o.scaleZ) });
    } else if (o.type === 'ZONE' && isPts(o.geometry) && o.geometry.length >= 3 && props.walkable !== false) {
      world.zones.push({ id: o.id, polygon: o.geometry });
    }
    // any object with a waypoint path moves during simulation
    if (isPts(props.path) && props.path.length >= 2) {
      world.movers.push({
        id: o.id,
        path: props.path,
        speed: clampNum(props.speed, 0.1, 100, 5),
        mode: props.pathMode === 'loop' ? 'loop' : 'pingpong',
      });
    }
  }
  return world;
}

function clampNum(v: unknown, min: number, max: number, dflt: number) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}
function clampInt(v: unknown, min: number, max: number, dflt: number) {
  return Math.round(clampNum(v, min, max, dflt));
}
