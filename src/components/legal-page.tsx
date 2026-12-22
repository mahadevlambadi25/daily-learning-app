import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { MarketingHeader } from "./marketing-header";
import { SiteFooter } from "./site-footer";

/** Shared shell for Terms / Privacy / Disclaimer (accessible without authentication). */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <>
      <MarketingHeader />
      <main id="main" className="mx-auto max-w-3xl px-4 pt-32 pb-20 sm:px-6">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Back to home
        </Link>
        <h1 className="mt-6 font-display text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-2 text-sm text-muted">Last updated {updated}</p>
        <div className="mt-10 space-y-6 leading-relaxed [&_h2]:mt-10 [&_h2]:font-display [&_h2]:text-2xl [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-2">
          {children}
        </div>
        <nav aria-label="Related policies" className="mt-14 flex flex-wrap gap-x-6 gap-y-2 border-t border-line pt-6 text-sm font-semibold text-accent">
          <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
          <Link href="/terms" className="hover:underline">Terms of Use</Link>
          <Link href="/disclaimer" className="hover:underline">Content disclaimer</Link>
        </nav>
      </main>
      <SiteFooter />
    </>
  );
}
