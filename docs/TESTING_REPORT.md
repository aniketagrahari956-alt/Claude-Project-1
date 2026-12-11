# Testing report

_Run on 2026-12-10/11 in the development container (Node 22, PostgreSQL 16 +
PostGIS 3, Chromium with SwiftShader software GL)._

| Suite | Tool | Tests | Result |
|---|---|---:|---|
| `packages/shared`: geo projection, GIS parsing/validation, RBAC matrix | vitest | 32 | ✅ pass |
| `packages/sim`: road network, traffic, pedestrians, atmosphere, movers, performance | vitest | 24 | ✅ pass |
| `apps/api`: integration tests against a real PostGIS database | vitest + supertest | 74 | ✅ pass |
| `apps/web`: scene geometry, editor store (history, layers, save, chunk eviction), geo export | vitest | 26 | ✅ pass |
| End-to-end, production build in headless Chromium | Playwright | 6 | ✅ pass |
| Type checking (all workspaces) | tsc | — | ✅ clean |
| Dependency audit | `npm audit` | — | 0 vulnerabilities |

Run them with `npm run typecheck`, `npm test` and `npm run test:e2e` (see README).

## Coverage by requirement

| Area | Where | What is verified |
|---|---|---|
| Authentication | `api/test/auth.test.ts` (18) | scrypt hashing, HttpOnly/SameSite cookies, no hash leakage, generic login failures, Bearer tokens, refresh rotation with reuse detection, logout, password change revoking sessions, disabled users, CSRF origin rejection, single-use WS tickets, malformed JSON |
| Permissions | `api/test/permissions.test.ts` (13), `shared/test/permissions.test.ts` | 404 for non-members on every project-scoped resource, viewer/editor/owner matrix, org-role inheritance, archived read-only, owner protections, membership revocation, admin-only endpoints, ownership transfer |
| Database | all API suites | migrations applied to a fresh test DB per run; CHECK constraints, cascade deletes, PostGIS bbox/nearby queries, append-only audit trigger |
| API integration | `scene`, `gis`, `sensors`, `simulations`, `assets-analytics`, `realtime` | CRUD + batch save with temp-id mapping and cursor pagination; WebSocket authorisation and delivery |
| GIS import validation | `api/test/gis.test.ts` (10), `shared/test/gis.test.ts` (15) | GeoJSON → PostGIS + scene objects, 422 with per-feature errors, file type and content sniffing, distance guard, CSV points, ESRI ASCII elevation → terrain, deterministic procedural terrain |
| Upload restrictions | `assets-analytics.test.ts` | GLB magic bytes, disguised files rejected, de-duplication, safe download headers, in-use protection |
| Simulation logic | `sim/test/*` (24), `api/test/simulations.test.ts` (9) | network building (intersections, snapping, one-way), A*, IDM acceleration to speed limit, no same-lane overlap, trip completion and metric consistency, demand vs. congestion, determinism per seed, pedestrians never entering buildings, density integral, social-force spacing, diurnal temperature, Magnus humidity, non-negative advected pollution, movers; run lifecycle/control/metrics/export over the API |
| Monitoring | `api/test/sensors.test.ts` (9), `realtime.test.ts` | simulated generation, external ingestion with hashed keys and key rotation, thresholds → alerts, offline watchdog (also with generation disabled), acknowledgements, bucketed history |
| Analytics / reports | `assets-analytics.test.ts` | aggregation over readable projects only, statistics/trends, CSV with formula-injection neutralised |
| 3D editor interaction | `web/test/editor.test.ts`, `e2e/editor.spec.ts` | place from library, rename in inspector, move/duplicate/delete, undo/redo, save, reload persists; layer locks; temp-id remap; chunk eviction keeps unsaved/selected objects |
| GIS in the browser | `e2e/gis.spec.ts` | map page import of `samples/demo-district.geojson` (101 features → 60 buildings, 10 roads, 30 trees, 1 zone), invalid-file error, elevation grid → terrain badge, imported objects visible in the 3D editor |
| Simulation UI | `e2e/simulation.spec.ts` | create config on an imported road network, run, live frames/metrics, speed change, stop |
| Monitoring / analytics UI | `e2e/monitoring.spec.ts` | simulated sensor with backfill, external sensor + key, ingestion → live value → alert, bad key 401, analytics CSV download |
| Settings / admin | `e2e/settings.spec.ts` | profile update, organization create/rename, admin page gated for non-admins |
| Performance | `sim/test/perf.test.ts`, `e2e/perf.spec.ts`, `api/src/scripts/bench-scene.ts` | see below |

## Performance results

Simulation engine (`packages/sim/test/perf.test.ts`): a 30 × 30 street grid
(1 800 roads) builds in under 3 s, and one step with 1 000 vehicles + 1 000
pedestrians takes under 100 ms. Both are asserted bounds, not tight timings.

Scene API benchmark (`npx tsx apps/api/src/scripts/bench-scene.ts`, 20 000 buildings):

| Operation | Time |
|---|---|
| bulk insert of 20 000 buildings (batched) | 3.30 s |
| extent query | 4.7 ms |
| 400 m chunk query (bbox, indexed) | p50 7.7 ms / p95 9.7 ms |
| full cursor pagination (11 pages × 2000) | 0.77 s |

Browser chunk streaming (`e2e/perf.spec.ts` on the 20 000-building scene):
first chunks after ~2.1 s, 4 489 of 20 000 objects resident (chunks within
800 m of the camera target; beyond 1.6 km evicted). Frame rate was 4–8 fps,
**measured under SwiftShader software rendering on a CPU-only container**.
This says nothing about GPU frame rates and should be re-measured on real
hardware.

## Docker deployment check

The registries rate-limited this sandbox (Docker Hub `429`, ECR Public "Data
limit exceeded"), so the images themselves could not be built here. Instead
each Dockerfile step was run on a clean copy of the build context:
`npm ci` per workspace, API bundle, production-only install (with the
Prisma CLI), `prisma migrate deploy` on an **empty database** (3 migrations
applied), health check, seed script, Next.js standalone server, and
`deploy/nginx.conf` (syntax-checked and run with nginx 1.24). Through the
proxy on one origin, a scripted client logged in, obtained a WebSocket
ticket, upgraded `/ws`, subscribed and received live sensor readings.

## Defects found and fixed during testing (selection)

* Redo did not reselect the restored object; history now selects touched ids.
* Map container had zero height; MapLibre worker blocked until served locally.
* Terrain badge stale after an elevation import (context reload).
* A label wrapping the data-source buttons redirected every click to the first option.
* Empty numeric inputs committed `0`; single-point charts were invisible; bucketed history did not update live.
* Repeated E2E runs hit the auth rate limit → limit made configurable (`AUTH_RATE_LIMIT`).
* `SENSOR_SIMULATOR_ENABLED=false` also stopped the external-sensor offline watchdog and reading retention → the background service now always runs them.

## Not covered

* Real GPU rendering performance and cross-browser (Firefox/Safari) runs.
* Load testing with many concurrent users / WebSocket clients.
* Penetration testing by a third party.
* Accuracy of simulation models against observed data (none available; see KNOWN_LIMITATIONS.md).
