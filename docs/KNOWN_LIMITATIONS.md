# Known limitations

## Data and models (read this first)

* **Sensor data is simulated** unless a sensor is registered as *External*
  and a device pushes readings to `POST /api/ingest/readings`. Simulated
  sensors are labelled everywhere they appear (sensor list, detail, map,
  analytics and exported reports). No real IoT integration ships with the
  platform: MQTT, OPC UA and vendor clouds need an adapter that calls the
  ingest endpoint.
* **Simulation models are uncalibrated.** Traffic uses the Intelligent Driver
  Model with textbook parameters on the scene's road geometry. Pedestrians use
  a simplified social-force model. Air quality and temperature use a coarse
  advection/decay grid with a diurnal cycle. None of them have been
  calibrated or validated against observed counts, speeds or measurements.
  Use them to compare scenarios, not to make real-world predictions.
* Solar position uses the NOAA approximation (~0.5°). It drives editor
  lighting and the radiation term of the environmental model.
* The sample data in `samples/` is synthetic (a made-up district), not a real place.

## Geospatial

* Scene coordinates use a local tangent-plane projection around each
  environment's origin (< 0.1 % error within ~10 km). Model larger regions as
  several environments.
* Import formats: GeoJSON, CSV points, ESRI ASCII grids (WGS84). Shapefile,
  KML, GeoPackage, CityGML, 3D Tiles and GeoTIFF are not supported yet.
  Convert them with GDAL (`ogr2ogr -f GeoJSON`, `gdal_translate -of AAIGrid`).
* GeoJSON is assumed to be WGS84 longitude/latitude (RFC 7946). A legacy
  `crs` member is ignored, and projected coordinates fail the range
  validation rather than being reprojected.
* The map basemap uses raster tiles from `NEXT_PUBLIC_MAP_TILES`. The OSM
  default is only for evaluation: the OSM tile usage policy forbids heavy use.
  Production needs a self-hosted or commercial tile service (see COSTS.md).
* Terrain is a height grid used for display and for placing objects. Roads
  and building bases are not conformed to the terrain surface.

## 3D editor

* Draco- or Meshopt-compressed glTF files need a decoder that the
  Content-Security-Policy does not allow loading from a CDN. Upload
  uncompressed `.glb` files, or self-host the decoder and extend the CSP.
* Only `.glb`/`.gltf` models are accepted (FBX/OBJ/IFC need conversion). `.gltf` files with external buffers are not resolved; use `.glb`.
* LOD for imported models is two levels (model / bounding box). Merged
  building chunks have no LOD.
* Editing is single-user per save: concurrent editors don't see each
  other's unsaved changes, and the last save of an object wins (no
  operational transform/CRDT, no locking per object).
* Chunk streaming applies to the 3D editor. The map view streams scene
  objects by bounding box at zoom ≥ 13 but keeps already loaded features
  until the page reloads.
* Frame rates have only been measured under software rendering (see TESTING_REPORT.md).

## Platform

* **Single API instance**: realtime fan-out, WS ticket replay protection,
  rate-limit counters, the sensor simulator and simulation runs are
  in-process. Running replicas needs shared pub/sub and coordination (see
  DEPLOYMENT.md → Scaling). Simulation runs in progress are lost (marked
  FAILED) when the API restarts.
* Simulation runs execute on the API's event loop with per-step budgets;
  heavy runs (thousands of agents at high speed) compete with request
  handling. A worker-thread or separate runner service is on the roadmap.
* Asset storage has a local-disk driver only (an S3 driver is planned; the interface exists).
* No email delivery: there is no password reset or email verification flow.
  Administrators can disable accounts. Invitations need an existing account.
* No SSO (OIDC/SAML) or multi-factor authentication.
* Authorisation is enforced in the API layer. Postgres row-level security is not used.
* Sensor readings are stored in a plain table with an index and retention
  purge. Very high ingest rates (≫ 1 000 readings/s) would need TimescaleDB
  or partitioning.
* The UI is in English only and designed for desktop browsers. Accessibility
  has had basic attention (labels, roles, keyboard shortcuts) but no audit.
