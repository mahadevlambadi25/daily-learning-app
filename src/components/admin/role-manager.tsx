"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { api } from "@/lib/client-api";
import { Alert, Button, cn } from "../ui";

const ROLES = [
  { key: "editor", label: "Editor", help: "Write and submit lessons" },
  { key: "reviewer", label: "Reviewer", help: "Approve or request changes" },
  { key: "publisher", label: "Publisher", help: "Publish approved lessons" },
] as const;
type RoleKey = (typeof ROLES)[number]["key"];

export type ManagedUser = { id: string; email: string; name: string | null; isAdmin: boolean; roles: RoleKey[]; createdAt: string };

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const describe = (roles: string[]) => (roles.length ? roles.map((r) => r[0].toUpperCase() + r.slice(1)).join(", ") : "Learner only (no staff access)");

export function RoleManager({ users, currentUserId }: { users: ManagedUser[]; currentUserId: string }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Record<string, RoleKey[]>>({});
  const [confirming, setConfirming] = useState<ManagedUser | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const roles = (u: ManagedUser) => draft[u.id] ?? u.roles;
  const changed = (u: ManagedUser) => !sameSet(roles(u), u.roles);

  useEffect(() => {
    if (!confirming) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && setConfirming(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming, busy]);

  function toggle(u: ManagedUser, key: RoleKey) {
    const cur = roles(u);
    setDraft({ ...draft, [u.id]: cur.includes(key) ? cur.filter((r) => r !== key) : [...cur, key] });
  }

  async function apply() {
    if (!confirming) return;
    const u = confirming;
    setBusy(true);
    const res = await api(`/api/admin/users/${u.id}/roles`, { method: "PUT", body: { roles: roles(u), confirm: true } });
    setBusy(false);
    setConfirming(null);
    if (!res.ok) {
      setMessage({ tone: "error", text: res.message });
      return;
    }
    setDraft(({ [u.id]: _drop, ...rest }) => rest);
    setMessage({ tone: "success", text: `${u.email} is now: ${describe(roles(u))}.` });
    router.refresh();
  }

  if (!users.length) return <p className="mt-3 rounded-3xl border border-line bg-surface p-10 text-center text-muted">No users match.</p>;

  return (
    <div className="mt-3">
      {message && (
        <div className="mb-3" aria-live="polite">
          <Alert tone={message.tone}>{message.text}</Alert>
        </div>
      )}
      <ul className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-surface">
        {users.map((u) => {
          const locked = u.isAdmin || u.id === currentUserId;
          return (
            <li key={u.id} className="grid gap-3 p-4 sm:px-5 lg:grid-cols-[minmax(0,1fr)_auto_auto] lg:items-center">
              <div className="min-w-0">
                <p className="truncate font-semibold">{u.email}</p>
                <p className="text-xs text-muted">
                  {u.name ? `${u.name} · ` : ""}
                  {u.isAdmin ? "Admin" : describe(u.roles)}
                </p>
              </div>
              {u.isAdmin ? (
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted">
                  <ShieldCheck className="size-4" aria-hidden /> Admin (all rights, managed on the server)
                </span>
              ) : (
                <fieldset disabled={locked} className="flex flex-wrap gap-2" aria-label={`Roles for ${u.email}`}>
                  {ROLES.map((r) => {
                    const on = roles(u).includes(r.key);
                    return (
                      <label key={r.key} title={r.help} className={cn("inline-flex cursor-pointer items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-semibold", on ? "border-ink bg-ink text-bg" : "border-line text-muted hover:text-ink", locked && "cursor-not-allowed opacity-60")}>
                        <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(u, r.key)} />
                        {r.label}
                      </label>
                    );
                  })}
                  {roles(u).length === 0 && <span className="self-center text-xs text-muted">Learner</span>}
                </fieldset>
              )}
              {!u.isAdmin && (
                <Button size="sm" variant={changed(u) ? "primary" : "secondary"} disabled={!changed(u) || locked} onClick={() => setConfirming(u)}>
                  Save roles
                </Button>
              )}
              {u.id === currentUserId && !u.isAdmin && <p className="text-xs text-muted lg:col-span-3">You can&apos;t change your own roles.</p>}
            </li>
          );
        })}
      </ul>

      {confirming && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-ink/50 p-4" onClick={() => !busy && setConfirming(null)}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="role-confirm-h" aria-describedby="role-confirm-d" onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-card">
            <h2 id="role-confirm-h" className="font-display text-xl font-semibold">
              Change permissions?
            </h2>
            <div id="role-confirm-d" className="mt-3 space-y-2 text-sm">
              <p className="font-semibold break-words">{confirming.email}</p>
              <p>
                <span className="text-muted">Now: </span>
                {describe(confirming.roles)}
              </p>
              <p>
                <span className="text-muted">Will be: </span>
                <strong>{describe(roles(confirming))}</strong>
              </p>
              <p className="text-muted">This takes effect immediately and is recorded in the audit log.{roles(confirming).length === 0 && " Their staff sessions will be signed out."}</p>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <Button ref={cancelRef} variant="secondary" onClick={() => setConfirming(null)} disabled={busy}>
                Cancel
              </Button>
              <Button onClick={apply} loading={busy}>
                Confirm change
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
