# Deployment guide

## Components

| Component | Image / runtime | Stateful | Notes |
|---|---|---|---|
| `db` | PostgreSQL 16 + PostGIS 3 | yes | managed service recommended in production |
| `api` | `apps/api/Dockerfile` (Node 22) | asset volume (`/data/storage`) | runs `prisma migrate deploy` on start; single instance (see Scaling) |
| `web` | `apps/web/Dockerfile` (Next.js standalone) | no | `NEXT_PUBLIC_*` are build arguments |
| `proxy` | nginx (`deploy/nginx.conf`) | no | single public origin: `/api` + `/ws` → api, `/` → web |

Redis is not required: auth rate limits, WebSocket tickets, realtime fan-out
and simulation runs are handled in-process by the single API instance.

## Docker Compose (single host)

```bash
cp .env.example .env
#   POSTGRES_PASSWORD=$(openssl rand -base64 24)
#   JWT_SECRET=$(openssl rand -base64 48)
#   PUBLIC_ORIGIN=https://twin.example.com   (must match the URL users open)
docker compose up -d --build
docker compose logs -f api            # "All migrations have been successfully applied" / "API listening"
docker compose exec api node dist/scripts/seed.js   # optional demo project
```

The first account registered becomes the platform administrator. Register it
yourself right after the first start.

### TLS

Terminate TLS in front of the proxy (load balancer, Caddy, Traefik, or add a
`listen 443 ssl` server block to `deploy/nginx.conf`), then set
`COOKIE_SECURE=true` and `PUBLIC_ORIGIN=https://…`. Leave `TRUST_PROXY=1` if
exactly one proxy sits in front of the API. Add one per extra hop so rate
limits see real client IPs.

### Upgrades

```bash
git pull && docker compose up -d --build   # migrations apply automatically on api start
```

Back up the database first (`docker compose exec db pg_dump -U dt -Fc digitaltwin > backup.dump`).

## Configuration

API (`apps/api/.env.example`):

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | — | required |
| `JWT_SECRET` | — | required, ≥ 32 chars; the template value is refused in production |
| `CORS_ORIGINS` | `http://localhost:3000` | comma-separated browser origins (also the CSRF origin allow-list) |
| `COOKIE_SECURE` | `false` | `true` behind HTTPS |
| `TRUST_PROXY` | `1` | reverse-proxy hops |
| `STORAGE_DRIVER` / `STORAGE_DIR` | `local` / `./storage` | asset bytes; mount a volume |
| `MAX_UPLOAD_MB` | `50` | keep nginx `client_max_body_size` above it |
| `SENSOR_SIMULATOR_ENABLED` / `_TICK_MS` | `true` / `2000` | generator for SIMULATED sensors |
| `READING_RETENTION_DAYS` | `30` | raw reading retention |
| `MAX_ACTIVE_SIMULATIONS` | `8` | concurrent runs per API instance |
| `AUTH_RATE_LIMIT` | `20` | credential attempts per IP per 15 min |
| `LOG_LEVEL` | `info` | pino JSON logs on stdout |

Web (`apps/web/.env.example`, build time for `NEXT_PUBLIC_*`):

| Variable | |
|---|---|
| `API_URL` | server-side target of the `/api/*` rewrite (when not routing `/api` at the proxy) |
| `NEXT_PUBLIC_WS_URL` | empty = same origin `/ws` (recommended); set only when the API is on another host |
| `NEXT_PUBLIC_MAP_TILES` / `_ATTRIBUTION` | raster tile template. **The OSM default is for evaluation only**: the OSM tile usage policy forbids heavy production use. Use your own tile server or a commercial provider. The tile origin is added to the CSP automatically. |

No API keys are needed by the front-end, and none are put into the client bundle.

## Cloud deployment options

* **Containers everywhere** (AWS ECS/Fargate, Google Cloud Run + Cloud SQL,
  Azure Container Apps, Fly.io, Render, a VM with Compose): run the same
  images; point `DATABASE_URL` at a managed Postgres with the PostGIS
  extension available (RDS, Cloud SQL, Azure Flexible Server, Neon, Supabase
  all offer it). The API needs WebSocket support and a persistent process.
  Serverless functions are not suitable for it.
* **Vercel for the web app**: deploy `apps/web` (root directory `apps/web`,
  install from repo root). Set `API_URL` to the API's public URL for the
  rewrite and `NEXT_PUBLIC_WS_URL=wss://api.example.com/ws`. Add the web
  origin to the API's `CORS_ORIGINS`. The API itself must run on a container
  host. Cookies stay first-party because REST goes through the rewrite. The
  WebSocket uses a ticket, so no cross-site cookie is required.
* **Asset storage**: the storage driver interface (`apps/api/src/lib/storage.ts`)
  ships with a local-disk driver. On multi-host or ephemeral platforms mount a
  persistent volume (EFS, Filestore, Azure Files) until an S3 driver is added
  (see ROADMAP.md).

## Scaling

The API is designed to run as **one instance** today: the realtime hub,
WebSocket ticket replay protection, rate-limit counters, sensor simulator and
simulation runner are in-process. To run several replicas you need a shared
pub/sub (Redis or Postgres `LISTEN/NOTIFY`) for the hub, a shared rate-limit
store, leader election for the sensor simulator, and sticky routing of run
control to the instance that owns the run. This is on the roadmap. Vertical
scaling (more CPU for simulations, a larger database) covers small and medium teams.

## Operations checklist

* Health: `GET /api/health` (checks the DB). Both containers have Docker
  `HEALTHCHECK`s.
* Logs: structured JSON (pino) on stdout; request logs exclude the health check.
* Backups: database (PITR or daily `pg_dump`) **and** the asset volume.
* Secrets: `JWT_SECRET` and `POSTGRES_PASSWORD` come from `.env` or your
  platform's secret manager. Rotating `JWT_SECRET` signs everyone out.
* Database user: give the API a role that owns only its database. Don't use a superuser.
