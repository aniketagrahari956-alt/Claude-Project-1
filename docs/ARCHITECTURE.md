# Architecture

## Overview

```
┌──────────────────────────┐        HTTPS (same origin /api/*)       ┌────────────────────────────┐
│  apps/web  (Next.js 16)  │ ──────────── rewrite proxy ───────────► │  apps/api (Express 5, TS)  │
│  React 19 · Tailwind 4   │                                         │  REST + WebSocket (/ws)    │
│  R3F/three.js · MapLibre │ ◄────────── WebSocket (ticket) ───────► │  Sensor simulator service  │
│  Zustand stores          │                                         │  Simulation run manager    │
└──────────────────────────┘                                         └──────────┬─────────────────┘
                                                                                 │ Prisma ORM + raw SQL
          packages/shared  (zod schemas, geo projection, GIS parsing,            ▼
                            RBAC matrix, solar model, WS protocol)     ┌────────────────────────────┐
          packages/sim     (deterministic simulation engine)           │ PostgreSQL 16 + PostGIS 3  │
                                                                       └────────────────────────────┘
                                                                        Asset storage: local disk driver
                                                                        (S3-compatible driver interface)
```

* **Monorepo** with npm workspaces. `packages/shared` and `packages/sim` are
  consumed as TypeScript source by both apps (Next.js `transpilePackages`;
  the API bundles them with tsup), so validation and geo maths are identical
  on client and server.
* The **browser only talks to its own origin**. Next.js rewrites `/api/*` to
  the API, so auth cookies are first-party, `SameSite=Lax` and `HttpOnly`.
  WebSockets connect directly to the API using a short-lived single-use
  ticket fetched over the authenticated REST API.

## Deployment topology

In production (`docker-compose.yml`) an nginx reverse proxy gives users a
single origin: `/api/*` and `/ws` go straight to the API, everything else
goes to the Next.js standalone server. `NEXT_PUBLIC_WS_URL` stays empty, so
the browser opens `/ws` on the same host. In development the browser talks
to Next.js (which rewrites `/api/*`) and to the API's WebSocket directly. See
[DEPLOYMENT.md](DEPLOYMENT.md).

## Coordinate system

Each environment has a geographic origin. Scene coordinates are metres in a
local tangent plane (three.js convention: +X east, +Y up, −Z north) using an
equirectangular projection on WGS84 radii of curvature at the origin
(`packages/shared/src/geo.ts`). Error < 0.1 % within ~10 km; larger areas
should be split into several environments. GIS features are stored in WGS84
(PostGIS `geometry(Geometry,4326)`), and converted to local coordinates when
turned into scene objects.

## Backend modules (`apps/api/src`)

| Module            | Responsibility |
|-------------------|----------------|
| `auth`            | Registration, login, refresh-token rotation, logout, WS tickets. scrypt password hashing, JWT (HS256, `jose`) access tokens (15 min) + opaque refresh tokens (hashed in DB, 14 days, rotation with reuse detection). |
| `access`          | Central authorization: resolves the effective project role (explicit membership ∪ org role ∪ system admin) and enforces the RBAC matrix from `@dt/shared`. Every project-scoped route resolves the resource → project first, so IDs from other projects return 404. |
| `orgs`, `projects`| Organizations, members, projects, project members, ownership transfer. |
| `environments`    | Environment CRUD, terrain/lighting settings. |
| `scene`           | Scene objects + building details, bbox/chunk queries, transactional batch save from the editor. |
| `gis`             | GeoJSON / CSV / ESRI ASCII grid import, PostGIS storage, bbox feature queries (`ST_Intersects` on a GiST index), terrain grids. |
| `sensors`         | Sensor registry, readings (raw + time-bucketed), threshold alerts, ingestion endpoint for real devices (per-sensor API key). |
| `sensor-simulator`| Background service producing synthetic readings for `SIMULATED` sensors only. |
| `simulations`     | Simulation configs, run manager (in-process runners using `@dt/sim`), frames over WS, metrics persisted as time series. |
| `assets`          | Upload with type/size allow-list + magic-byte sniffing, SHA-256, storage driver, authorized download. |
| `analytics`       | Aggregates over projects/objects/sensors/simulations; CSV/JSON report export. |
| `admin`, `audit`  | Platform admin (users, disable, roles), audit log queries. |
| `realtime`        | WebSocket hub with channel subscriptions authorized per environment/run. |

Cross-cutting: helmet, CORS allow-list, origin check on state-changing
requests, rate limiting (global + strict for auth), zod validation on every
input, structured logging (pino), central error handler, audit logging.

## Simulation engine (`packages/sim`)

Fixed-step, seeded, deterministic. Sub-models:

* **Road network** – graph built from road centrelines with snapping,
  X/T-junction splitting, directed edges, A* routing.
* **Traffic** – Intelligent Driver Model car-following, Poisson demand,
  FCFS junction reservation, curve speed limits, per-lane queues.
* **Pedestrians** – Social Force Model with spatial hashing, building
  obstacles, Fruin level-of-service density grid.
* **Atmosphere** – diurnal temperature, Magnus humidity, NOAA solar position +
  clear-sky irradiance, PM2.5 advection–diffusion from vehicle emissions.
* **Movers** – scripted waypoint motion for objects.

The API runs one runner per active run on the server, publishes compact
frames over WebSocket (~5 Hz) and samples metrics into `SimulationMetric`
every N simulated seconds. Horizontal scaling of runners is a roadmap item
(see `KNOWN_LIMITATIONS.md`).

## Frontend (`apps/web`)

* App Router pages: landing, auth, dashboard, projects, project detail,
  environment workspace (editor), GIS map, monitoring, simulation, analytics,
  settings, admin.
* **Workspace** layout: left panel (outliner + layer manager + palette),
  central R3F viewport, right property inspector, top toolbar, bottom
  simulation dock.
* Zustand stores: `editorStore` (scene graph, selection, tool, undo/redo,
  dirty tracking → batch save), `simStore`, `authStore`.
* Rendering performance: instanced meshes for trees/vehicles/pedestrians,
  merged building geometry per chunk, distance-based LOD (`drei/Detailed`),
  chunked object streaming by camera position (API bbox queries), shadow
  map restricted to the camera neighbourhood, lazy GLTF loading.

## Data model

See `apps/api/prisma/schema.prisma` and `docs/DATABASE.md`.
