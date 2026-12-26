import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePageStaff } from "@/lib/auth/session";
import { getTopicCatalogue } from "@/server/topics";
import { LessonEditor, type EditorLesson } from "@/components/admin/lesson-editor";
import { AiDraftPanel } from "@/components/admin/ai-draft-panel";
import { getDraftProvider } from "@/server/ai";
import { Alert } from "@/components/ui";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "New lesson" };

export default async function NewLessonPage() {
  const user = await requirePageStaff();
  const topics = await getTopicCatalogue();
  const topicOptions = topics.map((t) => ({ id: t.id, name: t.name, slug: t.slug, iconKey: t.iconKey }));
  const { canAuthor, canReview, canPublish } = user.caps;
  const blank: EditorLesson = {
    status: "draft",
    topicId: "",
    title: "",
    hook: "",
    body: "",
    takeaways: ["", "", ""],
    actionText: "",
    readTimeOverride: "",
    tags: "",
    editorNotes: "",
    rightsBasis: "original",
    requiresSources: true,
    isRepeatable: false,
    sources: [],
    questions: [],
    scheduledAt: null,
    publishedAt: null,
  };
  return (
    <div>
      <Link href="/admin" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Lessons
      </Link>
      <div className="mt-4 mb-6">
        <h1 className="font-display text-3xl font-semibold tracking-tight">New lesson</h1>
        <p className="mt-1 text-muted">Draft, submit for approval, then a publisher makes it live. Nothing reaches learners until it is approved and published.</p>
      </div>
      {!canAuthor ? (
        <Alert tone="error">Your role can&apos;t create lessons. Ask an admin for the editor role.</Alert>
      ) : (
        <>
          <AiDraftPanel topics={topicOptions} configured={getDraftProvider() !== null} />
          <LessonEditor
            initial={blank}
            topics={topicOptions}
            access={{ canAuthor, canReview, canPublish, canEdit: true, permitted: ["submit"], reviewBlockedReason: null, canManageUsers: user.isAdmin, lockedReason: null }}
          />
        </>
      )}
    </div>
  );
}
