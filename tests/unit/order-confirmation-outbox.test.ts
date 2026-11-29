import { describe, it, expect, vi, beforeEach } from "vitest";

const mockUpsert = vi.fn();
const mockFindMany = vi.fn();
const mockUpdateMany = vi.fn();
const mockUpdate = vi.fn();
const mockSendOrderConfirmationEmail = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    eventOutbox: {
      upsert: (...args: unknown[]) => mockUpsert(...args),
      findMany: (...args: unknown[]) => mockFindMany(...args),
      updateMany: (...args: unknown[]) => mockUpdateMany(...args),
      update: (...args: unknown[]) => mockUpdate(...args),
    },
  },
}));

vi.mock("@/lib/email", () => ({
  sendOrderConfirmationEmail: (...args: unknown[]) => mockSendOrderConfirmationEmail(...args),
  sendShipmentNotificationEmail: vi.fn(),
  sendOutForDeliveryEmail: vi.fn(),
  sendDeliveredEmail: vi.fn(),
  sendTicketEventEmail: vi.fn(),
  sendNewsletterWelcomeEmail: vi.fn(),
  sendWalletExpiryWarningEmail: vi.fn(),
}));

import {
  ORDER_CONFIRMATION_OUTBOX_TYPE,
  buildOrderConfirmationDedupeKey,
  buildOrderConfirmationOutboxPayload,
  enqueueOrderConfirmationOutbox,
} from "@/lib/orders/order-confirmation-outbox";
import { processOutboxBatch } from "@/lib/outbox/process";

describe("orders/order-confirmation-outbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("builds stable dedupeKey/payload and enqueues with optional tx", async () => {
    expect(ORDER_CONFIRMATION_OUTBOX_TYPE).toBe("ORDER_CONFIRMATION");
    expect(buildOrderConfirmationDedupeKey("ord_1")).toBe("order-confirmation:ord_1");
    expect(buildOrderConfirmationOutboxPayload("ord_1")).toEqual({ orderId: "ord_1" });

    const txUpsert = vi.fn().mockResolvedValue({ id: "ob_1" });
    const fakeTx = { eventOutbox: { upsert: txUpsert } } as unknown as Parameters<
      typeof enqueueOrderConfirmationOutbox
    >[1];

    await enqueueOrderConfirmationOutbox("ord_1", fakeTx);
    expect(txUpsert).toHaveBeenCalledTimes(1);
    expect(txUpsert.mock.calls[0][0].where).toEqual({
      dedupeKey: "order-confirmation:ord_1",
    });
    expect(txUpsert.mock.calls[0][0].create).toMatchObject({
      type: "ORDER_CONFIRMATION",
      channel: "EMAIL",
      orderId: "ord_1",
      dedupeKey: "order-confirmation:ord_1",
      payload: { orderId: "ord_1" },
    });
  });

  it("processOutboxBatch calls sendOrderConfirmationEmail once and schedules retry on failure", async () => {
    const item = {
      id: "ob_oc_1",
      type: "ORDER_CONFIRMATION",
      channel: "EMAIL",
      orderId: "ord_oc_1",
      payload: { orderId: "ord_oc_1" },
      attempts: 0,
    };

    mockFindMany.mockResolvedValueOnce([item]);
    mockUpdateMany.mockResolvedValueOnce({ count: 1 });
    mockSendOrderConfirmationEmail.mockResolvedValueOnce({ success: true });
    mockUpdate.mockResolvedValueOnce({});

    const resOk = await processOutboxBatch(25);
    expect(resOk.sent).toBe(1);
    expect(mockSendOrderConfirmationEmail).toHaveBeenCalledTimes(1);
    expect(mockSendOrderConfirmationEmail).toHaveBeenCalledWith("ord_oc_1");

    // Failure path schedules retry (status PENDING, attempts: 1)
    mockFindMany.mockResolvedValueOnce([item]);
    mockUpdateMany.mockResolvedValueOnce({ count: 1 });
    mockSendOrderConfirmationEmail.mockRejectedValueOnce(new Error("SMTP timeout"));
    mockUpdate.mockResolvedValueOnce({});

    const resFail = await processOutboxBatch(25);
    expect(resFail.failed).toBe(1);
    expect(mockUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: "ob_oc_1" },
        data: expect.objectContaining({
          status: "PENDING",
          attempts: 1,
          lastError: "SMTP timeout",
        }),
      })
    );
  });
});
