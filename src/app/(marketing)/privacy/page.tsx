import type { Metadata } from "next";
import { APP_NAME, supportEmail } from "@/lib/config";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: `How ${APP_NAME} collects, uses, and deletes account, learning, cookie, email, and push notification data.`,
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="22 December 2026">
      <p>{APP_NAME} collects only the information needed to run your personalised daily learning feed and the notifications you opt into.</p>
      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account details:</strong> email address, a one-way hashed password, and an optional display name.
        </li>
        <li>
          <strong>Learning preferences:</strong> chosen topics, IANA timezone, preferred delivery time, and your daily-email and reminder switches.
        </li>
        <li>
          <strong>Learning activity:</strong> lessons assigned to your feed, opened, completed, and bookmarked, plus your quiz answers and streaks.
        </li>
        <li>
          <strong>Push notification subscriptions (optional):</strong> if you turn on browser reminders on a device, we store that device&apos;s Web Push endpoint, encryption keys, and browser user agent.
        </li>
        <li>
          <strong>First-party product analytics:</strong> basic usage events (such as sign-ups, lesson opens, completions, and email delivery status) stored in our own database. We do not use third-party advertising trackers or sell your data.
        </li>
      </ul>
      <h2>How we use your data</h2>
      <ul>
        <li>To generate your daily lesson feed in your local timezone and keep bookmarks and progress synced across devices.</li>
        <li>To send daily digest emails (only when you opt in) and device push reminders (only when enabled on that device).</li>
        <li>To send single-use, time-limited password-reset links when requested from the forgot-password page.</li>
        <li>To monitor reliability and improve topic coverage.</li>
      </ul>
      <h2>Cookies and sessions</h2>
      <p>
        {APP_NAME} uses one strictly necessary HTTP-only session cookie (<code>dl_session</code>, <code>SameSite=Lax</code>) to keep
        you signed in (up to 30 days for learners and 24 hours for admins). We do not set third-party advertising or cross-site
        tracking cookies.
      </p>
      <h2>Email and push notifications</h2>
      <ul>
        <li>
          <strong>Daily emails:</strong> off by default. Every daily digest includes a one-click unsubscribe link, and you can turn emails
          off anytime in Settings.
        </li>
        <li>
          <strong>Password resets:</strong> transactional emails sent only when a reset is requested; links expire after 1 hour.
        </li>
        <li>
          <strong>Web Push reminders:</strong> sent through your browser&apos;s push service when enabled per device. You can turn them off in
          Settings or your browser permissions, and expired subscriptions are removed automatically.
        </li>
      </ul>
      <h2>Read-aloud</h2>
      <p>Listening uses your browser&apos;s built-in speech synthesis on your device. {APP_NAME} does not record or transmit audio.</p>
      <h2>Retention and account deletion</h2>
      <p>
        We keep your account data while your account remains active. Deleting your account from Settings permanently removes your
        account, active sessions, profile, topic selections, deliveries, progress, bookmarks, quiz attempts, notification logs, and
        push subscriptions; anonymised analytics counts without your user ID may be retained.
      </p>
      <h2>Security</h2>
      <p>
        Passwords are stored using salted <code>scrypt</code> hashes, sessions are verified server-side, mutating requests check
        same-origin headers, and production traffic uses HTTPS.
      </p>
      <h2>Contact</h2>
      <p>
        For privacy questions or data requests, email{" "}
        <a className="font-semibold underline" href={`mailto:${supportEmail()}`}>
          {supportEmail()}
        </a>
        .
      </p>
    </LegalPage>
  );
}
