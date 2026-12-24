-- Editorial workflow (draft -> pending review -> approved -> published).
-- Additive and nullable only: existing lessons and statuses are untouched.
ALTER TABLE "Lesson" ADD COLUMN "submittedAt" DATETIME;
ALTER TABLE "Lesson" ADD COLUMN "submittedBy" TEXT;
ALTER TABLE "Lesson" ADD COLUMN "reviewedAt" DATETIME;
ALTER TABLE "Lesson" ADD COLUMN "reviewedBy" TEXT;
ALTER TABLE "Lesson" ADD COLUMN "reviewFeedback" TEXT;
ALTER TABLE "Lesson" ADD COLUMN "publishedBy" TEXT;
