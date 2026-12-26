"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Eye, Lock, MessageSquare, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { api } from "@/lib/client-api";
import { estimateReadTime, wordCount } from "@/lib/lesson-content";
import { ACTION_LABELS, ADMIN_OVERRIDE_WARNING, needsConfirmation, publishIssues } from "@/lib/lesson-workflow";
import { RIGHTS_BASES, RIGHTS_LABELS, type LessonAction } from "@/lib/validation";
import type { AuditEntry } from "@/server/admin-lessons";
import { Button, Card, cn, FieldError, Input, Label, Select, Textarea } from "../ui";
import { EMPTY_WORKFLOW, type EditorAccess, type EditorLesson, type EditorTopic, type Question, type Source, type WorkflowInfo } from "./editor-types";
import { LessonPreview } from "./lesson-preview";
import { PublishingPanel, type ActionExtra, type FlashMessage } from "./publishing-panel";
import { ReviewHistory } from "./review-history";
import { StatusBadge } from "./status-badge";
import { ConfirmDialog } from "./confirm-dialog";

export type { EditorLesson } from "./editor-types";

const emptySource = (): Source => ({ sourceTitle: "", sourceUrl: "", authorOrPublisher: "", accessedAt: new Date().toISOString().slice(0, 10), rightsBasis: "", reviewerNote: "" });
const emptyQuestion = (): Question => ({ question: "", optionA: "", optionB: "", optionC: "", optionD: "", correctOption: "a", explanation: "" });

function Counter({ value, max }: { value: number; max: number }) {
  return <span className={cn("text-xs tabular-nums", value > max ? "font-bold text-danger" : "text-muted")}>{value}/{max}</span>;
}

/** Convert an ISO timestamp to the value format of <input type="datetime-local"> in local time. */
function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Form field key (as the API names it) -> id of the element to scroll to. */
function fieldElementId(key: string): string {
  if (key.startsWith("takeaways.")) return `t${key.split(".")[1]}`;
  const map: Record<string, string> = { topicId: "topic", actionText: "action", rightsBasis: "rights", sources: "sources-section" };
  return map[key] ?? key;
}

function Section({
  step,
  title,
  description,
  done,
  action,
  children,
  id,
}: {
  step: number;
  title: string;
  description: string;
  done?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
  id?: string;
}) {
  return (
    <Card className="scroll-mt-24 overflow-hidden" {...(id ? { id } : {})}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-3 border-b border-line px-5 py-4 sm:flex-nowrap sm:px-6">
        <span
          className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold", done ? "bg-success-soft text-success" : "bg-surface-2 text-muted")}
          aria-label={done === undefined ? undefined : done ? "Complete" : "Incomplete"}
        >
          {done ? <CheckCircle2 className="size-4" aria-hidden /> : step}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-xl font-semibold">{title}</h2>
          <p className="text-sm text-muted">{description}</p>
        </div>
        {action && <div className="ml-10 sm:ml-0">{action}</div>}
      </div>
      <div className="space-y-5 px-5 py-5 sm:px-6 sm:py-6">{children}</div>
    </Card>
  );
}

export function LessonEditor({
  initial,
  topics,
  access,
  workflow = EMPTY_WORKFLOW,
  audit = [],
}: {
  initial: EditorLesson;
  topics: EditorTopic[];
  access: EditorAccess;
  workflow?: WorkflowInfo;
  audit?: AuditEntry[];
}) {
  const router = useRouter();
  const [form, setForm] = useState<EditorLesson>(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [tab, setTab] = useState<"edit" | "preview">("edit");
  const [scheduleAt, setScheduleAt] = useState(toLocalInput(initial.scheduledAt));
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showIssues, setShowIssues] = useState(false);
  const [message, setMessage] = useState<FlashMessage | null>(null);
  // Actions that must be confirmed in a dialog before anything is sent (publish, Admin Override).
  const [confirmAction, setConfirmAction] = useState<LessonAction | null>(null);

  // The status comes from the server (props), so it updates after every refresh.
  const status = initial.status;
  const dirty = JSON.stringify(form) !== saved;
  const words = wordCount(form.body);
  const autoReadTime = estimateReadTime(form.hook, form.body, ...form.takeaways, form.actionText);
  const issues = useMemo(
    () =>
      publishIssues({
        topicId: form.topicId,
        title: form.title,
        hook: form.hook,
        body: form.body,
        takeaway1: form.takeaways[0],
        takeaway2: form.takeaways[1],
        takeaway3: form.takeaways[2],
        actionText: form.actionText,
        rightsBasis: form.rightsBasis || null,
        requiresSources: form.requiresSources,
        sourcesCount: form.sources.filter((s) => s.sourceTitle.trim()).length,
      }),
    [form],
  );

  // Warn before leaving with unsaved work.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const set = <K extends keyof EditorLesson>(key: K, value: EditorLesson[K]) => setForm((f) => ({ ...f, [key]: value }));
  const setSource = (i: number, patch: Partial<Source>) => set("sources", form.sources.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const setQuestion = (i: number, patch: Partial<Question>) => set("questions", form.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  /** Server errors always show; the checklist's own messages show once a submit was attempted. */
  const err = (k: string) => errors[k] ?? (showIssues ? issues.fields[k] : undefined);
  const complete = (...keys: string[]) => keys.every((k) => !issues.fields[k]);

  function payload() {
    return {
      topicId: form.topicId,
      title: form.title,
      hook: form.hook,
      body: form.body,
      takeaways: form.takeaways,
      actionText: form.actionText,
      readTimeMinutes: form.readTimeOverride ? Number(form.readTimeOverride) : null,
      tags: form.tags,
      editorNotes: form.editorNotes,
      rightsBasis: form.rightsBasis || null,
      requiresSources: form.requiresSources,
      isRepeatable: form.isRepeatable,
      sources: form.sources
        .filter((s) => s.sourceTitle.trim() || s.sourceUrl.trim())
        .map((s) => ({ ...s, rightsBasis: s.rightsBasis || null, accessedAt: s.accessedAt || null })),
      questions: form.questions,
    };
  }

  function focusFirst(fields: Record<string, string>) {
    const first = Object.keys(fields).find((k) => k !== "_");
    if (!first) return;
    requestAnimationFrame(() => {
      const el = document.getElementById(fieldElementId(first));
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      (el as HTMLElement | null)?.focus?.({ preventScroll: true });
    });
  }

  /** Creates or updates the lesson. Returns its id on success. */
  async function persist(): Promise<string | null> {
    if (form.id && !dirty) return form.id;
    setErrors({});
    const res = form.id
      ? await api(`/api/admin/lessons/${form.id}`, { method: "PATCH", body: payload() })
      : await api<{ id: string }>("/api/admin/lessons", { method: "POST", body: payload() });
    if (!res.ok) {
      setErrors(res.fields ?? {});
      setMessage({ tone: "error", text: res.message });
      focusFirst(res.fields ?? {});
      return null;
    }
    setSaved(JSON.stringify(form));
    return form.id ?? (res.data as { id: string }).id;
  }

  async function save() {
    setBusy("save");
    setMessage(null);
    const wasNew = !form.id;
    const id = await persist();
    setBusy(null);
    if (!id) return;
    if (wasNew) {
      router.replace(`/admin/lessons/${id}?created=1`);
      return;
    }
    setMessage({ tone: "success", text: "Draft saved." });
    router.refresh();
  }

  async function runAction(action: LessonAction, extra: ActionExtra = {}) {
    if (action === "submit") {
      setShowIssues(true);
      if (issues.errors.length) {
        setMessage({ tone: "error", text: `Complete ${issues.errors.length} required item${issues.errors.length === 1 ? "" : "s"} before submitting.` });
        setTab("edit");
        focusFirst(issues.fields);
        return;
      }
    }
    if (needsConfirmation(action) && !extra.confirmed) {
      setConfirmAction(action);
      return;
    }
    if ((action === "archive" || action === "unpublish") && !confirm(`${ACTION_LABELS[action]}? Learners will stop receiving this lesson.`)) return;
    if (action === "return_to_draft" && !confirm("Return this lesson to draft? Any approval is cleared and it must be submitted again.")) return;

    let scheduledAtIso: string | undefined;
    if (action === "schedule" || action === "reschedule") {
      const parsed = scheduleAt ? new Date(scheduleAt) : null;
      if (!parsed || Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        setMessage({ tone: "error", text: "Choose a valid future date and time." });
        return;
      }
      scheduledAtIso = parsed.toISOString();
    }
    if (dirty && action !== "submit") {
      setMessage({ tone: "error", text: "Save your changes before changing status." });
      return;
    }

    setBusy(action);
    setMessage(null);
    // "Submit" saves any pending edits first (and creates the lesson if it is new).
    const wasNew = !form.id;
    const id = action === "submit" ? await persist() : (form.id ?? null);
    if (!id) {
      setBusy(null);
      return;
    }
    const res = await api<{ status: string; publishedAt?: string; live?: { live: boolean; lessonPath?: string } }>(`/api/admin/lessons/${id}/status`, {
      method: "POST",
      body: {
        action,
        ...(scheduledAtIso ? { scheduledAt: scheduledAtIso } : {}),
        ...(extra.comment?.trim() ? { comment: extra.comment.trim() } : {}),
        // Only ever sent after the admin confirmed in the dialog; the server refuses the override without it.
        ...(action === "admin_override_approve" && extra.confirmed ? { confirmOverride: true } : {}),
      },
    });
    setBusy(null);
    if (!res.ok) {
      setErrors(res.fields ?? {});
      setMessage({ tone: "error", text: res.message });
      focusFirst(res.fields ?? {});
      if (wasNew) router.replace(`/admin/lessons/${id}`);
      return;
    }
    const DONE: Partial<Record<LessonAction, string>> = {
      submit: "Submitted for approval. It is now in the review queue.",
      approve: "Lesson approved. A publisher can now publish it.",
      admin_override_approve: "Approved using Admin Override. This was recorded in the audit log. A publisher can now publish it.",
      request_changes: "Changes requested. The author can edit and resubmit.",
      publish: "Lesson published. It is now visible to learners.",
      schedule: "Publishing scheduled.",
    };
    if (action === "publish") {
      const when = new Date(res.data.publishedAt ?? Date.now()).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
      const live = res.data.live;
      setMessage({
        tone: "success",
        text: live?.live ? `Published on ${when}. Verified: learners can open it now.` : `Published on ${when}, but it is not reachable by learners yet. Check the topic is active.`,
        ...(live?.live && live.lessonPath ? { href: live.lessonPath, hrefLabel: "View as a learner" } : {}),
      });
    } else {
      setMessage({ tone: "success", text: DONE[action] ?? `${ACTION_LABELS[action]}: done.` });
    }
    setErrors({});
    if (wasNew) router.replace(`/admin/lessons/${id}`);
    else router.refresh();
  }

  async function addComment(comment: string): Promise<boolean> {
    if (!form.id) return false;
    setBusy("comment");
    setMessage(null);
    const res = await api(`/api/admin/lessons/${form.id}/comments`, { method: "POST", body: { comment } });
    setBusy(null);
    if (!res.ok) {
      setMessage({ tone: "error", text: res.message });
      return false;
    }
    setMessage({ tone: "success", text: "Comment added." });
    router.refresh();
    return true;
  }

  async function remove() {
    if (!form.id || !confirm("Delete this lesson permanently? This can't be undone.")) return;
    setBusy("delete");
    setMessage(null);
    const res = await api(`/api/admin/lessons/${form.id}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) {
      setMessage({ tone: "error", text: res.message });
      return;
    }
    router.push("/admin");
  }

  const deletable = !!form.id && access.canAuthor && (status === "draft" || status === "archived");
  const currentTopic = topics.find((t) => t.id === form.topicId);
  const quickAction: "submit" | "review" | "publish" | null = access.permitted.includes("submit")
    ? "submit"
    : access.permitted.includes("approve") || access.permitted.includes("request_changes")
      ? "review"
      : access.permitted.includes("publish")
        ? "publish"
        : null;
  const goToPanel = () => document.getElementById("publishing-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const started = showIssues || !!form.id;

  return (
    <div className="pb-28 lg:pb-0">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* ---------------- Form ---------------- */}
        <div className="min-w-0 space-y-6">
          {/* The panel sits below the form on small screens, so surface what matters here. */}
          {status === "changes_requested" && workflow.feedback && (
            <div className="rounded-3xl border border-danger/30 bg-danger-soft/60 p-5 text-sm lg:hidden">
              <p className="flex items-center gap-1.5 font-semibold text-danger">
                <MessageSquare className="size-4" aria-hidden /> Changes requested{workflow.reviewer ? ` by ${workflow.reviewer}` : ""}
              </p>
              <p className="mt-1.5 whitespace-pre-wrap">{workflow.feedback}</p>
            </div>
          )}
          {!access.canEdit && access.lockedReason && (
            <p className="flex items-start gap-2 rounded-3xl bg-surface-2 px-5 py-4 text-sm text-muted lg:hidden">
              <Lock className="mt-0.5 size-4 shrink-0" aria-hidden /> {access.lockedReason}
            </p>
          )}

          <div role="tablist" aria-label="Editor view" className="inline-flex rounded-full border border-line bg-surface p-1">
            {(
              [
                ["edit", access.canEdit ? "Edit" : "Content", Pencil],
                ["preview", "Preview", Eye],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                role="tab"
                type="button"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={cn("inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-semibold", tab === key ? "bg-ink text-bg" : "text-muted hover:text-ink")}
              >
                <Icon className="size-4" aria-hidden /> {label}
              </button>
            ))}
          </div>

          {tab === "preview" && <LessonPreview form={form} topic={currentTopic} />}

          <fieldset disabled={!access.canEdit} className={cn("min-w-0 space-y-6", tab === "preview" && "hidden")}>
            <Section step={1} title="Lesson content" description="What learners read: topic, title, hook and body." done={started ? complete("topicId", "title", "hook", "body") : undefined}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="topic">Primary topic</Label>
                  <Select id="topic" value={form.topicId} onChange={(e) => set("topicId", e.target.value)} aria-invalid={!!err("topicId") || undefined}>
                    <option value="">Choose a topic…</option>
                    {topics.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                  <FieldError>{err("topicId")}</FieldError>
                </div>
                <div>
                  <Label htmlFor="tags">
                    Tags <span className="font-normal text-muted">(optional, comma-separated)</span>
                  </Label>
                  <Input id="tags" value={form.tags} onChange={(e) => set("tags", e.target.value)} maxLength={200} />
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="title">Title</Label>
                  <Counter value={form.title.length} max={90} />
                </div>
                <Input id="title" value={form.title} onChange={(e) => set("title", e.target.value)} aria-invalid={!!err("title") || undefined} />
                <FieldError>{err("title")}</FieldError>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="hook">Hook</Label>
                  <Counter value={form.hook.length} max={300} />
                </div>
                <Textarea id="hook" rows={2} value={form.hook} onChange={(e) => set("hook", e.target.value)} aria-invalid={!!err("hook") || undefined} placeholder="1-2 sentences on why this lesson matters." />
                <FieldError>{err("hook")}</FieldError>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="body">Body</Label>
                  <span className={cn("text-xs tabular-nums", words && (words < 150 || words > 250) ? "font-bold text-accent" : "text-muted")}>
                    {words} words · target 150-250
                  </span>
                </div>
                <Textarea id="body" rows={14} value={form.body} onChange={(e) => set("body", e.target.value)} aria-invalid={!!err("body") || undefined} className="font-[inherit]" />
                <p className="mt-1.5 text-xs text-muted">Plain text. Separate paragraphs with a blank line; start lines with “- ” for a bullet list.</p>
                <FieldError>{err("body")}</FieldError>
              </div>
            </Section>

            <Section step={2} title="Takeaways & action" description="Exactly three key takeaways and one practical action." done={started ? complete("takeaways.0", "takeaways.1", "takeaways.2", "actionText") : undefined}>
              {form.takeaways.map((t, i) => (
                <div key={i}>
                  <div className="flex items-center justify-between">
                    <Label htmlFor={`t${i}`}>Key takeaway {i + 1}</Label>
                    <Counter value={t.length} max={160} />
                  </div>
                  <Input
                    id={`t${i}`}
                    value={t}
                    aria-invalid={!!err(`takeaways.${i}`) || undefined}
                    onChange={(e) => {
                      const next = [...form.takeaways] as [string, string, string];
                      next[i] = e.target.value;
                      set("takeaways", next);
                    }}
                  />
                  <FieldError>{err(`takeaways.${i}`)}</FieldError>
                </div>
              ))}
              <div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="action">Practical action</Label>
                  <Counter value={form.actionText.length} max={500} />
                </div>
                <Textarea id="action" rows={3} value={form.actionText} onChange={(e) => set("actionText", e.target.value)} aria-invalid={!!err("actionText") || undefined} placeholder="One safe, specific thing to try today." />
                <FieldError>{err("actionText")}</FieldError>
              </div>
              <div className="max-w-xs">
                <Label htmlFor="readTime">Read time (minutes)</Label>
                <Input id="readTime" type="number" min={1} max={30} value={form.readTimeOverride} placeholder={`Auto: ${autoReadTime}`} onChange={(e) => set("readTimeOverride", e.target.value)} />
                <p className="mt-1.5 text-xs text-muted">Leave blank to calculate at 200 words/minute.</p>
              </div>
            </Section>

            <Section
              id="sources-section"
              step={3}
              title="Sources & rights"
              description="Cite factual claims and confirm the rights basis."
              done={started ? complete("rightsBasis", "sources") : undefined}
              action={
                <Button type="button" variant="secondary" size="sm" onClick={() => set("sources", [...form.sources, emptySource()])} disabled={form.sources.length >= 10}>
                  <Plus className="size-4" aria-hidden /> Add source
                </Button>
              }
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="rights">Rights basis</Label>
                  <Select id="rights" value={form.rightsBasis} onChange={(e) => set("rightsBasis", e.target.value)} aria-invalid={!!err("rightsBasis") || undefined}>
                    <option value="">Not yet confirmed</option>
                    {RIGHTS_BASES.map((r) => (
                      <option key={r} value={r}>
                        {RIGHTS_LABELS[r]}
                      </option>
                    ))}
                  </Select>
                  <FieldError>{err("rightsBasis")}</FieldError>
                </div>
                <label className="flex items-center gap-3 self-end rounded-2xl border border-line px-4 py-3 text-sm">
                  <input type="checkbox" checked={form.requiresSources} onChange={(e) => set("requiresSources", e.target.checked)} className="size-4 accent-[var(--accent)]" />
                  Factual content: sources required
                </label>
              </div>
              <FieldError>{err("sources")}</FieldError>
              {form.sources.length === 0 && <p className="text-sm text-muted">No sources yet.</p>}
              {form.sources.map((s, i) => (
                <div key={i} className="space-y-3 rounded-2xl border border-line bg-surface-2/40 p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold">Source {i + 1}</p>
                    <button type="button" onClick={() => set("sources", form.sources.filter((_, j) => j !== i))} className="grid size-8 place-items-center rounded-full text-muted hover:bg-danger-soft hover:text-danger" aria-label={`Remove source ${i + 1}`}>
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input aria-label="Source title" placeholder="Title" value={s.sourceTitle} onChange={(e) => setSource(i, { sourceTitle: e.target.value })} />
                    <Input aria-label="Source URL" placeholder="https://…" type="url" value={s.sourceUrl} onChange={(e) => setSource(i, { sourceUrl: e.target.value })} />
                    <Input aria-label="Author or publisher" placeholder="Author / publisher" value={s.authorOrPublisher} onChange={(e) => setSource(i, { authorOrPublisher: e.target.value })} />
                    <Input aria-label="Accessed date" type="date" value={s.accessedAt} onChange={(e) => setSource(i, { accessedAt: e.target.value })} />
                    <Select aria-label="Source rights basis" value={s.rightsBasis} onChange={(e) => setSource(i, { rightsBasis: e.target.value })}>
                      <option value="">Rights basis (optional)</option>
                      {RIGHTS_BASES.map((r) => (
                        <option key={r} value={r}>
                          {RIGHTS_LABELS[r]}
                        </option>
                      ))}
                    </Select>
                    <Input aria-label="Reviewer note" placeholder="Reviewer note" value={s.reviewerNote} onChange={(e) => setSource(i, { reviewerNote: e.target.value })} />
                  </div>
                  <FieldError>{err(`sources.${i}.sourceTitle`) || err(`sources.${i}.sourceUrl`)}</FieldError>
                </div>
              ))}
            </Section>

            <Section
              step={4}
              title="Knowledge check"
              description="Optional: 1-3 multiple-choice questions, one correct answer each."
              action={
                <Button type="button" variant="secondary" size="sm" onClick={() => set("questions", [...form.questions, emptyQuestion()])} disabled={form.questions.length >= 3}>
                  <Plus className="size-4" aria-hidden /> Add question
                </Button>
              }
            >
              {form.questions.length === 0 && <p className="text-sm text-muted">No questions. Learners can still complete the lesson.</p>}
              {form.questions.map((q, i) => (
                <div key={i} className="space-y-3 rounded-2xl border border-line bg-surface-2/40 p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold">Question {i + 1}</p>
                    <button type="button" onClick={() => set("questions", form.questions.filter((_, j) => j !== i))} className="grid size-8 place-items-center rounded-full text-muted hover:bg-danger-soft hover:text-danger" aria-label={`Remove question ${i + 1}`}>
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                  <Input aria-label="Question" placeholder="Question" value={q.question} onChange={(e) => setQuestion(i, { question: e.target.value })} />
                  <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Options; select the correct answer">
                    {(["a", "b", "c", "d"] as const).map((k) => {
                      const field = `option${k.toUpperCase()}` as "optionA" | "optionB" | "optionC" | "optionD";
                      return (
                        <div key={k} className={cn("flex items-center gap-2 rounded-2xl border-2 p-1 pl-3", q.correctOption === k ? "border-success" : "border-transparent")}>
                          <input type="radio" name={`correct-${i}`} checked={q.correctOption === k} onChange={() => setQuestion(i, { correctOption: k })} aria-label={`Option ${k.toUpperCase()} is correct`} className="size-4 accent-[var(--success)]" />
                          <Input aria-label={`Option ${k.toUpperCase()}`} placeholder={`Option ${k.toUpperCase()}`} value={q[field]} onChange={(e) => setQuestion(i, { [field]: e.target.value } as Partial<Question>)} className="h-10" />
                        </div>
                      );
                    })}
                  </div>
                  <Input aria-label="Explanation" placeholder="Explanation shown after submitting" value={q.explanation} onChange={(e) => setQuestion(i, { explanation: e.target.value })} />
                  <FieldError>{Object.entries(errors).find(([k]) => k.startsWith(`questions.${i}.`))?.[1]}</FieldError>
                </div>
              ))}
            </Section>

            <Section step={5} title="Internal notes & settings" description="For editors only. Never shown to learners.">
              <div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="editorNotes">Editor notes</Label>
                  <Counter value={form.editorNotes.length} max={2000} />
                </div>
                <Textarea id="editorNotes" rows={form.editorNotes ? 6 : 3} value={form.editorNotes} onChange={(e) => set("editorNotes", e.target.value)} placeholder="Claims to check, open questions, context for the reviewer…" />
                <FieldError>{err("editorNotes")}</FieldError>
              </div>
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" checked={form.isRepeatable} onChange={(e) => set("isRepeatable", e.target.checked)} className="mt-0.5 size-4 accent-[var(--accent)]" />
                <span>
                  <span className="font-semibold">Evergreen / repeatable</span>
                  <span className="block text-muted">May be re-assigned to a learner after a 60-day cooldown when a topic runs out of fresh lessons.</span>
                </span>
              </label>
            </Section>
          </fieldset>
        </div>

        {/* ---------------- Sticky publishing panel ---------------- */}
        <aside id="publishing-panel" className="scroll-mt-24 space-y-4 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:self-start lg:overflow-y-auto lg:pr-1">
          <PublishingPanel
            lessonId={form.id}
            status={status}
            dirty={dirty}
            busy={busy}
            message={message}
            access={access}
            workflow={workflow}
            issues={issues}
            scheduleAt={scheduleAt}
            onScheduleAt={setScheduleAt}
            deletable={deletable}
            onSave={save}
            onPreview={() => {
              setTab("preview");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            onAction={runAction}
            onComment={addComment}
            onDelete={remove}
          />

          <Card className="space-y-3 p-5">
            <h2 className="text-sm font-semibold">Submission checklist</h2>
            {issues.errors.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-success">
                <CheckCircle2 className="size-4" aria-hidden /> All required content is complete.
              </p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {issues.errors.map((e) => (
                  <li key={e} className="flex gap-2 text-danger">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {e}
                  </li>
                ))}
              </ul>
            )}
            {issues.warnings.map((w) => (
              <p key={w} className="text-sm text-accent">
                {w}
              </p>
            ))}
          </Card>

          {form.id && (
            <Card className="p-5">
              <ReviewHistory entries={audit} />
              {audit.length === 0 && <p className="text-sm text-muted">No history yet.</p>}
            </Card>
          )}
        </aside>
      </div>

      {confirmAction === "publish" && (
        <ConfirmDialog
          title="Publish this lesson?"
          confirmLabel="Publish now"
          busy={busy === "publish"}
          onCancel={() => setConfirmAction(null)}
          onConfirm={async () => {
            await runAction("publish", { confirmed: true });
            setConfirmAction(null);
          }}
        >
          <p className="font-semibold break-words">{form.title}</p>
          <p className="text-muted">It becomes visible to all learners right away. You can unpublish it later.</p>
        </ConfirmDialog>
      )}
      {confirmAction === "admin_override_approve" && (
        <ConfirmDialog
          title="Admin Override Approval"
          confirmLabel="Confirm Admin Override"
          busy={busy === "admin_override_approve"}
          onCancel={() => setConfirmAction(null)}
          onConfirm={async () => {
            await runAction("admin_override_approve", { confirmed: true });
            setConfirmAction(null);
          }}
        >
          <p className="font-semibold break-words">{form.title}</p>
          <p className="rounded-2xl border border-amber-400/70 bg-amber-50 px-3.5 py-3 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">{ADMIN_OVERRIDE_WARNING}</p>
        </ConfirmDialog>
      )}

      {/* Mobile action bar: the full panel is below the form on small screens */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/90 px-4 py-3 backdrop-blur-xl lg:hidden">
        <div className="mx-auto flex max-w-xl items-center gap-2">
          <StatusBadge status={form.id ? status : "draft"} />
          <div className="ml-auto flex items-center gap-2">
            {dirty && (
              <span className="text-xs font-semibold text-accent" aria-live="polite">
                Unsaved
              </span>
            )}
            {access.canEdit && (
              <Button variant="secondary" size="sm" onClick={save} loading={busy === "save"} disabled={!!busy || (!dirty && !!form.id)}>
                <Save className="size-4" aria-hidden /> Save Draft
              </Button>
            )}
            {quickAction === "submit" && (
              <Button size="sm" onClick={() => runAction("submit")} loading={busy === "submit"} disabled={!!busy}>
                {status === "changes_requested" ? "Resubmit" : "Submit"}
              </Button>
            )}
            {(quickAction === "review" || quickAction === "publish") && (
              <Button size="sm" onClick={goToPanel}>
                {quickAction === "review" ? "Review" : "Publish"}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
