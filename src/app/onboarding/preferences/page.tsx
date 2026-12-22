import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/auth/session";
import { getActiveTopicIds } from "@/server/users";
import { emailDeliveryMode } from "@/server/email";
import { PreferencesForm } from "@/components/preferences-form";
import { OnboardingSteps } from "@/components/onboarding-steps";
import { Reveal } from "@/components/motion";

export const metadata: Metadata = { title: "Your preferences" };

export default async function OnboardingPreferencesPage() {
  const user = await requirePageUser({ onboarded: false });
  if ((await getActiveTopicIds(user.id)).length === 0) redirect("/onboarding/topics");
  return (
    <div className="max-w-2xl">
      <OnboardingSteps current={1} />
      <Reveal>
        <h1 className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">When do you want your lessons?</h1>
        <p className="mt-3 text-lg text-muted">Pick a time that suits your day. You can change it later in Settings.</p>
      </Reveal>
      <Reveal delay={100} className="mt-10 rounded-3xl border border-line bg-surface p-6 shadow-card sm:p-8">
        <PreferencesForm initial={user.profile} mode="onboarding" emailMode={emailDeliveryMode()} />
      </Reveal>
    </div>
  );
}
