# Campus Grounds

A campus cafe's order counter, rebuilt as a serverless-ready Next.js system.

Three classic data structures run the core workflows: a **priority queue** (binary min-heap) decides whose ticket gets made next, a **breadth-first search** finds the nearest free table, and **Dijkstra's algorithm** finds the shortest hallway to deliver coffee to a department, lab, or faculty lounge.

This started as a C++ backend with no frontend (see [`legacy-cpp-backend/`](./legacy-cpp-backend)) and has been rebuilt in TypeScript + Next.js with Turso (libSQL) persistence, separated customer/staff interfaces, and Razorpay Test Mode payments.

## Architecture

- **Database as the single source of truth.** All state (orders, seat occupancy, delivery routing logs, and staff PIN rate limits) is persisted in Turso (`@libsql/client`) using SQLite dialect (`lib/schema.sql`), with automatic fallback to `file:./data/local.db` when `TURSO_DATABASE_URL` is unset. Remote `libsql://` and `https://` URLs use the `@libsql/client/web` HTTP client so Vercel serverless builds require no native bindings.
- **Stateless per-request algorithm execution.** Serverless functions do not share memory across requests or instances. On each queue request, `OrderQueueManager` loads unserved paid orders from the database and rebuilds the `MinHeap` (`lib/minHeap.ts`). `SeatingManager` loads current seat occupancy from the `seats` table before running BFS.
- **Atomic claiming & concurrency safety.**
  - Serving the next order (`OrderQueueManager.serveNextOrder`) uses a conditional `UPDATE orders SET status = 'served' WHERE id = ? AND status = 'queued' AND payment_status IN ('paid', 'paid_at_counter')` and retries with a fresh database load if a concurrent worker claimed the top ticket first.
  - Claiming a seat (`SeatingManager.findNearestFreeSeat` / `occupySeat`) uses a conditional `INSERT ... ON CONFLICT(row, col) DO UPDATE SET occupied = 1 WHERE occupied = 0` so two concurrent requests cannot claim the same table; BFS automatically advances to the next-nearest free seat on contention.
- **Idempotent lazy migrations.** Schema creation (`CREATE TABLE IF NOT EXISTS`) and guarded `ALTER TABLE` column additions run once per process via a cached promise in `lib/db.ts`.

## Customer / Staff Split

- **Customer Portal (`/order`)**
  - Displays the menu from `lib/menu.ts`, customer name input, and service type (`Standard`, `No rush`, or `Faculty delivery` with building location).
  - Tracks only the customer's own order via an unguessable UUID `token` polling `GET /api/order/status/[id]` (returns only `{ status }`: `awaiting payment`, `being prepared`, or `ready`).
  - Customers cannot view the live queue, serve orders, inspect/modify the seat grid, or run delivery routing.
- **Staff Counter (`/counter` & `/staff-login`)**
  - Protected by `STAFF_PIN` authentication, a `/staff-login` page, and a 12-hour HMAC-SHA256 `httpOnly` (`sameSite=lax`, `secure` in production) session cookie signed with `STAFF_SESSION_SECRET`.
  - **Edge Middleware (`middleware.ts`)** verifies cookie signature and expiry with Web Crypto before requests reach `/counter`, `/api/order/add`, `/api/order/serve`, `/api/order/queue`, `/api/seat/*`, or `/api/delivery/route`.
  - Every staff API handler also enforces `requireStaff()` in depth and fails closed if `STAFF_PIN` or `STAFF_SESSION_SECRET` is unset.
  - Failed PIN attempts are rate-limited per IP in the `pin_attempts` table (5 failed tries trigger a 5-minute lockout).
  - Walk-up orders placed by staff via `/api/order/add` are marked `paid_at_counter`. Public endpoints (`/`, `/order`, `/api/stats`, `/api/delivery/locations`, `/api/order/status/[id]`) remain accessible without a staff session.

## Payment Flow (Razorpay Test Mode Only)

Online customer orders on `/order` require verified Razorpay Test Mode payment (`RAZORPAY_KEY_ID` must start with `rzp_test_`; payment routes run on the Node runtime and refuse to run with non-test keys):

1. **Create order (`POST /api/payment/create-order`)**: Validates the menu item ID, computes the price in paise strictly on the server from `lib/menu.ts` (ignoring any client-sent amount), creates a Razorpay order, and stores the ticket in `orders` with `payment_status = "pending"`. Pending orders are hidden from `/api/order/queue`, `queueSize()`, and `serveNextOrder()`.
2. **Checkout (`/order`)**: Loads Razorpay Checkout via `next/script` and opens the modal with the returned `razorpay_order_id`.
3. **Verify (`POST /api/payment/verify`)**: Verifies the HMAC-SHA256 signature of `razorpay_order_id|razorpay_payment_id` against `RAZORPAY_KEY_SECRET` using timing-safe comparison (`crypto.timingSafeEqual`). On success, atomically and idempotently updates `payment_status = "paid"` and stores `razorpay_payment_id`, making the ticket eligible for the staff priority queue.
4. **Order ready email**: When staff serve the order via `POST /api/order/serve`, `lib/notify.ts` sends an order-ready email via Resend if configured.

## Environment Variables

Set these in `.env` locally or in your Vercel project settings (see `.env.example` for the template):

- `TURSO_DATABASE_URL`
- `TURSO_AUTH_TOKEN`
- `STAFF_PIN`
- `STAFF_SESSION_SECRET`
- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- `NEXT_PUBLIC_RAZORPAY_KEY_ID`
- `RESEND_API_KEY`
- `NOTIFY_EMAIL`

## Run Locally & Test

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

Run the Jest test suite (always runs against isolated local SQLite databases and ignores `TURSO_*` environment variables):

```bash
npm test
```

Build for production:

```bash
npm run build
```

## Project Layout

```
app/
  page.tsx                        landing page linking to /order and /counter
  order/page.tsx                  customer order & Razorpay checkout + live status polling
  counter/page.tsx                PIN-protected staff dashboard (queue / seats / delivery)
  staff-login/page.tsx            staff PIN login page
  api/
    order/add/route.ts            staff-only walk-up ticket creation (paid_at_counter)
    order/queue/route.ts          staff-only paid queue snapshot
    order/serve/route.ts          staff-only atomic serve + Resend email notification
    order/status/[id]/route.ts    public token-based customer order status
    payment/create-order/route.ts server-priced Razorpay test-mode order creation
    payment/verify/route.ts       timing-safe HMAC signature verification
    seat/*                        staff-only BFS seat finder & grid management
    delivery/*                    locations list + staff-only Dijkstra delivery routing
    staff/login, logout           PIN auth with DB-backed IP rate limiting
    stats/route.ts                public cafe summary stats
lib/
  db.ts                           Turso/local libSQL client & guarded schema migrations
  schema.sql                      SQLite DDL for orders, seats, delivery_requests, pin_attempts
  orderQueue.ts                   min-heap priority queue backed by DB
  seating.ts                      BFS seat finder backed by DB
  delivery.ts                     Dijkstra shortest-path router backed by DB
  minHeap.ts                      binary min-heap implementation
  payments.ts                     server-side pricing, test-mode guard, HMAC verification
  auth.ts / token.ts              timing-safe PIN verification, rate limiter, Web Crypto tokens
  notify.ts                       Resend order-ready email sender
  __tests__/                      Jest test suites (local SQLite, ignores TURSO_*)
middleware.ts                     Edge runtime staff session verification
```
