import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME, supportEmail } from "@/lib/config";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = {
  title: "Terms of Use",
  description: `Account responsibilities, acceptable use, content rules, and service terms for ${APP_NAME}.`,
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Use" updated="22 December 2026">
      <p>
        These terms govern your access to and use of {APP_NAME}. By creating an account or using the service, you agree to these terms
        and our{" "}
        <Link href="/privacy" className="font-semibold underline">
          Privacy Policy
        </Link>
        .
      </p>
      <h2>Your account and responsibilities</h2>
      <ul>
        <li>Provide an accurate email address and keep your password confidential.</li>
        <li>You are responsible for activity under your account; notify us promptly if you suspect unauthorised access.</li>
        <li>You can update your email or push preferences or delete your account anytime from Settings.</li>
      </ul>
      <h2>Educational content and rights</h2>
      <p>
        Lessons are short educational summaries for general information only and are not professional, medical, financial, legal, or
        psychological advice. Please read our{" "}
        <Link href="/disclaimer" className="font-semibold underline">
          Content disclaimer
        </Link>
        .
      </p>
      <p>
        Original lesson text and app materials belong to or are licensed to {APP_NAME}. You may read lessons for personal learning and
        share links, but you may not bulk-copy, scrape, or republish lessons commercially without permission.
      </p>
      <h2>Acceptable use</h2>
      <ul>
        <li>Do not attempt to access another user&apos;s data, administrative routes, or internal job endpoints.</li>
        <li>Do not automate sign-ups, overload the service, or interfere with security controls.</li>
      </ul>
      <h2>Service availability and changes</h2>
      <p>
        We may update lessons, features, or these terms over time and will notify users of material changes. {APP_NAME} is provided
        &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without warranties of uninterrupted uptime.
      </p>
      <h2>Contact</h2>
      <p>
        Questions about these terms? Email{" "}
        <a className="font-semibold underline" href={`mailto:${supportEmail()}`}>
          {supportEmail()}
        </a>
        .
      </p>
    </LegalPage>
  );
}
