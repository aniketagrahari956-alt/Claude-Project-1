# Roadmap

Ordered by what most improves real-world usefulness.

## Near term

1. **Real device connectivity**: MQTT bridge and webhook adapters that map
   topics/payloads to sensors and call the existing ingest path. Device
   provisioning (bulk key issue, CSV import of sensors).
2. **Calibration workflow**: import observed counts/speeds/sensor series,
   compare with simulation output (error metrics per link/sensor), and tune
   parameters. Until then, simulations stay labelled as uncalibrated.
3. **S3-compatible storage driver** (the interface exists) plus signed download URLs.
4. **Account lifecycle**: email verification, password reset, invitations
   for users without accounts (needs an SMTP/email provider, so it is configurable).
5. **More import formats**: Shapefile, KML, GeoPackage (server-side GDAL),
   GeoTIFF elevation, and reprojection from common CRSs.
6. Draco/Meshopt glTF support with self-hosted decoders.

## Medium term

7. **Horizontal scaling**: Redis (or Postgres LISTEN/NOTIFY) pub/sub for the
   realtime hub, a shared rate-limit store, leader election for the sensor
   service, and a separate simulation worker pool with a job queue.
8. **Time-series storage**: TimescaleDB hypertables / continuous aggregates
   for readings, long-term downsampled history.
9. **Collaborative editing**: presence, per-object locks or CRDT-based
   scene sync over the existing WebSocket.
10. **Large-area scenes**: 3D Tiles / CityGML import, building LOD (simplified
    massing at distance), streaming for the map view's scene layer, terrain-conforming roads.
11. SSO (OIDC/SAML) and MFA, plus Postgres row-level security as defence in depth.

## Longer term

12. Scenario management: branch an environment, apply changes (road closure,
    new building), run the same simulation and compare the results side by side.
13. More simulation domains: energy demand per building, flooding on terrain,
    noise propagation. Each comes with documented assumptions and validation data.
14. BIM/IFC integration for building interiors and asset registers.
15. Alert routing (email, Slack, webhooks) and on-call schedules.
16. Mobile/tablet layout and accessibility audit.
