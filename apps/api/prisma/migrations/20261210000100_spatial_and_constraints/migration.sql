-- Spatial index for bbox queries on imported GIS features
CREATE INDEX IF NOT EXISTS "GeoFeature_geom_gist" ON "GeoFeature" USING GIST ("geom");

-- Database-level integrity constraints (defence in depth behind API validation)
ALTER TABLE "Project"
  ADD CONSTRAINT "Project_lat_range" CHECK ("latitude" BETWEEN -90 AND 90),
  ADD CONSTRAINT "Project_lon_range" CHECK ("longitude" BETWEEN -180 AND 180),
  ADD CONSTRAINT "Project_name_len" CHECK (char_length("name") BETWEEN 1 AND 120);

ALTER TABLE "Environment"
  ADD CONSTRAINT "Environment_lat_range" CHECK ("originLat" BETWEEN -90 AND 90),
  ADD CONSTRAINT "Environment_lon_range" CHECK ("originLon" BETWEEN -180 AND 180);

ALTER TABLE "SceneObject"
  ADD CONSTRAINT "SceneObject_scale_positive" CHECK ("scaleX" > 0 AND "scaleY" > 0 AND "scaleZ" > 0),
  ADD CONSTRAINT "SceneObject_pos_bounds" CHECK (abs("posX") <= 50000 AND abs("posY") <= 50000 AND abs("posZ") <= 50000),
  ADD CONSTRAINT "SceneObject_color_hex" CHECK ("color" IS NULL OR "color" ~ '^#[0-9a-fA-F]{6}$');

ALTER TABLE "Building"
  ADD CONSTRAINT "Building_floors_positive" CHECK ("floors" >= 1),
  ADD CONSTRAINT "Building_height_positive" CHECK ("height" > 0);

ALTER TABLE "Sensor"
  ADD CONSTRAINT "Sensor_interval_positive" CHECK ("intervalSeconds" >= 1),
  ADD CONSTRAINT "Sensor_thresholds_order" CHECK ("thresholdLow" IS NULL OR "thresholdHigh" IS NULL OR "thresholdLow" <= "thresholdHigh"),
  ADD CONSTRAINT "Sensor_external_key" CHECK ("source" = 'SIMULATED' OR "apiKeyHash" IS NOT NULL);

ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_size_positive" CHECK ("sizeBytes" > 0);

ALTER TABLE "GeoFeature"
  ADD CONSTRAINT "GeoFeature_geom_valid_srid" CHECK (ST_SRID("geom") = 4326);

-- The audit log is append-only:
CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger AS $$
BEGIN
  -- only the FK nulling performed by ON DELETE SET NULL is permitted
  IF (NEW."action", NEW."entityType", NEW."entityId", NEW."metadata", NEW."createdAt", NEW."projectId", NEW."orgId", NEW."ip")
     IS DISTINCT FROM (OLD."action", OLD."entityType", OLD."entityId", OLD."metadata", OLD."createdAt", OLD."projectId", OLD."orgId", OLD."ip")
     OR (NEW."userId" IS NOT NULL AND NEW."userId" IS DISTINCT FROM OLD."userId") THEN
    RAISE EXCEPTION 'AuditLog rows are append-only';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditLog_no_update" BEFORE UPDATE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
