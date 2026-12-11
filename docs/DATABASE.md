# Database

PostgreSQL 16 + PostGIS 3, accessed through Prisma 6 (`apps/api/prisma/schema.prisma`)
plus raw SQL for spatial queries. Migrations live in `apps/api/prisma/migrations`
and are applied with `prisma migrate deploy` (the API container does this on start).

| Migration | Contents |
|---|---|
| `20261210000000_init` | PostGIS extension, all tables, enums, foreign keys, b-tree indexes |
| `20261210000100_spatial_and_constraints` | GiST index on `GeoFeature.geom`; CHECK constraints; append-only audit-log trigger |
| `20261210000200_alert_kind` | `Alert.kind` column (threshold / offline / online / system) for de-duplication |

## Entities

```
User ─┬─ Session (refresh tokens, hashed, rotation families)
      ├─ OrgMember ── Organization ── Project ─┬─ ProjectMember
      │                                        ├─ Asset (glTF / textures; bytes in object storage)
      │                                        └─ Environment ─┬─ SceneObject ── Building (1:1)
      │                                                        ├─ GeoLayer ── GeoFeature (geometry 4326)
      │                                                        ├─ Sensor ─┬─ SensorReading
      │                                                        │          └─ Alert
      │                                                        └─ SimulationConfig ── SimulationRun ── SimulationMetric
      └─ AuditLog (append-only; user/project/org nullable after deletion)
```

* **Project** belongs to an organization and has an owner (`onDelete: Restrict`
  on the owner, so a user who owns projects cannot be deleted silently).
* **Environment** is a scene with a geographic origin (`originLat/originLon`)
  and JSON settings (time of day, fog, terrain). Scene coordinates are metres
  in a local tangent plane around that origin.
* **SceneObject**: one row per object with type, transform (`pos*`, `rot*`,
  `scale*`), layer, colour, visibility, lock, `geometry` JSON (roads/zones,
  world coordinates), `properties` JSON (user attributes and, for imported
  objects, the source GIS properties), optional `assetId` (glTF). Buildings have a 1:1 `Building` row
  (footprint relative to the object position, height, floors, usage, roof).
* **GeoLayer / GeoFeature**: imported GIS data. Vector features are stored in
  WGS84 `geometry(Geometry, 4326)` with properties JSON; elevation grids are
  stored on the layer (`raster` JSON, omitted from list queries).
* **Sensor**: type, source (`SIMULATED` | `EXTERNAL`), status, unit,
  thresholds, interval, position, optional link to a scene object, simulated
  signal config, `apiKeyHash` (SHA-256) for external devices.
* **SensorReading**: `(sensorId, ts, value)`; raw rows are purged after
  `READING_RETENTION_DAYS`. Bucketed history is computed with `date_bin`.
* **SimulationConfig / Run / Metric**: parameters (JSON, validated), run status
  and summary, time series of metrics (`key`, `simTime`, `value`).
* **AuditLog**: `action`, `entityType`, `entityId`, `metadata`, `ip`, actor and scope.

## Indexes

| Table | Index | Serves |
|---|---|---|
| SceneObject | `(environmentId, posX, posZ)` | bbox / chunk streaming |
| SceneObject | `(environmentId, type)`, `(environmentId, layer)`, `(assetId)` | filters, asset deletion |
| GeoFeature | GiST `(geom)`, `(layerId)` | map bbox queries, nearby search |
| SensorReading | `(sensorId, ts DESC)` | latest value, history ranges |
| Alert | `(environmentId, createdAt DESC)`, `(sensorId, createdAt DESC)` | alert lists |
| SimulationRun | `(configId, startedAt DESC)`, `(status)` | history, crash recovery |
| SimulationMetric | `(runId, key, simTime)` | charting, export |
| AuditLog | `(projectId, createdAt DESC)`, `(userId, …)`, `(orgId, …)`, `(createdAt DESC)` | audit views |
| Session | `tokenHash` unique, `(userId)`, `(familyId)` | refresh, revocation |
| Project / Members / Environment / Sensor / Asset | foreign-key indexes | access checks, listings |

Unique constraints: `User.email`, `Organization.slug`, `Session.tokenHash`,
`Sensor.apiKeyHash`, `Asset.storageKey`, composite member keys.

## Integrity and access control at the database level

* Foreign keys cascade from project → environment → scene/sensors/simulations,
  so deleting a project removes all of its data; actor references use `SET NULL`.
* CHECK constraints (migration 2): latitude/longitude ranges, name lengths,
  positive scales and bounded positions, hex colours, positive floors/height,
  threshold ordering, external sensors must have a key hash, positive asset
  sizes, SRID 4326 for features, valid alert kinds.
* `AuditLog` rows cannot be modified (trigger `AuditLog_no_update`); only the
  FK nulling done by `ON DELETE SET NULL` is permitted.
* Authorisation is enforced in the API (every query is scoped by the caller's
  effective project role, resolved in `apps/api/src/modules/access.ts`). The
  database role used by the API should own only this schema; see
  docs/DEPLOYMENT.md. Postgres row-level security is not used (see
  KNOWN_LIMITATIONS.md).

## Operations

* Backups: `pg_dump -Fc` daily plus WAL archiving or a managed provider's PITR.
* Retention: the API purges `SensorReading` rows older than `READING_RETENTION_DAYS` hourly.
* Large scenes: 20 000-building benchmark in docs/TESTING_REPORT.md (400 m chunk query p95 under 10 ms).
