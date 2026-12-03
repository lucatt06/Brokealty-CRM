-- AlterTable
ALTER TABLE "bro_messages" ALTER COLUMN "leadId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "bro_messages_workspaceId_userId_createdAt_idx" ON "bro_messages"("workspaceId", "userId", "createdAt");
