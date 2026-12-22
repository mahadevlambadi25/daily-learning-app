import type { Metadata } from "next";
import { APP_NAME, supportEmail } from "@/lib/config";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = {
  title: "Content disclaimer",
  description: `Educational scope, AI-assisted drafting disclosure, source attribution, and correction reporting for ${APP_NAME}.`,
};

export default function DisclaimerPage() {
  return (
    <LegalPage title="Content disclaimer" updated="22 December 2026">
      <p>
        {APP_NAME} lessons are short, original explanations written for general education. They are designed as practical starting
        points, not complete, clinical, or personalised guidance.
      </p>
      <h2>Not professional advice</h2>
      <ul>
        <li>Health, nutrition, fitness, sleep, and mental-health lessons are not medical advice. Consult a qualified professional for personal health decisions.</li>
        <li>Money, budgeting, and investing lessons are not financial or tax advice and do not recommend specific financial products.</li>
        <li>First-aid lessons are not a substitute for certified training. In an emergency, contact your local emergency number immediately.</li>
        <li>Legal, workplace, and safety lessons are general information, not legal representation or formal compliance advice.</li>
      </ul>
      <p>
        If you are in crisis or thinking about harming yourself, please contact local emergency services or a crisis helpline right away.
      </p>
      <h2>How lessons are created (including AI-assisted drafts)</h2>
      <p>
        Lessons are written in plain language and cite external references under &ldquo;Sources &amp; further reading&rdquo;. AI tools may
        be used to assist with drafting, and editors review facts, sources, and rights before publishing new material. We do not
        reproduce copyrighted book chapters, paywalled articles, or audiobook recordings.
      </p>
      <h2>Report an issue</h2>
      <p>
        If you spot a factual inaccuracy, broken reference, or rights concern, please email{" "}
        <a className="font-semibold underline" href={`mailto:${supportEmail()}`}>
          {supportEmail()}
        </a>{" "}
        and we will review it promptly.
      </p>
    </LegalPage>
  );
}
