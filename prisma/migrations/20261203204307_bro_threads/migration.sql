-- AlterTable
ALTER TABLE "bro_messages" ADD COLUMN     "threadId" TEXT;

-- CreateTable
CREATE TABLE "bro_threads" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bro_threads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bro_threads_workspaceId_userId_updatedAt_idx" ON "bro_threads"("workspaceId", "userId", "updatedAt");

-- AddForeignKey
ALTER TABLE "bro_messages" ADD CONSTRAINT "bro_messages_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "bro_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
