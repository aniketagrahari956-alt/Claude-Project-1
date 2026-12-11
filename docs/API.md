# API reference

Base path `/api`. JSON in and out unless stated. All request bodies and
query strings are validated with zod schemas from `packages/shared/src/schemas.ts`;
invalid input returns `400 { error, details }`.

## Conventions

* **Authentication**: `POST /api/auth/login` sets two HttpOnly cookies:
  `dt_access` (short-lived JWT) and `dt_refresh` (rotating refresh token,
  stored hashed, reuse detection revokes the whole session family).
  Browsers send them automatically; the web app calls `/auth/refresh` on 401.
* **CSRF**: state-changing requests must carry an `Origin` (or `Referer`)
  header matching `CORS_ORIGINS`; cookies are `SameSite=Lax`.
* **Authorization**: every project-scoped route resolves the caller's
  effective project role and checks an action from the RBAC matrix
  (`packages/shared/src/permissions.ts`):

  | Action | Viewer | Editor | Owner |
  |--------|:-:|:-:|:-:|
  | read project, scene, sensors, runs, analytics | ✓ | ✓ | ✓ |
  | edit scene / GIS / environments / sensors, run & configure simulations, upload assets, acknowledge alerts | | ✓ | ✓ |
  | delete project, manage members, transfer, read audit log | | | ✓ |

  Organization Owners/Admins inherit Owner on org projects, org Members
  inherit Viewer; platform `ADMIN` inherits Owner. Resources the caller cannot
  read return `404` (not `403`) so IDs cannot be probed. Archived projects
  are read-only.
* **Errors**: `{ "error": "message" }` with 400/401/403/404/409/413/429/500.
* **Pagination**: `limit` / `offset` (or `cursor` for scene objects).
* **Rate limits** (per client IP): 600 req/min overall; `AUTH_RATE_LIMIT`
  (default 20) credential attempts per 15 min; 30 uploads/min; 240 ingest
  requests/min.
* **Audit**: every mutation writes an append-only `AuditLog` row.

## Health

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | `{ status, db, time }`, no auth |

## Auth `/auth`

| Method | Path | Body / query | Notes |
|---|---|---|---|
| POST | `/register` | `{ email, password, name }` | password ≥ 10 chars with letters and digits; creates a personal org; first user becomes platform admin |
| POST | `/login` | `{ email, password }` | sets cookies |
| POST | `/refresh` | — | rotates refresh token |
| POST | `/logout` | — | revokes current session |
| GET | `/me` | — | user + system role |
| PATCH | `/me` | `{ name?, currentPassword?, newPassword? }` | password change revokes other sessions |
| GET | `/sessions` | — | active sessions |
| POST | `/sessions/revoke-all` | — | sign out everywhere |
| POST | `/ws-ticket` | — | `{ ticket }`: single-use, 60 s, for the WebSocket |

## Organizations `/orgs`

| Method | Path | Notes |
|---|---|---|
| GET | `/orgs` | `{ organizations: [{ …, role }] }` |
| POST | `/orgs` | `{ name }` |
| GET / PATCH | `/orgs/:orgId` | PATCH requires org Owner/Admin |
| POST | `/orgs/:orgId/members` | `{ email, role }` (user must exist) |
| PATCH / DELETE | `/orgs/:orgId/members/:userId` | role change / remove (or leave) |

## Projects `/projects` and environments

| Method | Path | Notes |
|---|---|---|
| GET | `/projects` | `?q=&kind=&archived=&limit=&offset=` |
| POST | `/projects` | `{ orgId, name, kind, description?, latitude, longitude }`; creates a default environment |
| GET / PATCH / DELETE | `/projects/:projectId` | PATCH incl. `archived` |
| GET / POST | `/projects/:projectId/members` | POST `{ email, role }` |
| PATCH / DELETE | `/projects/:projectId/members/:userId` | |
| POST | `/projects/:projectId/transfer` | `{ userId }`: new owner, must already be a member |
| GET | `/projects/:projectId/audit` | owner only |
| GET / POST | `/projects/:projectId/environments` | POST `{ name, originLat, originLon, settings? }` |
| GET / PATCH / DELETE | `/environments/:envId` | settings: time of day, date, fog, terrain (mode/size/amplitude/seed/colour) |

## Scene

| Method | Path | Notes |
|---|---|---|
| GET | `/environments/:envId/objects` | `?minX&minZ&maxX&maxZ` (bbox, metres), `type`, `layer`, `cursor`, `limit` ≤ 5000; `{ objects, nextCursor }` |
| GET | `/environments/:envId/objects/extent` | `{ count, minX, minZ, maxX, maxZ }` (decides full load vs. streaming) |
| POST | `/environments/:envId/objects` | one object (`type`: BUILDING, ROAD, ZONE, TREE, PROP, MODEL, MARKER …) |
| POST | `/environments/:envId/objects/batch` | `{ create: [{ tempId, …}], update: [{ id, …patch }], delete: [id] }` in one transaction; returns `idMap` |
| GET / PATCH / DELETE | `/objects/:id` | |

Buildings carry `building: { footprint: [[x,z]…] (relative), height, floors, usage, roofType }`;
roads and zones carry world-coordinate geometry in `geometry`.

## GIS

| Method | Path | Notes |
|---|---|---|
| POST | `/environments/:envId/gis/import` | multipart `file` (+ `createObjects`, `name`); `.geojson/.json`, `.csv` (lat/lon columns), `.asc` (ESRI ASCII grid, WGS84) |
| GET | `/environments/:envId/layers` | |
| GET | `/layers/:id/features` | `?west&south&east&north&limit`: GeoJSON FeatureCollection (PostGIS bbox, GiST index) |
| GET | `/environments/:envId/gis/nearby` | `?lat&lon&radius` (metres, ≤ 5000, geodesic `ST_DWithin`) |
| PATCH | `/layers/:id` | visibility, style, zoom range |
| DELETE | `/layers/:id` | `?removeObjects=true` also deletes generated scene objects |
| GET | `/environments/:envId/terrain` | `?res=9..257`: height grid (procedural or from elevation layer) |

## Assets

| Method | Path | Notes |
|---|---|---|
| GET / POST | `/projects/:projectId/assets` | POST multipart `file`: `.glb/.gltf/.png/.jpg/.webp`, ≤ `MAX_UPLOAD_MB`, content sniffed (magic bytes) |
| GET | `/assets/:id/file` | authorised download, `X-Content-Type-Options: nosniff`, attachment for non-images |
| DELETE | `/assets/:id` | |

## Sensors, readings, alerts

| Method | Path | Notes |
|---|---|---|
| GET / POST | `/environments/:envId/sensors` | POST `{ name, type, source: SIMULATED \| EXTERNAL, unit?, position, thresholds, intervalSeconds, objectId? }`; EXTERNAL returns a one-time `apiKey` |
| GET / PATCH / DELETE | `/sensors/:id` | PATCH incl. `status: MAINTENANCE` |
| POST | `/sensors/:id/rotate-key` | new one-time key |
| GET | `/sensors/:id/readings` | `?from&to&bucket` (seconds, 0 = raw) `&limit` → raw or `{ t, avg, min, max }` buckets |
| GET | `/environments/:envId/alerts` | `?open=true&limit&offset` |
| POST | `/alerts/:id/ack`, `/environments/:envId/alerts/ack-all` | |
| POST | `/ingest/readings` | **device endpoint**, header `X-Sensor-Key: dtk_…`; body `{ readings: [{ value, ts? }] }` (1–1000 per request) |

## Simulations

| Method | Path | Notes |
|---|---|---|
| GET / POST | `/environments/:envId/simulations` | config `{ name, kind, params }` (traffic demand, pedestrians, atmosphere, duration, step, seed) |
| GET | `/environments/:envId/simulation-world` | road network / zones the engine will use |
| GET / PATCH / DELETE | `/simulations/:id` | |
| POST / GET | `/simulations/:id/runs` | start (`{ speed? }`) / list |
| GET | `/runs/:id` | status + summary |
| GET | `/runs/:id/frame` | latest frame |
| POST | `/runs/:id/control` | `{ action: pause \| resume \| stop \| speed, speed? }` |
| GET | `/runs/:id/metrics` | `?keys=a,b&maxPoints` |
| GET | `/runs/:id/export` | CSV of recorded metrics |

## Analytics and admin

| Method | Path | Notes |
|---|---|---|
| GET | `/analytics/overview` | across the caller's projects |
| GET | `/analytics/projects/:projectId` | `?hours=1..2160` |
| GET | `/analytics/projects/:projectId/report` | `?hours&format=json\|csv`, includes a data-provenance note |
| GET | `/admin/stats`, `/admin/users`, `/admin/audit` | platform admin only |
| PATCH | `/admin/users/:id` | `{ systemRole?, disabled? }` (cannot demote/disable yourself) |

## WebSocket `/ws`

Connect to `wss://<host>/ws?ticket=<ticket from POST /auth/ws-ticket>`.

Client → server: `{ type: "subscribe" | "unsubscribe", channel }`, `{ type: "ping" }`.
Server → client: `hello`, `subscribed`, `error`, `pong`,
`sensor.reading` (channel `env:<envId>:sensors`), `alert` (channel
`env:<envId>:alerts`), `sim.frame` / `sim.status` (channel `sim:<runId>`).
Subscriptions are authorised against project read access at subscribe time.
