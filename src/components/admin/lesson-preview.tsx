"use client";

import { useMemo, useState } from "react";
import { Monitor, Smartphone } from "lucide-react";
import { estimateReadTime } from "@/lib/lesson-content";
import type { LearnerLesson } from "@/server/lessons";
import { LessonView } from "../lesson-view";
import { cn } from "../ui";
import type { EditorLesson, EditorTopic } from "./editor-types";

/** Learner-facing preview built from the current (even unsaved) form, with a device toggle. */
export function LessonPreview({ form, topic }: { form: EditorLesson; topic: EditorTopic | undefined }) {
  const [device, setDevice] = useState<"mobile" | "desktop">("mobile");

  const lesson: LearnerLesson = useMemo(
    () => ({
      id: form.id ?? "preview",
      title: form.title || "Untitled lesson",
      hook: form.hook,
      body: form.body,
      takeaways: form.takeaways.filter((t) => t.trim()),
      actionText: form.actionText,
      readTimeMinutes: form.readTimeOverride ? Number(form.readTimeOverride) : estimateReadTime(form.hook, form.body, ...form.takeaways, form.actionText),
      publishedAt: null,
      topic: { id: topic?.id ?? "", name: topic?.name ?? "No topic chosen", slug: topic?.slug ?? "", iconKey: topic?.iconKey ?? "brain" },
      sources: form.sources
        .filter((s) => s.sourceTitle.trim())
        .map((s, i) => ({ id: `s${i}`, title: s.sourceTitle, url: s.sourceUrl || null, publisher: s.authorOrPublisher || null })),
      questions: form.questions
        .filter((q) => q.question.trim())
        .map((q, i) => ({ id: `q${i}`, question: q.question, options: { a: q.optionA, b: q.optionB, c: q.optionC, d: q.optionD } })),
      completed: false,
      bookmarked: false,
    }),
    [form, topic],
  );

  const empty = !form.title.trim() && !form.body.trim();
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Exactly what learners will see. Updates as you type; nothing here is saved.</p>
        <div role="group" aria-label="Preview size" className="inline-flex rounded-full border border-line bg-surface p-1">
          {(
            [
              ["mobile", "Phone", Smartphone],
              ["desktop", "Desktop", Monitor],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setDevice(key)}
              aria-pressed={device === key}
              className={cn("inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold", device === key ? "bg-ink text-bg" : "text-muted hover:text-ink")}
            >
              <Icon className="size-4" aria-hidden /> {label}
            </button>
          ))}
        </div>
      </div>
      {empty ? (
        <p className="rounded-3xl border border-dashed border-line px-6 py-16 text-center text-muted">Start writing a title and body to see the preview.</p>
      ) : (
        <div className={cn("mx-auto overflow-hidden rounded-[2rem] border border-line bg-bg p-4 shadow-card sm:p-6", device === "mobile" ? "max-w-[420px]" : "max-w-3xl")}>
          <LessonView lesson={lesson} preview />
        </div>
      )}
    </div>
  );
}
