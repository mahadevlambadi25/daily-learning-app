import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { requirePageAdmin } from "@/lib/auth/session";
import { listUsersWithRoles } from "@/server/roles";
import { RoleManager } from "@/components/admin/role-manager";
import { buttonClass, Input } from "@/components/ui";

export const metadata: Metadata = { title: "Users & roles" };
export const dynamic = "force-dynamic";

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const admin = await requirePageAdmin();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const result = await listUsersWithRoles(admin.id, { q: sp.q, page });
  const href = (p: number) => `/admin/users?${new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), page: String(p) })}`;

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Users &amp; roles</h1>
      <p className="mt-1 max-w-2xl text-muted">
        Choose what each person can do in the editorial workflow. Admin accounts are managed from the server and can&apos;t be changed here.
      </p>

      <form action="/admin/users" className="mt-6 flex max-w-xl gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input name="q" defaultValue={sp.q} placeholder="Search by email" aria-label="Search users by email" className="pl-11" />
        </div>
        <button type="submit" className={buttonClass("primary", "md")}>
          Search
        </button>
      </form>

      <p className="mt-6 text-sm text-muted" aria-live="polite">
        {result.total} user{result.total === 1 ? "" : "s"}
      </p>
      <RoleManager users={result.items} currentUserId={admin.id} />

      {result.pageCount > 1 && (
        <nav className="mt-6 flex items-center justify-center gap-3" aria-label="Pagination">
          {page > 1 && (
            <Link href={href(page - 1)} className={buttonClass("secondary", "sm")}>
              <ChevronLeft className="size-4" aria-hidden /> Previous
            </Link>
          )}
          <span className="text-sm text-muted">
            Page {result.page} of {result.pageCount}
          </span>
          {page < result.pageCount && (
            <Link href={href(page + 1)} className={buttonClass("secondary", "sm")}>
              Next <ChevronRight className="size-4" aria-hidden />
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
