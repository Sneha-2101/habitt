import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { cleanupM1TestRows, createTestProduct, createTestUser } from "../helpers/fixtures";
import { buildOrderConfirmationDedupeKey, ORDER_CONFIRMATION_OUTBOX_TYPE } from "@/lib/orders/order-confirmation-outbox";

const mockSendOrderConfirmationEmail = vi.fn();

vi.mock("@/lib/email", () => ({
  sendOrderConfirmationEmail: (...args: unknown[]) => mockSendOrderConfirmationEmail(...args),
  sendShipmentNotificationEmail: vi.fn().mockResolvedValue({ success: true }),
  sendOutForDeliveryEmail: vi.fn().mockResolvedValue({ success: true }),
  sendDeliveredEmail: vi.fn().mockResolvedValue({ success: true }),
  sendTicketEventEmail: vi.fn().mockResolvedValue({ success: true }),
  sendNewsletterWelcomeEmail: vi.fn().mockResolvedValue({ success: true }),
  sendWalletExpiryWarningEmail: vi.fn().mockResolvedValue({ success: true }),
}));

let mockSessionUser: { id: string; email: string; role: string } | null = null;
vi.mock("@/lib/sessions", () => ({
  getSessionUser: vi.fn(async () => mockSessionUser),
}));

vi.mock("@/lib/ratelimit", () => ({
  limit: vi.fn(async () => ({ ok: true, retryAfterSec: 0 })),
}));

import { markOrderPaid } from "@/lib/orders/mark-paid";
import { processOutboxBatch } from "@/lib/outbox/process";
import { POST as createOrderPost } from "@/app/api/checkout/create-order/route";

describe("direct_t129_order_confirmation_outbox", () => {
  beforeAll(async () => {
    await cleanupM1TestRows();
  });

  afterAll(async () => {
    await cleanupM1TestRows();
  });

  it("(1) markOrderPaid enqueues ORDER_CONFIRMATION in same tx and rolls back together", async () => {
    const user = await createTestUser();
    const { product, variants } = await createTestProduct({
      status: "ACTIVE",
      price: 100000,
      variants: [{ size: "M", stock: 5 }],
    });

    const orderId = "m1test_t129_ord_rollback";
    await prisma.order.create({
      data: {
        id: orderId,
        displayId: "m1test_T129_RB",
        userId: user.id,
        customerName: "M1Test T129",
        customerEmail: "m1test_t129@example.com",
        customerPhone: "9999999129",
        shippingAddress: { line1: "1 Test St", city: "Mumbai", state: "MH", pincode: "400001" },
        subtotal: 100000,
        total: 100000,
        paymentMethod: "RAZORPAY",
        paymentStatus: "PENDING",
        fulfilmentStatus: "CREATED",
        items: {
          create: [
            {
              productId: product.id,
              variantId: variants[0].id,
              name: product.name,
              size: "M",
              unitPrice: 100000,
              qty: 1,
            },
          ],
        },
      },
    });

    // Simulated rollback: no order paid => no outbox row
    await expect(
      prisma.$transaction(async (tx) => {
        await markOrderPaid(tx, orderId, "pay_m1test_t129_rb");
        throw new Error("Simulated rollback");
      })
    ).rejects.toThrow("Simulated rollback");

    const rolledBackOrder = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(rolledBackOrder.paymentStatus).toBe("PENDING");
    expect(
      await prisma.eventOutbox.findUnique({ where: { dedupeKey: buildOrderConfirmationDedupeKey(orderId) } })
    ).toBeNull();

    // Committed markOrderPaid enqueues exactly once
    await prisma.$transaction(async (tx) => {
      const res = await markOrderPaid(tx, orderId, "pay_m1test_t129_ok");
      expect(res.updated).toBe(true);
    });

    const outboxRows = await prisma.eventOutbox.findMany({
      where: { dedupeKey: buildOrderConfirmationDedupeKey(orderId) },
    });
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0].type).toBe(ORDER_CONFIRMATION_OUTBOX_TYPE);
  });

  it("(2) COD create-order enqueues one row; (3)-(5) processing sends once, deduplicates, and retries on failure", async () => {
    const user = await createTestUser();
    mockSessionUser = { id: user.id, email: user.email || "m1test_t129_cod@example.com", role: "CUSTOMER" };

    const { product, variants } = await createTestProduct({
      status: "ACTIVE",
      price: 100000,
      variants: [{ size: "L", stock: 5 }],
    });

    const req = new Request("http://localhost:3000/api/checkout/create-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        idempotencyKey: globalThis.crypto.randomUUID(),
        items: [{ productId: product.id, variantId: variants[0].id, qty: 1 }],
        customerName: "M1Test COD",
        customerEmail: "m1test_t129_cod@example.com",
        customerPhone: "9999999129",
        shippingAddress: { line1: "1 Test St", city: "Mumbai", state: "MH", pincode: "400001" },
        paymentMethod: "COD",
        useStoreCredit: false,
      }),
    });

    const res = await createOrderPost(req);
    if (res.status !== 200) throw new Error("create-order " + res.status + ": " + (await res.clone().text()));
    const body = await res.json();
    const codOrderId = body.orderId as string;
    expect(codOrderId).toBeTruthy();

    const dedupeKey = buildOrderConfirmationDedupeKey(codOrderId);
    const codJobs = await prisma.eventOutbox.findMany({ where: { dedupeKey } });
    expect(codJobs).toHaveLength(1);
    expect(codJobs[0].type).toBe(ORDER_CONFIRMATION_OUTBOX_TYPE);

    // (5) Failing sender leaves row retriable (PENDING, attempts: 1)
    let failCodOnce = true; mockSendOrderConfirmationEmail.mockImplementation(async (id: unknown) => { if (id === codOrderId && failCodOnce) { failCodOnce = false; throw new Error("Resend 503"); } return { success: true }; });
    await processOutboxBatch(25);

    const afterFail = await prisma.eventOutbox.findUniqueOrThrow({ where: { dedupeKey } });
    expect(afterFail.status).toBe("PENDING");
    expect(afterFail.attempts).toBe(1);

    // Make immediately eligible for retry
    await prisma.eventOutbox.update({
      where: { dedupeKey },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });

    // (3) Later successful run sends once
    // success path comes from the order-keyed implementation above
    await processOutboxBatch(25);
    expect(
      mockSendOrderConfirmationEmail.mock.calls.filter((c) => c[0] === codOrderId)
    ).toHaveLength(2); // 1 failed + 1 succeeded

    const afterSent = await prisma.eventOutbox.findUniqueOrThrow({ where: { dedupeKey } });
    expect(afterSent.status).toBe("SENT");

    // (4) Processing twice still sends no additional email
    await processOutboxBatch(25);
    expect(
      mockSendOrderConfirmationEmail.mock.calls.filter((c) => c[0] === codOrderId)
    ).toHaveLength(2);
  });
});
