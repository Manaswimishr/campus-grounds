"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Armchair, LogOut, Route, Ticket } from "lucide-react";
import OrderPanel from "@/components/OrderPanel";
import SeatPanel from "@/components/SeatPanel";
import DeliveryPanel from "@/components/DeliveryPanel";

const TABS = [
  { id: "order", label: "Order & Queue", icon: Ticket },
  { id: "seats", label: "Find a Seat", icon: Armchair },
  { id: "delivery", label: "Delivery Route", icon: Route },
] as const;

type TabId = (typeof TABS)[number]["id"];

export default function CounterPage() {
  const router = useRouter();
  const [active, setActive] = useState<TabId>("order");
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch("/api/staff/logout", { method: "POST" });
      router.push("/staff-login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-6 py-12">
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-crema/80">
            The counter
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold text-chalk sm:text-4xl">
            Three windows. Pick one.
          </h1>
        </div>
        <button
          onClick={handleLogout}
          disabled={loggingOut}
          className="inline-flex items-center gap-2 rounded-chip border border-board-line bg-board-soft px-4 py-2 font-mono text-xs uppercase tracking-wider text-chalk-dim transition-colors hover:border-crema/40 hover:text-chalk disabled:opacity-60"
        >
          <LogOut size={14} />
          Sign out
        </button>
      </div>

      <div className="mb-8 flex w-full flex-col gap-2 rounded-2xl border border-board-line bg-board-soft p-1.5 sm:w-fit sm:flex-row">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = active === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActive(tab.id)}
              className={
                "flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 font-body text-sm font-medium transition-colors " +
                (isActive
                  ? "bg-crema text-espresso"
                  : "text-chalk-dim hover:bg-board hover:text-chalk")
              }
            >
              <Icon size={16} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {active === "order" && <OrderPanel />}
      {active === "seats" && <SeatPanel />}
      {active === "delivery" && <DeliveryPanel />}
    </main>
  );
}
