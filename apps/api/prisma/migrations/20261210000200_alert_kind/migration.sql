-- Alert category used for de-duplication (threshold / offline / online / system)
ALTER TABLE "Alert" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'threshold';
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_kind_valid" CHECK ("kind" IN ('threshold', 'offline', 'online', 'system'));
