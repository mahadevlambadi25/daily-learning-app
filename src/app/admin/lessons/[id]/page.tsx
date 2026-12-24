import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePageStaff } from "@/lib/auth/session";
import { getAuditTrail, getLessonForEdit, hasOtherReviewer } from "@/server/admin-lessons";
import { editorAccessFor, workflowInfoFor } from "@/server/editor-access";
import { getTopicCatalogue } from "@/server/topics";
import { LessonEditor, type EditorLesson } from "@/components/admin/lesson-editor";
import { Alert } from "@/components/ui";

export const metadata: Metadata = { title: "Edit lesson" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> };

export default async function EditLessonPage({ params, searchParams }: Props) {
  const [{ id }, { created }] = await Promise.all([params, searchParams]);
  const user = await requirePageStaff();
  const [lesson, topics, audit] = await Promise.all([getLessonForEdit(id), getTopicCatalogue(), getAuditTrail(id)]);
  if (!lesson) notFound();
  const [workflow, baseAccess] = [await workflowInfoFor(lesson), editorAccessFor(user, lesson)];
  const noOtherReviewer = baseAccess.reviewBlockedReason !== null && !(await hasOtherReviewer(user.id));
  const access = noOtherReviewer
    ? { ...baseAccess, reviewBlockedReason: `${baseAccess.reviewBlockedReason} No other reviewer exists yet: an admin can assign the Reviewer role in Admin → Users.` }
    : baseAccess;

  const initial: EditorLesson = {
    id: lesson.id,
    status: lesson.status,
    topicId: lesson.topicId,
    title: lesson.title,
    hook: lesson.hook,
    body: lesson.body,
    takeaways: [lesson.takeaway1, lesson.takeaway2, lesson.takeaway3],
    actionText: lesson.actionText,
    readTimeOverride: lesson.readTimeOverride ? String(lesson.readTimeMinutes) : "",
    tags: lesson.tags,
    editorNotes: lesson.editorNotes,
    rightsBasis: lesson.rightsBasis ?? "",
    requiresSources: lesson.requiresSources,
    isRepeatable: lesson.isRepeatable,
    sources: lesson.sources.map((s) => ({
      sourceTitle: s.sourceTitle,
      sourceUrl: s.sourceUrl ?? "",
      authorOrPublisher: s.authorOrPublisher ?? "",
      accessedAt: s.accessedAt ? s.accessedAt.toISOString().slice(0, 10) : "",
      rightsBasis: s.rightsBasis ?? "",
      reviewerNote: s.reviewerNote ?? "",
    })),
    questions: lesson.questions.map((q) => ({
      question: q.question,
      optionA: q.optionA,
      optionB: q.optionB,
      optionC: q.optionC,
      optionD: q.optionD,
      correctOption: q.correctOption as "a" | "b" | "c" | "d",
      explanation: q.explanation,
    })),
    scheduledAt: lesson.scheduledAt?.toISOString() ?? null,
    publishedAt: lesson.publishedAt?.toISOString() ?? null,
  };

  return (
    <div>
      <Link href="/admin" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Lessons
      </Link>
      <h1 className="mt-4 mb-6 font-display text-3xl font-semibold tracking-tight text-balance">{lesson.title}</h1>
      {created === "ai" ? (
        <Alert className="mb-6">
          AI draft created. Check every claim listed in Editor notes against a credible source, confirm or replace the suggested
          sources, choose a rights basis, then submit it for approval.
        </Alert>
      ) : (
        created && <Alert tone="success" className="mb-6">Draft created. Complete the checklist, then submit it for approval.</Alert>
      )}
      <LessonEditor
        initial={initial}
        topics={topics.map((t) => ({ id: t.id, name: t.name, slug: t.slug, iconKey: t.iconKey }))}
        access={access}
        workflow={workflow}
        audit={audit}
      />
    </div>
  );
}
