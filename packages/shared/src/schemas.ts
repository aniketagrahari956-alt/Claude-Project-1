import { z } from 'zod';
import { ORG_ROLES, PROJECT_ROLES } from './permissions';

/* ----------------------------------------------------------------------------
 * Enumerations (mirrors the Prisma enums)
 * ------------------------------------------------------------------------- */

export const PROJECT_KINDS = [
  'CITY',
  'BUILDING',
  'CAMPUS',
  'INDUSTRIAL',
  'TRANSPORT',
  'COMMERCIAL',
  'INFRASTRUCTURE',
] as const;
export type ProjectKind = (typeof PROJECT_KINDS)[number];

export const OBJECT_TYPES = ['BUILDING', 'ROAD', 'TREE', 'SENSOR', 'PROP', 'MODEL', 'MARKER', 'ZONE'] as const;
export type ObjectType = (typeof OBJECT_TYPES)[number];

export const SENSOR_TYPES = [
  'TEMPERATURE',
  'HUMIDITY',
  'AIR_QUALITY',
  'NOISE',
  'TRAFFIC_COUNTER',
  'OCCUPANCY',
  'ENERGY',
  'VIBRATION',
] as const;
export type SensorType = (typeof SENSOR_TYPES)[number];

export const SENSOR_UNITS: Record<SensorType, string> = {
  TEMPERATURE: '°C',
  HUMIDITY: '%RH',
  AIR_QUALITY: 'µg/m³ PM2.5',
  NOISE: 'dB(A)',
  TRAFFIC_COUNTER: 'veh/min',
  OCCUPANCY: 'persons',
  ENERGY: 'kW',
  VIBRATION: 'mm/s',
};

export const SENSOR_STATUSES = ['ONLINE', 'OFFLINE', 'DEGRADED', 'MAINTENANCE'] as const;
export type SensorStatus = (typeof SENSOR_STATUSES)[number];

export const SENSOR_SOURCES = ['SIMULATED', 'EXTERNAL'] as const;
export type SensorSource = (typeof SENSOR_SOURCES)[number];

export const ALERT_SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

export const SIMULATION_KINDS = ['TRAFFIC', 'PEDESTRIAN', 'ENVIRONMENT', 'COMBINED'] as const;
export type SimulationKind = (typeof SIMULATION_KINDS)[number];

/* ----------------------------------------------------------------------------
 * Primitives
 * ------------------------------------------------------------------------- */

const finite = () => z.number().finite();
export const idSchema = z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/, 'Invalid id');
export const latSchema = finite().min(-90).max(90);
export const lonSchema = finite().min(-180).max(180);
/** Scene coordinates are bounded to +/- 50 km from origin. */
const coord = () => finite().min(-50_000).max(50_000);
export const vec3Schema = z.tuple([coord(), coord(), coord()]);
export const pointXZSchema = z.object({ x: coord(), z: coord() });
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected #RRGGBB');
const name = (max = 120) => z.string().trim().min(1).max(max);
const jsonRecord = z.record(z.string().max(64), z.unknown());


/**
 * Builds a PATCH schema from a create schema: every field optional, and —
 * crucially — with defaults removed (recursively for nested objects). In
 * Zod 4, `.partial()` still applies `.default()` values, which would make a
 * partial update silently reset omitted fields to their defaults.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function patchOf<T extends z.ZodObject<any>>(schema: T): z.ZodObject<{ [K in keyof T['shape']]: z.ZodOptional<z.ZodType<z.output<T['shape'][K]>, z.input<T['shape'][K]>>> }> {
  const shape: Record<string, z.ZodType> = {};
  for (const [k, field] of Object.entries(schema.shape as Record<string, z.ZodType>)) {
    shape[k] = stripDefaults(field).optional();
  }
  return z.object(shape) as never;
}

function stripDefaults(f: z.ZodType): z.ZodType {
  let cur: z.ZodType = f;
  let nullable = false;
  for (;;) {
    if (cur instanceof z.ZodDefault || cur instanceof z.ZodPrefault || cur instanceof z.ZodOptional) cur = cur.unwrap() as z.ZodType;
    else if (cur instanceof z.ZodNullable) {
      nullable = true;
      cur = cur.unwrap() as z.ZodType;
    } else break;
  }
  if (cur instanceof z.ZodObject) cur = patchOf(cur);
  return nullable ? cur.nullable() : cur;
}

/* ----------------------------------------------------------------------------
 * Auth
 * ------------------------------------------------------------------------- */

export const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(200)
  .refine((p) => /[a-zA-Z]/.test(p) && /[0-9]/.test(p), 'Password must contain letters and numbers');

export const registerSchema = z.object({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  name: name(80),
  password: passwordSchema,
  organizationName: name(80).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const updateProfileSchema = z.object({
  name: name(80).optional(),
  currentPassword: z.string().max(200).optional(),
  newPassword: passwordSchema.optional(),
});

/* ----------------------------------------------------------------------------
 * Organizations & projects
 * ------------------------------------------------------------------------- */

export const createOrgSchema = z.object({ name: name(80) });
export const addOrgMemberSchema = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  role: z.enum(ORG_ROLES).default('MEMBER'),
});

export const createProjectSchema = z.object({
  organizationId: idSchema,
  name: name(),
  description: z.string().max(2000).default(''),
  kind: z.enum(PROJECT_KINDS).default('CITY'),
  latitude: latSchema,
  longitude: lonSchema,
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = patchOf(createProjectSchema.omit({ organizationId: true })).extend({
  archived: z.boolean().optional(),
});

export const addProjectMemberSchema = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  role: z.enum(PROJECT_ROLES),
});
export const updateProjectMemberSchema = z.object({ role: z.enum(PROJECT_ROLES) });

/* ----------------------------------------------------------------------------
 * Environments
 * ------------------------------------------------------------------------- */

export const terrainSchema = z.object({
  mode: z.enum(['flat', 'procedural', 'grid']).default('flat'),
  size: finite().min(50).max(20_000).default(1000),
  /** procedural */
  seed: z.number().int().min(0).max(2 ** 31).default(1),
  amplitude: finite().min(0).max(500).default(0),
  /** grid: row-major heights (from ESRI ASCII grid import), cols x rows */
  gridLayerId: idSchema.optional(),
  color: hexColor.default('#3d4f3a'),
});
export type TerrainSettings = z.infer<typeof terrainSchema>;

export const lightingSchema = z.object({
  /** local solar hour 0-24 used for the sun position in the editor */
  timeOfDay: finite().min(0).max(24).default(14),
  dayOfYear: z.number().int().min(1).max(366).default(172),
  fogDensity: finite().min(0).max(0.02).default(0.0008),
  shadows: z.boolean().default(true),
});
export type LightingSettings = z.infer<typeof lightingSchema>;

export const createEnvironmentSchema = z.object({
  name: name(),
  description: z.string().max(2000).default(''),
  originLat: latSchema,
  originLon: lonSchema,
  terrain: terrainSchema.prefault({}),
  lighting: lightingSchema.prefault({}),
});
export const updateEnvironmentSchema = z.object({
  name: name().optional(),
  description: z.string().max(2000).optional(),
  originLat: latSchema.optional(),
  originLon: lonSchema.optional(),
  terrain: terrainSchema.optional(),
  lighting: lightingSchema.optional(),
});

/* ----------------------------------------------------------------------------
 * Scene objects
 * ------------------------------------------------------------------------- */

export const buildingDetailSchema = z.object({
  floors: z.number().int().min(1).max(200).default(4),
  height: finite().min(1).max(1000).default(14),
  footprint: z.array(pointXZSchema).min(3).max(500).optional(),
  usage: z.string().max(40).default('mixed'),
  yearBuilt: z.number().int().min(1000).max(2200).optional(),
  occupancyCapacity: z.number().int().min(0).max(1_000_000).optional(),
});
export type BuildingDetail = z.infer<typeof buildingDetailSchema>;

export const sceneObjectBase = z.object({
  type: z.enum(OBJECT_TYPES),
  name: name(),
  layer: z.string().trim().min(1).max(60).default('default'),
  position: vec3Schema.default([0, 0, 0]),
  rotation: z.tuple([finite(), finite(), finite()]).default([0, 0, 0]),
  scale: z
    .tuple([finite().min(0.01).max(1000), finite().min(0.01).max(1000), finite().min(0.01).max(1000)])
    .default([1, 1, 1]),
  color: hexColor.nullable().optional(),
  /** ROAD: centreline; ZONE: polygon. Local coordinates relative to world origin (not object position). */
  geometry: z.array(pointXZSchema).max(2000).nullable().optional(),
  properties: jsonRecord.default({}),
  assetId: idSchema.nullable().optional(),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false),
  building: buildingDetailSchema.optional(),
});

export const createSceneObjectSchema = sceneObjectBase.superRefine((o, ctx) => {
  if (o.type === 'ROAD' && (!o.geometry || o.geometry.length < 2)) {
    ctx.addIssue({ code: 'custom', message: 'Roads require at least 2 centreline points', path: ['geometry'] });
  }
  if (o.type === 'ZONE' && (!o.geometry || o.geometry.length < 3)) {
    ctx.addIssue({ code: 'custom', message: 'Zones require a polygon of at least 3 points', path: ['geometry'] });
  }
  if (o.type === 'MODEL' && !o.assetId) {
    ctx.addIssue({ code: 'custom', message: 'Model objects require an uploaded asset', path: ['assetId'] });
  }
});
export type CreateSceneObjectInput = z.input<typeof createSceneObjectSchema>;

export const updateSceneObjectSchema = patchOf(sceneObjectBase.omit({ type: true }));

/** Batch save from the editor: creates (with client temp ids), updates and deletes in one transaction. */
export const sceneBatchSchema = z.object({
  create: z
    .array(z.object({ tempId: z.string().max(64), data: createSceneObjectSchema }))
    .max(2000)
    .default([]),
  update: z.array(z.object({ id: idSchema, data: updateSceneObjectSchema })).max(2000).default([]),
  delete: z.array(idSchema).max(2000).default([]),
});
export type SceneBatchInput = z.input<typeof sceneBatchSchema>;

export const objectQuerySchema = z.object({
  minX: z.coerce.number().finite().optional(),
  minZ: z.coerce.number().finite().optional(),
  maxX: z.coerce.number().finite().optional(),
  maxZ: z.coerce.number().finite().optional(),
  type: z.enum(OBJECT_TYPES).optional(),
  layer: z.string().max(60).optional(),
  cursor: idSchema.optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(2000),
});

/* ----------------------------------------------------------------------------
 * Sensors & monitoring
 * ------------------------------------------------------------------------- */

export const simulatedSensorConfigSchema = z.object({
  /** baseline value; daily cycle amplitude; gaussian noise sigma */
  baseline: finite().optional(),
  amplitude: finite().min(0).optional(),
  noise: finite().min(0).optional(),
  /** probability per reading of a transient fault spike */
  faultProbability: finite().min(0).max(1).default(0.002),
  /** probability per tick of dropping offline */
  dropoutProbability: finite().min(0).max(1).default(0.0005),
});

export const createSensorSchema = z.object({
  name: name(),
  type: z.enum(SENSOR_TYPES),
  source: z.enum(SENSOR_SOURCES).default('SIMULATED'),
  position: vec3Schema.default([0, 2, 0]),
  objectId: idSchema.nullable().optional(),
  thresholdLow: finite().nullable().optional(),
  thresholdHigh: finite().nullable().optional(),
  intervalSeconds: z.number().int().min(1).max(3600).default(10),
  config: simulatedSensorConfigSchema.prefault({}),
});
export const updateSensorSchema = patchOf(createSensorSchema.omit({ type: true, source: true })).extend({
  status: z.enum(SENSOR_STATUSES).optional(),
});

export const readingsQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  /** downsampling bucket in seconds; 0 = raw */
  bucket: z.coerce.number().int().min(0).max(86400).default(0),
  limit: z.coerce.number().int().min(1).max(10000).default(2000),
});

export const ingestReadingsSchema = z.object({
  readings: z
    .array(
      z.object({
        value: finite(),
        ts: z.coerce.date().optional(),
      }),
    )
    .min(1)
    .max(1000),
});

/* ----------------------------------------------------------------------------
 * Simulation
 * ------------------------------------------------------------------------- */

export const trafficParamsSchema = z.object({
  enabled: z.boolean().default(true),
  /** vehicles spawned per minute across the network */
  spawnRatePerMin: finite().min(0).max(2000).default(30),
  maxVehicles: z.number().int().min(0).max(5000).default(300),
  /** IDM parameters */
  desiredTimeHeadway: finite().min(0.5).max(4).default(1.5),
  maxAcceleration: finite().min(0.3).max(5).default(1.4),
  comfortableDecel: finite().min(0.5).max(6).default(2.0),
  minGap: finite().min(0.5).max(10).default(2.0),
  defaultSpeedLimitKmh: finite().min(5).max(140).default(50),
});

export const pedestrianParamsSchema = z.object({
  enabled: z.boolean().default(true),
  count: z.number().int().min(0).max(5000).default(200),
  desiredSpeed: finite().min(0.3).max(3).default(1.34),
  /** half-size of the square walking area (m) when no zones exist */
  areaHalfSize: finite().min(10).max(5000).default(150),
  densityCellSize: finite().min(1).max(50).default(5),
});

export const environmentParamsSchema = z.object({
  enabled: z.boolean().default(true),
  /** mean daily temperature and diurnal swing (°C) */
  meanTemperature: finite().min(-50).max(50).default(18),
  diurnalRange: finite().min(0).max(30).default(9),
  meanRelativeHumidity: finite().min(1).max(100).default(60),
  windSpeed: finite().min(0).max(40).default(3),
  windDirectionDeg: finite().min(0).max(360).default(240),
  /** PM2.5 emission per vehicle per second (µg), simplified emission factor */
  emissionPerVehicle: finite().min(0).max(1e6).default(1500),
  pollutionCellSize: finite().min(5).max(200).default(20),
  dayOfYear: z.number().int().min(1).max(366).default(172),
});

export const simulationParamsSchema = z.object({
  seed: z.number().int().min(0).max(2 ** 31).default(42),
  /** simulated seconds per real second */
  timeScale: finite().min(0.1).max(600).default(1),
  /** fixed integration step (s) */
  dt: finite().min(0.02).max(1).default(0.1),
  /** simulated start time of day (hours) */
  startHour: finite().min(0).max(24).default(8),
  /** stop automatically after this many simulated seconds (0 = unlimited) */
  durationSeconds: finite().min(0).max(30 * 86400).default(3600),
  traffic: trafficParamsSchema.prefault({}),
  pedestrian: pedestrianParamsSchema.prefault({}),
  environment: environmentParamsSchema.prefault({}),
});
export type SimulationParams = z.infer<typeof simulationParamsSchema>;
export type SimulationParamsInput = z.input<typeof simulationParamsSchema>;

export const createSimulationConfigSchema = z.object({
  name: name(),
  kind: z.enum(SIMULATION_KINDS).default('COMBINED'),
  params: simulationParamsSchema.prefault({}),
});
export const updateSimulationConfigSchema = patchOf(createSimulationConfigSchema);

export const simulationControlSchema = z.object({
  action: z.enum(['pause', 'resume', 'stop', 'speed']),
  timeScale: finite().min(0.1).max(600).optional(),
});

/* ----------------------------------------------------------------------------
 * GIS
 * ------------------------------------------------------------------------- */

export const geoImportOptionsSchema = z.object({
  layerName: name().optional(),
  /** convert features to scene objects in addition to storing the layer */
  createSceneObjects: z.boolean().default(true),
  defaultBuildingHeight: finite().min(1).max(500).default(12),
  metersPerFloor: finite().min(2).max(10).default(3.2),
});
export type GeoImportOptions = z.infer<typeof geoImportOptionsSchema>;

export const featureQuerySchema = z.object({
  west: z.coerce.number().min(-180).max(180),
  south: z.coerce.number().min(-90).max(90),
  east: z.coerce.number().min(-180).max(180),
  north: z.coerce.number().min(-90).max(90),
  limit: z.coerce.number().int().min(1).max(10000).default(5000),
});

export const updateLayerSchema = z.object({
  name: name().optional(),
  visible: z.boolean().optional(),
  style: z
    .object({
      color: hexColor.optional(),
      opacity: finite().min(0).max(1).optional(),
      extrude: z.boolean().optional(),
    })
    .optional(),
});

/* ----------------------------------------------------------------------------
 * Misc
 * ------------------------------------------------------------------------- */

export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
