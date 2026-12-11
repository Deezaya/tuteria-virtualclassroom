-- Optional file attached to a chat message. All columns are nullable, so existing
-- messages and the currently deployed backend keep working unchanged.
ALTER TABLE "chat_messages"
ADD COLUMN "attachmentKey" TEXT,
ADD COLUMN "attachmentName" TEXT,
ADD COLUMN "attachmentMime" TEXT,
ADD COLUMN "attachmentSize" INTEGER;
