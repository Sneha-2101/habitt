import type { Prisma } from "@prisma/client";
import { enqueueOutbox } from "@/lib/outbox/enqueue";

export const ORDER_CONFIRMATION_OUTBOX_TYPE = "ORDER_CONFIRMATION";

export function buildOrderConfirmationDedupeKey(orderId: string): string {
  return `order-confirmation:${orderId}`;
}

export function buildOrderConfirmationOutboxPayload(orderId: string): { orderId: string } {
  return { orderId };
}

export async function enqueueOrderConfirmationOutbox(
  orderId: string,
  tx?: Prisma.TransactionClient
) {
  return enqueueOutbox(
    {
      type: ORDER_CONFIRMATION_OUTBOX_TYPE,
      channel: "EMAIL",
      orderId,
      dedupeKey: buildOrderConfirmationDedupeKey(orderId),
      payload: buildOrderConfirmationOutboxPayload(orderId),
    },
    tx
  );
}
