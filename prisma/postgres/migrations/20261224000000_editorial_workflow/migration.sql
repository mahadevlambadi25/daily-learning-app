-- Editorial workflow (draft -> pending review -> approved -> published).
-- Additive and nullable only: existing lessons and statuses are untouched.
ALTER TABLE "Lesson" ADD COLUMN "submittedAt" TIMESTAMP(3),
ADD COLUMN "submittedBy" TEXT,
ADD COLUMN "reviewedAt" TIMESTAMP(3),
ADD COLUMN "reviewedBy" TEXT,
ADD COLUMN "reviewFeedback" TEXT,
ADD COLUMN "publishedBy" TEXT;
