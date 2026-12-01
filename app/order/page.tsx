"use client";

import { useEffect, useMemo, useState } from "react";
import Script from "next/script";
import { Coffee, Loader2, Send, CheckCircle2, Clock, CreditCard } from "lucide-react";
import { MENU } from "@/lib/menu";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (res: any) => void) => void;
    };
  }
}

type ServiceType = "standard" | "no-rush" | "faculty-delivery";

interface Location {
  id: number;
  name: string;
}

interface ActiveOrder {
  token: string;
  orderId: number;
  item: string;
  customerName: string;
  status: string;
}

export default function CustomerOrderPage() {
  const [name, setName] = useState("");
  const [itemId, setItemId] = useState(MENU[0].id);
  const [serviceType, setServiceType] = useState<ServiceType>("standard");
  const [deliveryLocation, setDeliveryLocation] = useState<string>("");
  const [locations, setLocations] = useState<Location[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Active customer order tracked via unguessable token
  const [activeOrder, setActiveOrder] = useState<ActiveOrder | null>(null);

  const selectedItem = useMemo(() => MENU.find((m) => m.id === itemId)!, [itemId]);

  // Load locations for faculty delivery
  useEffect(() => {
    fetch("/api/delivery/locations")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.locations) {
          const locs = data.locations.filter((l: any) => l.id !== 0);
          setLocations(locs);
          if (locs.length > 0) {
            setDeliveryLocation(locs[0].name);
          }
        }
      })
      .catch(() => {});
  }, []);

  // Poll status for active order using unguessable token
  useEffect(() => {
    if (!activeOrder?.token) return;

    const pollStatus = async () => {
      try {
        const res = await fetch(`/api/order/status/${activeOrder.token}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.status && data.status !== activeOrder.status) {
          setActiveOrder((prev) => (prev ? { ...prev, status: data.status } : null));
        }
      } catch {
        // Retry next poll
      }
    };

    pollStatus();
    const interval = setInterval(pollStatus, 3000);
    return () => clearInterval(interval);
  }, [activeOrder?.token, activeOrder?.status]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Please enter your name.");
      return;
    }

    setSubmitting(true);
    setError(null);

    let priority = 2; // standard
    if (serviceType === "no-rush") priority = 3;
    if (serviceType === "faculty-delivery") priority = 1;

    const customerName = name.trim();

    try {
      const res = await fetch("/api/payment/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_name: customerName,
          item_id: selectedItem.id,
          priority,
          is_faculty_delivery: serviceType === "faculty-delivery",
          delivery_location: serviceType === "faculty-delivery" ? deliveryLocation : "",
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to initiate payment");

      setActiveOrder({
        token: data.token,
        orderId: data.order_id,
        item: selectedItem.name,
        customerName,
        status: "awaiting payment",
      });

      const RazorpayCtor = window.Razorpay;
      if (!RazorpayCtor) {
        throw new Error("Payment checkout script is still loading. Please try again.");
      }

      const rzp = new RazorpayCtor({
        key: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || data.key_id,
        amount: data.amount_paise,
        currency: data.currency,
        name: "Campus Grounds",
        description: selectedItem.name,
        order_id: data.razorpay_order_id,
        prefill: {
          name: customerName,
        },
        modal: {
          ondismiss: () => {
            setSubmitting(false);
          },
        },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const verifyRes = await fetch("/api/payment/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });
            const verifyData = await verifyRes.json();
            if (!verifyRes.ok) {
              throw new Error(verifyData.error ?? "Payment verification failed");
            }

            setActiveOrder({
              token: verifyData.token || data.token,
              orderId: data.order_id,
              item: selectedItem.name,
              customerName,
              status: "being prepared",
            });
            setName("");
          } catch (verifyErr: any) {
            setError(verifyErr.message ?? "Payment verification failed");
          } finally {
            setSubmitting(false);
          }
        },
      });

      rzp.on("payment.failed", (resp: any) => {
        setError(resp?.error?.description ?? "Payment failed. Please try again.");
        setSubmitting(false);
      });

      rzp.open();
    } catch (err: any) {
      setError(err.message ?? "Could not place order");
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
      <div className="mb-8">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-crema/80">
          Campus Grounds &middot; Order Counter
        </p>
        <h1 className="mt-2 font-display text-3xl font-semibold text-chalk sm:text-4xl">
          Order Fresh Coffee &amp; Bakery
        </h1>
        <p className="mt-2 font-body text-sm text-chalk-dim">
          Choose your favorite items, pay securely, and track your order live.
        </p>
      </div>

      {/* Active Order Status View */}
      {activeOrder && (
        <div className="mb-10 overflow-hidden rounded-2xl border border-crema/30 bg-board-soft p-6 shadow-lift">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs uppercase tracking-wider text-chalk-dim">
                  Your Order
                </span>
                <span className="font-mono text-sm font-semibold text-crema">
                  #{String(activeOrder.orderId).padStart(3, "0")}
                </span>
              </div>
              <h3 className="mt-1 font-display text-xl font-semibold text-chalk">
                {activeOrder.item}
              </h3>
              <p className="font-body text-xs text-chalk-dim">For {activeOrder.customerName}</p>
            </div>

            <div className="flex items-center gap-3">
              {activeOrder.status === "ready" ? (
                <div className="flex items-center gap-2 rounded-xl border border-stamp/60 bg-stamp/15 px-4 py-2.5 font-mono text-xs font-semibold uppercase tracking-wide text-stamp">
                  <CheckCircle2 size={16} />
                  Ready for Pickup
                </div>
              ) : activeOrder.status === "awaiting payment" ? (
                <div className="flex items-center gap-2 rounded-xl border border-board-line bg-board px-4 py-2.5 font-mono text-xs font-semibold uppercase tracking-wide text-chalk-dim">
                  <CreditCard size={16} />
                  Awaiting Payment
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-crema/40 bg-board px-4 py-2.5 font-mono text-xs font-semibold uppercase tracking-wide text-crema">
                  <Clock size={16} className="animate-spin" />
                  Being Prepared
                </div>
              )}

              <button
                onClick={() => setActiveOrder(null)}
                className="rounded-xl border border-board-line bg-board px-3 py-2 font-body text-xs text-chalk-dim hover:text-chalk"
              >
                New Order
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-[1.2fr_1fr]">
        {/* Order Form */}
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-5 rounded-2xl border border-board-line bg-board-soft p-6"
        >
          <div>
            <h2 className="font-display text-xl font-semibold text-chalk">Place Your Order</h2>
            <p className="mt-1 font-body text-xs text-chalk-dim">
              Orders are prepared fresh by our counter baristas.
            </p>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="font-mono text-[11px] uppercase tracking-wide text-chalk-dim">
              Your Name
            </span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Aanya Rao"
              required
              className="rounded-xl border border-board-line bg-board px-3.5 py-2.5 font-body text-sm text-chalk placeholder:text-chalk-dim/40 focus:border-crema/60 focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="font-mono text-[11px] uppercase tracking-wide text-chalk-dim">
              Choose Item
            </span>
            <select
              value={itemId}
              onChange={(e) => setItemId(e.target.value)}
              className="rounded-xl border border-board-line bg-board px-3.5 py-2.5 font-body text-sm text-chalk focus:border-crema/60 focus:outline-none"
            >
              {(["Coffee", "Tea", "Cold", "Bakery"] as const).map((cat) => (
                <optgroup key={cat} label={cat}>
                  {MENU.filter((m) => m.category === cat).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} — ₹{m.price}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-2">
            <span className="font-mono text-[11px] uppercase tracking-wide text-chalk-dim">
              Service Type
            </span>
            {(
              [
                { id: "standard", label: "Standard", desc: "Regular priority" },
                { id: "no-rush", label: "No rush", desc: "Low priority, relaxed wait" },
                { id: "faculty-delivery", label: "Faculty delivery", desc: "Priority delivery to department" },
              ] as const
            ).map((opt) => (
              <label
                key={opt.id}
                className="flex cursor-pointer items-center justify-between rounded-xl border border-board-line bg-board px-3.5 py-2.5 font-body text-sm text-chalk transition-colors hover:border-crema/40"
              >
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="service"
                    checked={serviceType === opt.id}
                    onChange={() => setServiceType(opt.id)}
                    className="accent-crema"
                  />
                  <span>{opt.label}</span>
                </div>
                <span className="font-mono text-[10px] text-chalk-dim/60">{opt.desc}</span>
              </label>
            ))}
          </div>

          {serviceType === "faculty-delivery" && (
            <label className="flex flex-col gap-1.5">
              <span className="font-mono text-[11px] uppercase tracking-wide text-chalk-dim">
                Delivery Location
              </span>
              <select
                value={deliveryLocation}
                onChange={(e) => setDeliveryLocation(e.target.value)}
                className="rounded-xl border border-board-line bg-board px-3.5 py-2.5 font-body text-sm text-chalk focus:border-crema/60 focus:outline-none"
              >
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.name}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {error && (
            <p className="rounded-xl border border-stamp/40 bg-stamp/10 px-3.5 py-2 font-mono text-xs text-chalk">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 inline-flex items-center justify-center gap-2 rounded-chip bg-crema px-5 py-3 font-body text-sm font-semibold text-espresso shadow-lift transition-transform hover:-translate-y-0.5 disabled:opacity-60"
          >
            {submitting ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            Place Order &middot; ₹{selectedItem.price}
          </button>
        </form>

        {/* Cafe Menu Showcase */}
        <div className="flex flex-col gap-4 rounded-2xl border border-board-line bg-board-soft p-6">
          <div className="flex items-center gap-2">
            <Coffee size={18} className="text-crema" />
            <h2 className="font-display text-xl font-semibold text-chalk">Today&apos;s Menu</h2>
          </div>
          <p className="font-body text-xs text-chalk-dim">
            Handcrafted beverages and freshly baked campus staples.
          </p>

          <div className="scrollbar-thin flex max-h-[460px] flex-col gap-3 overflow-y-auto pr-1">
            {MENU.map((item) => {
              const isSelected = item.id === itemId;
              return (
                <div
                  key={item.id}
                  onClick={() => setItemId(item.id)}
                  className={
                    "flex cursor-pointer items-center justify-between rounded-xl border p-3 transition-colors " +
                    (isSelected
                      ? "border-crema bg-board"
                      : "border-board-line bg-board/60 hover:border-crema/40")
                  }
                >
                  <div>
                    <p className="font-body text-sm font-medium text-chalk">{item.name}</p>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-chalk-dim/70">
                      {item.category}
                    </span>
                  </div>
                  <span className="font-mono text-sm font-semibold text-crema">₹{item.price}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </main>
  );
}
