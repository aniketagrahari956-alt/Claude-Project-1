# Development Status

_Last updated: 2026-12-10_

| Phase | Scope | Status |
|------:|-------|--------|
| 1 | Inspect environment & repository | ✅ Complete |
| 2 | Architecture, implementation plan, schema | ✅ Complete |
| 3 | Frontend / backend / database foundations | ⏳ In progress |
| 4 | Authentication & project management | ⬜ Not started |
| 5 | 3D environment editor | ⬜ Not started |
| 6 | GIS integration | ⬜ Not started |
| 7 | Simulation modules | 🟡 Engine done (packages/sim); API/UI integration pending |
| 8 | Monitoring & analytics | ⬜ Not started |
| 9 | Testing, security, optimization | ⬜ Not started |
| 10 | Deployment & documentation | ⬜ Not started |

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
