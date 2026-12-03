-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "dndChannels" TEXT[] DEFAULT ARRAY[]::TEXT[];
