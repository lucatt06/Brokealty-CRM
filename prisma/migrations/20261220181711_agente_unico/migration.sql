-- AlterTable
ALTER TABLE "ai_agents" ADD COLUMN     "channelSettings" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "configHistory" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "defaultOwnerUserId" TEXT,
ADD COLUMN     "profile" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "agentSummary" TEXT,
ADD COLUMN     "agentSummaryAt" TIMESTAMP(3);
