# Development Status

_Last updated: 2026-12-10_

| Phase | Scope | Status |
|------:|-------|--------|
| 1 | Inspect environment & repository | ✅ Complete |
| 2 | Architecture, implementation plan, schema | ✅ Complete |
| 3 | Frontend / backend / database foundations | ✅ Complete |
| 4 | Authentication & project management | ✅ Complete |
| 5 | 3D environment editor | ✅ Complete |
| 6 | GIS integration | ✅ Complete |
| 7 | Simulation modules | ✅ Complete |
| 8 | Monitoring & analytics | ✅ Complete |
| 9 | Testing, security, optimization | ✅ Complete |
| 10 | Deployment & documentation | ✅ Complete |

## Phase 1 — Environment inspection (complete)

* Repository was empty (no commits).
* Tooling found: Node 22.23, npm 10.9, pnpm, PostgreSQL 16 (upgraded to the
  latest 16.x minor so the PostGIS 3.4 package could load), Redis, Docker
  29.9 (daemon started manually), Chromium + Playwright, 16 CPU / 15 GB RAM.
* Dependency choices (Dec 2026 registry): Next.js 16.5, React 19.3,
  @react-three/fiber 9.8, drei 10.7, three 0.187, Tailwind 4.3, Zustand 5.1,
  Express 5.3, zod 4.6, Vitest 5.1, MapLibre GL 6.22.
  Prisma: `latest` dist-tag currently points to an 8.0 release candidate, so
  the stable **6.19.3** line is used (mature PostGIS raw-SQL support).
  TypeScript 5.9.3 is used instead of 7.0 (native port) for ecosystem compatibility.

## Phase 2 — Architecture & plan (complete)

* `docs/ARCHITECTURE.md` – system design and module boundaries.
* Monorepo: `packages/shared` (validation, geo, GIS parsing, RBAC, solar),
  `packages/sim` (simulation engine), `apps/api`, `apps/web`.
* `packages/shared`: 31 unit tests passing.
* `packages/sim`: road graph, IDM traffic, social-force pedestrians,
  atmosphere/PM2.5 dispersion, movers, simulated sensor signals.
  24 tests passing, incl. collision-freedom, determinism, and a performance
  budget (1000 vehicles + 1000 pedestrians: ~1.5 ms per 0.1 s step).
* Bugs found & fixed while testing: junction reservations could be taken by
  non-leading vehicles (gridlock); spawn speed ignored available gap
  (overlaps); ASCII-grid sampling failed at exact cell edges (float error).

## Phases 3–4 — Foundations, auth & project management (complete)

* `apps/api`: Express 5 + Prisma 6 + PostGIS. Modules: auth (scrypt, JWT
  access cookie + rotating refresh tokens with reuse detection, WS tickets),
  orgs, projects/members/transfer/audit, environments, scene objects (bbox +
  cursor streaming, transactional batch save), GIS import, sensors &
  ingestion, alerts, simulations, assets, analytics, admin.
* RBAC enforced in every route through `modules/access.ts`; non-members get 404.
* DB-level protections: CHECK constraints, append-only audit trigger, GiST index.
* 74 API integration tests (auth, permissions, scene, GIS, sensors,
  simulations, assets/analytics, realtime) passing against PostgreSQL+PostGIS.
* Web foundations: landing, login/register, dashboard, project explorer,
  project detail (environments, members, assets, settings, audit).

## Phase 5 — 3D environment editor (complete)

* `/workspace/[envId]`: toolbar, library/outliner/layers panel, R3F viewport,
  properties inspector, simulation dock.
* Tools: select / move / rotate / scale gizmos, place from templates or
  uploaded glTF models, road and zone pens, movement-path pen, measure, snap.
* Undo/redo history, multi-select, duplicate, lock (object + layer),
  layer visibility, keyboard shortcuts, unsaved-changes guard, batch save
  with temp-id remapping (history stays valid after saving).
* Performance: buildings and roads merged per 400 m chunk (one draw call per
  chunk, face→object picking), instanced trees, glTF distance LOD, scenes
  above 3000 objects stream by chunk around the camera.
* Terrain (flat / procedural / imported elevation grid), solar lighting from
  latitude/date/time, live sensor pins, live simulation overlay (vehicles,
  pedestrians, density & PM2.5 heatmaps, moving objects).
* Tests: 21 web unit tests (geometry, editor store) + Playwright E2E
  (place → edit → undo/redo → draw road → save → reload → delete) passing.

## Phase 6 — GIS integration (complete)

* `/map`: MapLibre GL map (configurable raster basemap, OSM by default),
  scene objects projected to WGS84 and streamed by viewport bbox (zoom ≥ 13),
  3D building extrusion toggle, imported vector layers streamed from PostGIS
  by bbox, sensor markers, environment origin marker.
* Layer manager: visibility, colour, opacity, zoom-to-extent, delete.
* Import: GeoJSON (OSM-style tag classification → buildings/roads/trees/
  zones/markers), CSV points, ESRI ASCII elevation grids (become terrain).
* Click a feature → attributes; click empty map → PostGIS geodesic
  nearby search (50 m).
* `samples/`: demo district GeoJSON, CSV sites and an elevation grid.
* Fixed while testing: MapLibre 6 worker not emitted by the bundler (now
  served from `/vendor`), map container collapsing to 0 px height, stale
  terrain status after elevation import.
* Tests: geo projection unit tests; Playwright GIS E2E (invalid file
  rejected, GeoJSON → 101 scene objects, elevation grid → terrain).

## Phase 7 — Simulation modules (complete)

* Engine (`packages/sim`): road graph + A*, IDM traffic with junction
  reservations, social-force pedestrians with density grid, atmosphere
  (diurnal temperature, Magnus humidity, NOAA solar, Haurwitz irradiance,
  PM2.5 advection–diffusion), movers along waypoint paths, seeded RNG.
* Server runner (`simManager`): fixed-step loop, pause/resume/stop/speed,
  5 Hz WebSocket frames, metric sampling to PostgreSQL, orphan recovery,
  concurrency cap.
* `/simulations`: configuration CRUD with a structured parameter editor,
  simulation-world inspection (roads, graph nodes/edges, junctions, zones,
  obstacles, movers), live run panel (KPIs, live charts, top-down canvas),
  run history, multi-run comparison, CSV export.
* Editor dock: start/steer runs and watch vehicles, pedestrians, density
  and PM2.5 heatmaps in 3D.
* Tests: sim engine unit/perf tests; API run lifecycle tests; Playwright
  simulation E2E (import roads → configure → run → live metrics → stop).

## Phase 8 — Monitoring & analytics (complete)

* `/monitoring`: sensor registry (8 sensor types; simulated or external
  source clearly labelled), live values over WebSocket with sparklines,
  history charts (raw 1 h live, 5-min and hourly buckets with min/max band,
  threshold lines), threshold/interval editing, maintenance mode, key
  rotation, device-ingestion instructions, open alerts with acknowledge.
* External sensors: one-time API key (stored hashed), `POST /api/ingest/readings`.
* `/analytics`: per-project composition, building stock, sensor health,
  environmental metrics, hourly trends, simulation outcomes; CSV/JSON
  report export with a data-provenance note.
* Fixed while testing: label element wrapping the data-source buttons
  redirected clicks to the first option; empty number fields committed 0;
  single-point series were invisible; bucketed history didn't refresh live.
* Tests: Playwright monitoring E2E (simulated backfill, external ingestion
  → live value → alert, bad key → 401, analytics CSV download).

## Phase 9 — Testing, security & optimization (complete)

* Test totals: shared 32, sim 24, API 74 (integration against a real
  PostGIS database), web 26 unit tests; 6 Playwright E2E specs against the
  production build (editor, GIS import, simulation, monitoring/analytics,
  settings/admin gate, large-scene streaming). All passing.
* Security review: Content-Security-Policy added to the web app (no
  `unsafe-eval` in production, tile and WebSocket origins derived from
  env), `frame-ancestors 'none'`; auth rate limit now configurable
  (`AUTH_RATE_LIMIT`, default 20 / 15 min / IP); `npm audit` reports
  0 vulnerabilities; no `eval`/`dangerouslySetInnerHTML` in the codebase.
* Performance: `src/scripts/bench-scene.ts` benchmark (20 000 buildings):
  bulk insert 3.3 s, extent query 4.7 ms, 400 m chunk query p50 7.7 ms /
  p95 9.7 ms, full pagination 0.77 s. Editor streams chunks within 800 m
  of the camera target and now evicts chunks beyond 1.6 km (never evicting
  unsaved or selected objects), keeping ~4.5k of 20k objects resident.
  Frame rate measured only under SwiftShader software GL (4–8 fps), which
  is not representative of a GPU; see docs/KNOWN_LIMITATIONS.md.

## Phase 10 — Deployment & documentation (complete)

* Docker: `apps/api/Dockerfile` (bundled API, production deps incl. Prisma
  CLI, `migrate deploy` on start, non-root, healthcheck),
  `apps/web/Dockerfile` (Next.js standalone, `NEXT_PUBLIC_*` build args),
  `docker-compose.yml` (PostGIS, api, web, nginx), `deploy/nginx.conf`
  (single origin for `/api`, `/ws`, `/`), root `.env.example`.
* Verified without pulling base images (the registries rate-limited the
  sandbox): every Dockerfile step was run on a clean build context, migrations
  were applied to an empty database, and a scripted client went through
  login, WS ticket, `/ws` and live readings via the real nginx config.
  `docker compose up --build` itself has not been run here.
* Fixed: disabling the sensor simulator also disabled the external-sensor
  watchdog and reading retention. Both now always run (with a regression test).
* Docs: README, docs/API.md, DATABASE.md, DEPLOYMENT.md, TESTING_REPORT.md,
  KNOWN_LIMITATIONS.md, ROADMAP.md, COSTS.md; ARCHITECTURE.md updated.
