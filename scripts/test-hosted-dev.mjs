#!/usr/bin/env node
/**
 * STEP 4A-2 — orders E2E against the HOSTED Supabase DEV project.
 *
 * Everything runs through the exact production transport (`next start` +
 * supabase-js with the secret key) — no local Postgres involved.
 *
 * Requires web7/.env.local to hold the hosted DEV values (see
 * scripts/swap-env-local.py hosted) and `npm run build` to have run WITH
 * those values (NEXT_PUBLIC_* are baked into the client bundle at build
 * time). DATABASE_URL must NOT be set.
 *
 * Covers (Part C2):
 *   - validation rejects (nothing created), phone normalisation
 *   - happy path: order rows, number format, price snapshot, stock
 *     decrement, order_events — verified through the secret-key client
 *   - prices always re-read inside the database
 *   - insufficient stock ("Only N left", nothing created)
 *   - idempotency: sequential + concurrent retries create exactly ONE order
 *   - concurrency: stock 3, five parallel orders, exactly 3 succeed
 *   - rate limit + honeypot
 *   - RLS with the PUBLISHABLE key: cannot read orders / order_items /
 *     order_events; sees ONLY active products
 *   - cleanup: test orders deleted, stock restored to the seed values
 *
 * NOTE: RESEND_API_KEY is blanked for the whole run — this suite must
 * never email the owner. The single real owner email is verified by a
 * separate one-off run.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { startNext, stopNext } from "./lib/test-server.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 3260;
const BASE = `http://127.0.0.1:${PORT}`;

/** Minimal .env.local reader (values are never printed). */
function readEnvLocal() {
  const file = path.join(REPO, ".env.local");
  const env = {};
  for (const line of fs.readFileSync(file, "utf-8").split("\n")) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  return env;
}

const envFile = readEnvLocal();
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? envFile.NEXT_PUBLIC_SUPABASE_URL;
const PUBLISHABLE =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? envFile.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SECRET =
  process.env.SUPABASE_SECRET_KEY ?? envFile.SUPABASE_SECRET_KEY;

assert.ok(SUPABASE_URL && PUBLISHABLE && SECRET, "hosted dev values missing from .env.local");
assert.ok(
  !envFile.DATABASE_URL && !process.env.DATABASE_URL,
  "DATABASE_URL must NOT be set for the hosted run (production transport only)"
);

const admin = createClient(SUPABASE_URL, SECRET, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = createClient(SUPABASE_URL, PUBLISHABLE, {
  auth: { persistSession: false, autoRefreshToken: false },
});

let passed = 0;
let failed = 0;
function test(name, fn) {
  return fn()
    .then(() => {
      passed++;
      console.log(`  PASS  ${name}`);
    })
    .catch((error) => {
      failed++;
      console.log(`  FAIL  ${name}`);
      console.log(`        ${error.message}`);
    });
}

let ipCounter = 200;
const nextIp = () => `10.88.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
const TEST_PHONE = "254712345678";

async function post(body, ip) {
  const headers = { "content-type": "application/json", "x-forwarded-for": ip ?? nextIp() };
  return fetch(`${BASE}/api/orders`, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const run = async () => {
  // ---- setup: find the seeded options, reset stock, clear old test orders ----
  const { data: options, error: optError } = await admin
    .from("product_options")
    .select("id, option_key, price_kes, stock_quantity")
    .order("option_key");
  assert.ok(!optError, `could not read options: ${optError?.message}`);
  const o1 = options.find((o) => o.option_key === "1kg");
  const o2 = options.find((o) => o.option_key === "2kg");
  assert.ok(o1 && o2, "seeded options not found — the owner must run migrations 0001-0004");

  console.log("== setup: reset stock, remove earlier test orders ==");
  await admin.from("product_options").update({ stock_quantity: 50 }).eq("option_key", "1kg");
  await admin.from("product_options").update({ stock_quantity: 50 }).eq("option_key", "2kg");
  await admin.from("orders").delete().eq("phone", TEST_PHONE);

  const server = await startNext({
    port: PORT,
    env: {
      // never email the owner from this suite
      RESEND_API_KEY: "",
    },
  });

  const orderCount = async () => {
    const { count } = await admin.from("orders").select("id", { count: "exact", head: true });
    return count ?? 0;
  };
  const stock = async (key) => {
    const { data } = await admin.from("product_options").select("stock_quantity").eq("option_key", key).single();
    return data.stock_quantity;
  };
  const valid = (over = {}) => ({
    name: "Jane Wanjiku",
    phone: "0712 345 678",
    email: "jane@example.com",
    area: "Kilimani",
    addressDetails: "House 4B, blue gate opposite the primary school",
    notes: "extra spicy, please",
    consent: true,
    paymentMethod: "pay_on_delivery",
    items: [{ optionId: o1.id, quantity: 1 }],
    idempotencyKey: crypto.randomUUID(),
    companyWebsite: "",
    ...over,
  });

  try {
    console.log("== validation (nothing is created) ==");
    const rejects = [
      ["bad phone", { phone: "12345" }],
      ["missing consent", { consent: false }],
      ["unknown option id", { items: [{ optionId: crypto.randomUUID(), quantity: 1 }] }],
      ["price tampering inside an item", { items: [{ optionId: o1.id, quantity: 1, unitPriceKes: 1 }] }],
      ["unknown top-level field", { adminFlag: true }],
      ["area outside the list", { area: "Mombasa" }],
    ];
    for (const [label, over] of rejects) {
      await test(`rejects ${label} (400, nothing created)`, async () => {
        const before = await orderCount();
        const res = await post(valid(over));
        assert.equal(res.status, 400, `expected 400, got ${res.status}`);
        assert.equal(await orderCount(), before);
      });
    }

    console.log("== phone normalisation (end to end) ==");
    for (const [raw, expected] of [
      ["0712 345 678", TEST_PHONE],
      ["+254712345678", TEST_PHONE],
      ["254712345678", TEST_PHONE],
      ["0112345678", "254112345678"],
    ]) {
      await test(`'${raw}' stored as ${expected}`, async () => {
        const res = await post(valid({ phone: raw }));
        const body = await res.json().catch(() => ({}));
        assert.equal(res.status, 201, JSON.stringify(body));
        const { data } = await admin
          .from("orders")
          .select("phone")
          .eq("order_number", body.order.orderNumber)
          .single();
        assert.equal(data.phone, expected);
      });
    }

    console.log("== happy path (verified through the secret-key client) ==");
    await test("order created: number, snapshot, stock decrement, event", async () => {
      const before = await orderCount();
      const stockBefore = await stock("1kg");
      const res = await post(valid({ items: [{ optionId: o1.id, quantity: 2 }] }));
      const body = await res.json().catch(() => ({}));
      assert.equal(res.status, 201, JSON.stringify(body));
      assert.match(body.order.orderNumber, /^LF-\d{8}-\d{4}$/);
      assert.equal(body.order.subtotalKes, 800);
      assert.ok(!("id" in body.order), "server internals leaked");

      const { data: order } = await admin
        .from("orders")
        .select("id, status, payment_method, payment_status, consent_given, subtotal_kes, area, notes")
        .eq("order_number", body.order.orderNumber)
        .single();
      assert.equal(order.status, "new");
      assert.equal(order.payment_method, "pay_on_delivery");
      assert.equal(order.payment_status, "unpaid");
      assert.equal(order.consent_given, true);
      assert.equal(order.subtotal_kes, 800);
      assert.equal(order.area, "Kilimani");
      assert.equal(order.notes, "extra spicy, please");

      const { data: items } = await admin
        .from("order_items")
        .select("product_name, option_label, unit_price_kes, quantity, line_total_kes")
        .eq("order_id", order.id);
      assert.equal(items.length, 1);
      assert.equal(items[0].product_name, "Fried Omena");
      assert.equal(items[0].option_label, "1 kg");
      assert.equal(items[0].unit_price_kes, 400);
      assert.equal(items[0].line_total_kes, 800);

      const { data: events } = await admin.from("order_events").select("type").eq("order_id", order.id);
      assert.ok(events.some((e) => e.type === "created"));

      assert.equal(await stock("1kg"), stockBefore - 2);
      assert.equal(await orderCount(), before + 1);
    });

    console.log("== prices always come from the database ==");
    await test("server re-reads the price (client cannot set one)", async () => {
      await admin.from("product_options").update({ price_kes: 999 }).eq("option_key", "1kg");
      const res = await post(valid());
      const body = await res.json().catch(() => ({}));
      assert.equal(res.status, 201, JSON.stringify(body));
      assert.equal(body.order.subtotalKes, 999);
      await admin.from("product_options").update({ price_kes: 400 }).eq("option_key", "1kg");
    });

    console.log("== insufficient stock ==");
    await test("qty 5 with stock 2 -> 'Only 2 left', nothing created", async () => {
      await admin.from("product_options").update({ stock_quantity: 2 }).eq("option_key", "2kg");
      const before = await orderCount();
      const res = await post(valid({ items: [{ optionId: o2.id, quantity: 5 }] }));
      const body = await res.json().catch(() => ({}));
      assert.equal(res.status, 409, JSON.stringify(body));
      assert.equal(body.code, "insufficient_stock");
      assert.ok(body.message.includes("Only 2 left"), body.message);
      assert.equal(await orderCount(), before);
      assert.equal(await stock("2kg"), 2);
      await admin.from("product_options").update({ stock_quantity: 50 }).eq("option_key", "2kg");
    });

    console.log("== idempotency (a retry can never create two orders) ==");
    await test("same key retried sequentially -> ONE order, same number", async () => {
      const key = crypto.randomUUID();
      const first = await post(valid({ idempotencyKey: key }));
      const second = await post(valid({ idempotencyKey: key }));
      const b1 = await first.json().catch(() => ({}));
      const b2 = await second.json().catch(() => ({}));
      assert.equal(first.status, 201, JSON.stringify(b1));
      assert.equal(second.status, 201, JSON.stringify(b2));
      assert.equal(b1.order.orderNumber, b2.order.orderNumber);
    });

    await test("same key fired CONCURRENTLY -> exactly ONE order", async () => {
      const key = crypto.randomUUID();
      const ip = nextIp(); // same IP for both — still under the rate limit
      const [a, b] = await Promise.all([post(valid({ idempotencyKey: key }), ip), post(valid({ idempotencyKey: key }), ip)]);
      const numbers = new Set();
      for (const res of [a, b]) {
        assert.ok([200, 201, 409].includes(res.status), `status ${res.status}`);
        if (res.status !== 409) numbers.add((await res.json()).order.orderNumber);
      }
      assert.equal(numbers.size, 1, `expected one order, got ${[...numbers].join(", ")}`);
    });

    console.log("== concurrency: never oversell, never below zero ==");
    await test("stock 3, five simultaneous orders -> exactly 3 succeed, stock 0", async () => {
      await admin.from("product_options").update({ stock_quantity: 3 }).eq("option_key", "1kg");
      const results = await Promise.all(
        Array.from({ length: 5 }, () => post(valid({ items: [{ optionId: o1.id, quantity: 1 }] })))
      );
      const statuses = results.map((r) => r.status).sort();
      assert.deepEqual(statuses, [201, 201, 201, 409, 409], `statuses: ${statuses.join(",")}`);
      assert.equal(await stock("1kg"), 0);
      await admin.from("product_options").update({ stock_quantity: 50 }).eq("option_key", "1kg");
    });

    console.log("== honeypot and rate limit ==");
    await test("honeypot filled -> 400, nothing created", async () => {
      const before = await orderCount();
      const res = await post(valid({ companyWebsite: "http://spam.example" }));
      assert.equal(res.status, 400);
      assert.equal(await orderCount(), before);
    });

    await test("6th order attempt from one IP within 10 min -> 429", async () => {
      const ip = nextIp();
      for (let i = 0; i < 5; i++) {
        const res = await post(valid({ companyWebsite: "spam" }), ip);
        assert.equal(res.status, 400);
      }
      const blocked = await post(valid(), ip);
      assert.equal(blocked.status, 429);
      const body = await blocked.json();
      assert.ok(/Too many orders/i.test(body.message));
      const other = await post(valid());
      assert.equal(other.status, 201, await other.text());
    });

    console.log("== RLS with the publishable key ==");
    await test("publishable key CANNOT read orders / order_items / order_events", async () => {
      // There are test orders in the tables right now — the anon-level key
      // must see none of them (RLS denies everything on these tables).
      const { data: orders, error: oErr } = await anon.from("orders").select("id");
      assert.ok(!oErr || oErr.code === "42501", `unexpected error ${oErr?.message}`);
      assert.equal((orders ?? []).length, 0, "publishable key saw order rows");
      const { data: items } = await anon.from("order_items").select("id");
      assert.equal((items ?? []).length, 0, "publishable key saw order item rows");
      const { data: events } = await anon.from("order_events").select("id");
      assert.equal((events ?? []).length, 0, "publishable key saw order event rows");
    });

    await test("publishable key sees ONLY active products", async () => {
      const { data: active } = await anon.from("products").select("slug, is_active");
      assert.ok(active.every((p) => p.is_active === true), "anon saw an inactive product");
      assert.ok(active.some((p) => p.slug === "fried-omena"), "active product missing to anon");

      // temporary inactive product must be invisible to the public key
      const { data: hidden } = await admin
        .from("products")
        .insert({
          slug: `rls-probe-${Date.now()}`,
          name: "RLS probe",
          tagline: "temporary",
          description: "temporary",
          highlights: [],
          images: [],
          is_active: false,
        })
        .select("id")
        .single();
      const { data: after } = await anon.from("products").select("slug, is_active");
      assert.ok(after.every((p) => p.is_active === true), "RLS policy leak: inactive product visible");
      await admin.from("products").delete().eq("id", hidden.id);
    });

    console.log("== cleanup: test orders removed, stock restored ==");
    await test("leaves stock at 50 and no test orders behind", async () => {
      await admin.from("orders").delete().eq("phone", TEST_PHONE);
      // deleting an order does not (and must not) restore stock — reset it
      // explicitly so the dev project is left exactly as seeded.
      await admin.from("product_options").update({ stock_quantity: 50 }).eq("option_key", "1kg");
      await admin.from("product_options").update({ stock_quantity: 50 }).eq("option_key", "2kg");
      assert.equal(await stock("1kg"), 50);
      assert.equal(await stock("2kg"), 50);
      const { count } = await admin.from("orders").select("id", { count: "exact", head: true }).eq("phone", TEST_PHONE);
      assert.equal(count, 0);
    });
  } finally {
    await stopNext(server);
  }

  console.log("");
  if (failed === 0) {
    console.log(`ALL ${passed} HOSTED-DEV TESTS PASSED`);
    process.exit(0);
  }
  console.log(`${passed} passed, ${failed} FAILED`);
  process.exit(1);
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
