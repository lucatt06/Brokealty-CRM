-- AlterTable
ALTER TABLE "ai_agents" ALTER COLUMN "waitTimeValue" SET DEFAULT 1,
ALTER COLUMN "waitTimeUnit" SET DEFAULT 'MINUTES';

-- Agentes que seguían con la espera por defecto anterior (2 segundos) pasan a 1 minuto.
UPDATE "ai_agents" SET "waitTimeValue" = 1, "waitTimeUnit" = 'MINUTES' WHERE "waitTimeValue" = 2 AND "waitTimeUnit" = 'SECONDS';
