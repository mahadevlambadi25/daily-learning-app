"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ChevronDown, ShieldCheck, Sparkles } from "lucide-react";
import { api } from "@/lib/client-api";
import { Alert, Button, Card, cn, FieldError, Label, Select, Textarea } from "../ui";

const EXAMPLES = [
  "Explain the 50/30/20 budgeting rule and when it doesn't fit",
  "Teach the Pomodoro technique and how to adapt it",
  "Show how to build a simple evening wind-down routine",
];

const STAGES = ["Reading your brief…", "Drafting the lesson…", "Listing claims to verify…", "Saving as a draft…"];

/** "Generate draft" (PRD P1): topic + objective + source notes -> a Draft for human review. */
export function AiDraftPanel({ topics, configured }: { topics: { id: string; name: string }[]; configured: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [form, setForm] = useState({ topicId: "", objective: "", sourceNotes: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState(0);

  // Gemini takes 10-30s; cycling through what is happening makes the wait feel (and be) understood.
  useEffect(() => {
    if (!loading) return;
    setStage(0);
    const t = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length - 1)), 6000);
    return () => clearInterval(t);
  }, [loading]);

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setErrors({});
    setError(null);
    const res = await api<{ id: string }>("/api/admin/lessons/generate", { method: "POST", body: form });
    if (res.ok) {
      router.push(`/admin/lessons/${res.data.id}?created=ai`);
      return;
    }
    setLoading(false);
    setErrors(res.fields ?? {});
    setError(res.message);
  }

  return (
    <Card className="mb-8 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="ai-panel-body"
        className="flex w-full items-start gap-3 border-b border-line bg-accent-soft/60 px-5 py-4 text-left sm:px-6"
      >
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-accent text-white">
          <Sparkles className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-xl font-semibold">Start with an AI draft</span>
          <span className="mt-0.5 block text-sm text-muted">
            Gemini writes a first draft in the lesson format and lists the claims to check. It&apos;s saved as a Draft; an editor must verify it and a reviewer must approve it.
          </span>
        </span>
        <ChevronDown className={cn("mt-1.5 size-5 shrink-0 text-muted transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      <div id="ai-panel-body" hidden={!open}>
        {!configured ? (
          <p className="px-6 py-5 text-sm text-muted">
            AI drafting is off. Set <code className="rounded bg-surface-2 px-1.5 py-0.5">GEMINI_API_KEY</code> in the server environment to enable it, or write the lesson below.
          </p>
        ) : (
          <form onSubmit={generate} className="grid gap-5 px-5 py-5 sm:px-6 sm:py-6 md:grid-cols-2">
            <div>
              <Label htmlFor="ai-topic">Topic</Label>
              <Select id="ai-topic" value={form.topicId} onChange={(e) => setForm({ ...form, topicId: e.target.value })} required disabled={loading}>
                <option value="">Choose a topic…</option>
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
              <FieldError>{errors.topicId}</FieldError>
            </div>
            <div>
              <div className="flex items-center justify-between">
                <Label htmlFor="ai-objective">Learning objective</Label>
                <span className="mb-1.5 text-xs text-muted tabular-nums">{form.objective.length}/300</span>
              </div>
              <Textarea
                id="ai-objective"
                rows={2}
                maxLength={300}
                value={form.objective}
                onChange={(e) => setForm({ ...form, objective: e.target.value })}
                placeholder="What should a learner be able to do after this lesson?"
                required
                disabled={loading}
              />
              <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Example objectives">
                {EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    disabled={loading}
                    onClick={() => setForm({ ...form, objective: ex })}
                    className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:border-accent hover:text-ink"
                  >
                    {ex.length > 44 ? `${ex.slice(0, 42)}…` : ex}
                  </button>
                ))}
              </div>
              <FieldError>{errors.objective}</FieldError>
            </div>
            <div className="md:col-span-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="ai-notes">
                  Source notes <span className="font-normal text-muted">(optional: facts, links or excerpts you trust)</span>
                </Label>
                <span className="mb-1.5 text-xs text-muted tabular-nums">{form.sourceNotes.length}/4000</span>
              </div>
              <Textarea id="ai-notes" rows={4} maxLength={4000} value={form.sourceNotes} onChange={(e) => setForm({ ...form, sourceNotes: e.target.value })} disabled={loading} placeholder="Paste trusted facts or links. The draft will stay close to them." />
              <FieldError>{errors.sourceNotes}</FieldError>
            </div>
            {error && !Object.keys(errors).length && (
              <Alert tone="error" className="md:col-span-2">
                {error}
              </Alert>
            )}
            <div className="flex flex-wrap items-center gap-4 md:col-span-2">
              <Button type="submit" loading={loading}>
                <Sparkles className="size-4" aria-hidden /> {loading ? "Writing draft…" : "Generate draft"}
              </Button>
              {loading ? (
                <p className="text-sm text-muted" role="status" aria-live="polite">
                  {STAGES[stage]} <span className="text-xs">This usually takes 10-30 seconds. Please keep this tab open.</span>
                </p>
              ) : (
                <p className="flex items-center gap-1.5 text-xs text-muted">
                  <ShieldCheck className="size-4" aria-hidden /> Never published automatically. Rights basis is left empty on purpose.
                </p>
              )}
            </div>
          </form>
        )}
      </div>
      <div className="px-5 py-3 text-center text-xs text-muted sm:px-6">Prefer to write it yourself? Use the editor below.</div>
    </Card>
  );
}
