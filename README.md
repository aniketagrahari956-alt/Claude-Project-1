# TwinForge — Digital Twin Platform

A web platform for building, viewing, simulating and monitoring digital twins
of districts, campuses, buildings, roads and infrastructure.

* **3D environment builder** (React Three Fiber): place and edit buildings,
  roads, zones, trees, props and imported glTF models; transform gizmos,
  snapping, undo/redo, layers with lock/hide, measuring, batch save,
  chunked streaming for large scenes.
* **GIS** (MapLibre + PostGIS): import GeoJSON, CSV points and ESRI ASCII
  elevation grids; layer manager; GeoJSON features become 3D objects;
  elevation grids drive the 3D terrain; bbox-streamed map layers.
* **Simulation** (`packages/sim`): traffic (Intelligent Driver Model on the
  scene's road network), pedestrians and crowd density, an advection/decay
  air-quality and temperature model, scripted object movement; deterministic,
  time-scaled runs streamed over WebSocket with recorded metrics.
* **Monitoring**: sensor registry with **simulated** sensors (clearly
  labelled) and **external** sensors that push readings with a per-device
  API key; live charts, history with downsampling, thresholds and alerts.
* **Analytics**: per-project composition, sensor health, environment
  metrics, trends and simulation outcomes; CSV / JSON report export.
* **Users**: email/password auth, organizations, project roles
  (Owner / Editor / Viewer), project sharing, admin console, audit log.

> Data honesty: sensors are simulated unless you register an external
> device and push data to it. Simulation models are uncalibrated
> approximations for scenario comparison, not validated predictions.
> See [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).

## Quick start (Docker)

```bash
cp .env.example .env
# set POSTGRES_PASSWORD and JWT_SECRET (e.g. openssl rand -base64 48)
docker compose up -d --build
open http://localhost:8080          # register: the first account becomes platform admin
# optional demo project (synthetic district, sensors, simulation config):
docker compose exec api node dist/scripts/seed.js
```

## Local development

Requirements: Node 22+, PostgreSQL 16 with PostGIS 3.

```bash
npm install
cp apps/api/.env.example apps/api/.env      # adjust DATABASE_URL / JWT_SECRET
cp apps/web/.env.example apps/web/.env.local
npm run db:migrate                          # prisma migrate deploy
npm run db:seed                             # optional demo data
npm run dev:api                             # http://localhost:4000
npm run dev:web                             # http://localhost:3000
```

## Tests

```bash
npm run typecheck
npm test                 # unit + API integration (needs TEST_DATABASE_URL)
npm run build -w @dt/web && npm run start -w @dt/web &   # E2E runs against a production build
npm run test:e2e         # Playwright; API must be running (AUTH_RATE_LIMIT=1000 for repeated runs)
```

## Repository layout

| Path | Contents |
|------|----------|
| `apps/web` | Next.js 16 front-end (editor, map, simulations, monitoring, analytics, settings, admin) |
| `apps/api` | Express 5 REST + WebSocket API, Prisma schema & migrations, background services |
| `packages/shared` | zod schemas, RBAC matrix, geo projection, GIS parsers, solar model, WS protocol |
| `packages/sim` | deterministic simulation engine (traffic, pedestrians, atmosphere, movers) |
| `samples/` | synthetic sample data (GeoJSON district, sensor CSV, elevation grid) |
| `deploy/` | nginx reverse-proxy config |

## Documentation

| Document | |
|----------|-|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | system design, modules, coordinate system |
| [docs/DATABASE.md](docs/DATABASE.md) | schema, indexes, constraints, migrations |
| [docs/API.md](docs/API.md) | REST and WebSocket reference |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Docker, cloud deployment, configuration, operations |
| [docs/TESTING_REPORT.md](docs/TESTING_REPORT.md) | test suites and results, benchmarks |
| [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) | what is approximate, simulated or missing |
| [docs/ROADMAP.md](docs/ROADMAP.md) | future work |
| [docs/COSTS.md](docs/COSTS.md) | estimated monthly infrastructure costs |
| [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) | phase-by-phase progress log |
