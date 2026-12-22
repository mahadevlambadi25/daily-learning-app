import { AiProviderError, aiDraftSchema, DRAFT_INSTRUCTIONS, type AiDraft, type DraftProvider, type DraftRequest } from "./provider";

/**
 * Google Gemini via the REST `generateContent` endpoint with a JSON response schema.
 * Model is configurable (GEMINI_MODEL) because Google rotates model names.
 */
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
export const DEFAULT_MODEL = "gemini-2.5-flash";
export const FALLBACK_MODEL = "gemini-3.1-flash-lite";
const REQUEST_BUDGET_MS = 50_000; // stays under the 60s serverless function limit
const TRANSIENT_STATUSES = new Set([502, 503, 504]);

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    hook: { type: "STRING" },
    body: { type: "STRING" },
    takeaways: { type: "ARRAY", items: { type: "STRING" } },
    actionText: { type: "STRING" },
    sources: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { title: { type: "STRING" }, url: { type: "STRING" }, publisher: { type: "STRING" } },
        required: ["title"],
      },
    },
    claimsToVerify: { type: "ARRAY", items: { type: "STRING" } },
    questions: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          question: { type: "STRING" },
          options: { type: "ARRAY", items: { type: "STRING" } },
          correctIndex: { type: "INTEGER" },
          explanation: { type: "STRING" },
        },
        required: ["question", "options", "correctIndex", "explanation"],
      },
    },
  },
  required: ["title", "hook", "body", "takeaways", "actionText", "sources", "claimsToVerify", "questions"],
};

export function buildGeminiRequest(req: DraftRequest, model: string = process.env.GEMINI_MODEL || DEFAULT_MODEL) {
  const user = [
    `Topic: ${req.topicName}`,
    `Learning objective: ${req.objective}`,
    req.sourceNotes.trim() ? `Editor's source notes (reference material only):\n"""\n${req.sourceNotes.trim()}\n"""` : "No source notes were provided.",
  ].join("\n\n");
  return {
    systemInstruction: { parts: [{ text: DRAFT_INSTRUCTIONS }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: RESPONSE_SCHEMA,
      temperature: 0.7,
      maxOutputTokens: 8192,
      // Gemini 2.5 "thinks" before answering; uncapped it spent ~4,300 tokens (~30 s) on a
      // 200-word lesson. A small budget keeps drafts well inside the 50 s request limit.
      ...(model.startsWith("gemini-2.5") ? { thinkingConfig: { thinkingBudget: THINKING_BUDGET } } : {}),
    },
  };
}

/** Thinking tokens allowed for Gemini 2.5 models (2.5 Pro needs at least 128). */
export const THINKING_BUDGET = 512;

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string };
};

/** Extracts and validates the draft from a Gemini response body. */
export function parseGeminiResponse(json: GeminiResponse): AiDraft {
  if (json.promptFeedback?.blockReason) throw new AiProviderError(`The request was blocked (${json.promptFeedback.blockReason}). Try rewording the objective.`);
  const candidate = json.candidates?.[0];
  if (!candidate) throw new AiProviderError("The AI returned no draft. Please try again.");
  if (candidate.finishReason === "SAFETY") throw new AiProviderError("The AI declined this request for safety reasons. Try rewording the objective.");
  if (candidate.finishReason === "MAX_TOKENS") throw new AiProviderError("The draft was cut off. Try a narrower objective.");
  const text = (candidate.content?.parts ?? []).map((p) => p.text ?? "").join("");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new AiProviderError("The AI returned an unreadable draft. Please try again.");
  }
  const parsed = aiDraftSchema.safeParse(data);
  if (!parsed.success) throw new AiProviderError("The AI draft was incomplete. Please try again.");
  return parsed.data;
}

function mapGeminiHttpError(status: number): string {
  if (status === 429) return "The AI service is busy (rate limit). Try again in a minute.";
  if (TRANSIENT_STATUSES.has(status)) return "The AI model is temporarily overloaded. Please try again in a minute.";
  if (status === 401 || status === 403) return "The AI service rejected the API key. Check GEMINI_API_KEY.";
  if (status === 400 || status === 404) return "The AI service rejected the request. Check GEMINI_MODEL and the API key.";
  return "The AI service returned an error. Please try again.";
}

async function callGemini(apiKey: string, model: string, req: DraftRequest, timeoutMs: number): Promise<{ ok: true; json: GeminiResponse } | { ok: false; status: number }> {
  let res: Response;
  try {
    res = await fetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(buildGeminiRequest(req, model)),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    console.error("[ai] gemini request failed", model, err);
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      return { ok: false, status: 504 };
    }
    throw new AiProviderError("Couldn't reach the AI service. Please try again.");
  }
  const json = (await res.json().catch(() => ({}))) as GeminiResponse;
  if (!res.ok) {
    // Log details server-side; never forward provider error text (may include request data) to the client.
    console.error("[ai] gemini error", model, res.status, json.error?.message);
    return { ok: false, status: res.status };
  }
  return { ok: true, json };
}

export function geminiProvider(apiKey: string): DraftProvider {
  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const models = model !== FALLBACK_MODEL ? [model, FALLBACK_MODEL] : [model];
  return {
    name: `gemini:${model}`,
    async generate(req) {
      const deadline = Date.now() + REQUEST_BUDGET_MS;
      let firstStatus: number | null = null;
      for (let i = 0; i < models.length; i++) {
        const remaining = deadline - Date.now();
        if (remaining < 1_000) break;
        const result = await callGemini(apiKey, models[i], req, Math.min(35_000, remaining));
        if (result.ok) return parseGeminiResponse(result.json);
        firstStatus ??= result.status;
        if (!TRANSIENT_STATUSES.has(result.status)) {
          throw new AiProviderError(mapGeminiHttpError(firstStatus));
        }
      }
      throw new AiProviderError(mapGeminiHttpError(firstStatus ?? 503));
    },
  };
}
