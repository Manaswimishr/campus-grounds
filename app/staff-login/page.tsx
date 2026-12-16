"use client";

import { useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { KeyRound, Loader2, ArrowRight, ShieldAlert } from "lucide-react";

function StaffLoginForm() {
  const searchParams = useSearchParams();
  const rawFrom = searchParams.get("from") || "/counter";
  const from = rawFrom.startsWith("/") && !rawFrom.startsWith("//") ? rawFrom : "/counter";

  const [pin, setPin] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) {
      setError("Please enter the staff PIN.");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/staff/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: pin.trim() }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error ?? `Authentication failed (${res.status})`);
      }

      // Full navigation ensures the browser sends the newly set httpOnly cookie
      // and avoids stale client-side prefetch cache redirects in production.
      window.location.assign(from);
    } catch (err: any) {
      setError(err.message ?? "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-6 py-16">
      <div className="rounded-3xl border border-board-line bg-board-soft p-8 shadow-lift">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-espresso-soft text-crema">
            <KeyRound size={22} />
          </div>
          <div>
            <h1 className="font-display text-2xl font-semibold text-chalk">Staff Access</h1>
            <p className="font-body text-xs text-chalk-dim">Enter staff PIN to manage the counter</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <label className="flex flex-col gap-1.5">
            <span className="font-mono text-[11px] uppercase tracking-wider text-chalk-dim">
              Staff PIN
            </span>
            <input
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="••••"
              maxLength={12}
              autoFocus
              className="rounded-xl border border-board-line bg-board px-4 py-3 font-mono text-lg tracking-widest text-chalk placeholder:text-chalk-dim/40 focus:border-crema/60 focus:outline-none"
            />
          </label>

          {error && (
            <div className="flex items-start gap-2.5 rounded-xl border border-stamp/40 bg-stamp/10 p-3 text-xs text-chalk">
              <ShieldAlert size={16} className="shrink-0 text-stamp" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="mt-2 inline-flex items-center justify-center gap-2 rounded-chip bg-crema px-5 py-3 font-body text-sm font-semibold text-espresso shadow-lift transition-transform hover:-translate-y-0.5 disabled:opacity-60"
          >
            {loading ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <>
                Unlock Counter
                <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>

        <div className="mt-8 border-t border-board-line pt-4 text-center">
          <Link
            href="/order"
            className="font-body text-xs text-chalk-dim hover:text-chalk hover:underline"
          >
            ← Are you a customer? Go to order page
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function StaffLoginPage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-chalk-dim">Loading...</div>}>
      <StaffLoginForm />
    </Suspense>
  );
}
