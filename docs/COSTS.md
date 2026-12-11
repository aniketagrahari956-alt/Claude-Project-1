# Estimated monthly infrastructure costs

These are planning estimates in USD as of late 2026. Provider prices change
and vary by region, so check current pricing pages before you commit.
The platform itself uses **no paid APIs**. Every external cost below is
infrastructure you choose to run. The only third-party service the web app
calls is the map tile server, set by `NEXT_PUBLIC_MAP_TILES`.

## What drives cost

| Driver | Notes |
|---|---|
| API CPU | simulation runs are CPU-bound (≈1 vCPU per heavy run); `MAX_ACTIVE_SIMULATIONS` caps concurrency |
| Database size | sensor readings dominate: 1 sensor at a 60 s interval ≈ 43 k rows ≈ 5–8 MB/month incl. index. Retention (`READING_RETENTION_DAYS`) bounds it |
| Asset storage | uploaded glTF/texture files (≤ `MAX_UPLOAD_MB` each, de-duplicated by content hash) |
| Egress | scene payloads (~150–300 bytes per object as JSON, gzip-compressible), model downloads, WebSocket frames during simulations |
| Map tiles | free OSM tiles are **not allowed** for production traffic. Self-host or pay a provider |

## Scenario A: evaluation / small team (≤ 20 users, ≤ 100 sensors)

Single VM running `docker compose` (db + api + web + nginx).

| Item | Estimate |
|---|---:|
| VM, 4 vCPU / 8 GB RAM / 80 GB SSD (budget hosts ~$15–30; AWS/GCP/Azure ~$60–120) | $15–120 |
| Backups / snapshots | $2–10 |
| Domain + TLS (Let's Encrypt) | ~$1 |
| Map tiles: provider free tier or self-hosted vector tiles (PMTiles on the VM) | $0–25 |
| **Total** | **≈ $20–155 / month** |

## Scenario B: production, single region (≤ 200 users, ≤ 2 000 sensors)

Managed database, container hosting, separate web hosting.

| Item | Estimate |
|---|---:|
| Managed PostgreSQL + PostGIS, 2 vCPU / 8 GB, 100 GB, automated backups (HA roughly doubles it) | $100–250 |
| API container, 2–4 vCPU / 4–8 GB, always on (ECS Fargate, Cloud Run min-instances, Container Apps, Fly.io …) | $60–200 |
| Web: Vercel Pro (~$20 per member + usage) **or** a second small container | $20–100 |
| Persistent volume or object storage for assets, 50–200 GB | $5–30 |
| Load balancer / TLS termination | $0–25 |
| Egress, 100–500 GB | $10–50 |
| Map tiles: commercial provider at moderate volume, or self-hosted | $0–200 |
| Logs / monitoring (managed logging, uptime checks) | $10–50 |
| **Total** | **≈ $205–905 / month** |

## Scenario C: larger deployments

Thousands of high-frequency sensors or many concurrent simulations need
architecture changes first (see ROADMAP.md: horizontal API scaling with
Redis, a separate simulation worker pool, TimescaleDB for readings). Expect
$1 000–5 000+ / month, dominated by database IOPS/storage and simulation
compute. Cost this from measured load, not from these numbers.

## Ways to reduce cost

* Lower `READING_RETENTION_DAYS` and keep long-term history as hourly aggregates (roadmap).
* Run the API at a fixed small size; simulations are capped per instance.
* Serve self-hosted vector tiles (e.g. a regional PMTiles extract on object storage) instead of a metered tile API.
* Put a CDN in front of `/_next/static` and asset downloads.
