import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { SiteSettings } from "@prisma/client";
import { prisma } from "../helpers/prisma";
import { createTestUser, cleanupM1TestRows, genId } from "../helpers/fixtures";

const mockStaffUser = { id: "", role: "OWNER", name: "m1test Owner" };

vi.mock("@/lib/guards", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/guards")>();
  return {
    ...actual,
    requireStaff: vi.fn(async () => mockStaffUser),
  };
});

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

import { updateSettings } from "@/lib/actions/settings";
import { shiprocketShippingProvider } from "@/lib/shipping/shiprocket";
import type { OrderWithItemsAndVariants } from "@/lib/shipping/provider";

describe("T130: Store Identity, Pickup Settings & Shiprocket Payload Integration", () => {
  let originalSettings: SiteSettings | null = null;
  let ownerUserId = "";
  let staffUserId = "";

  beforeAll(async () => {
    originalSettings = await prisma.siteSettings.findUnique({ where: { id: "default" } });
    const ownerUser = await createTestUser({ role: "OWNER" });
    const staffUser = await createTestUser({ role: "STAFF" });
    ownerUserId = ownerUser.id;
    staffUserId = staffUser.id;
    mockStaffUser.id = ownerUser.id;
    mockStaffUser.role = "OWNER";
    mockStaffUser.name = ownerUser.name;
  });

  afterAll(async () => {
    vi.restoreAllMocks(); vi.unstubAllEnvs();
    try {
      await prisma.auditLog.deleteMany({
        where: { actorId: { in: [ownerUserId, staffUserId].filter(Boolean) } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: [ownerUserId, staffUserId].filter(Boolean) } },
      });
      await cleanupM1TestRows();
    } finally {
      if (originalSettings) {
        const { id, ...data } = originalSettings;
        await prisma.siteSettings.update({
          where: { id },
          data,
        });
      }
    }
  });

  it("persists store identity & pickup parcel defaults for OWNER and writes redacted AuditLog", async () => {
    await updateSettings({
      storeDisplayName: "m1test Storefront",
      pickupState: "Rajasthan",
      pickupEmail: "dispatch@example.com",
      shiprocketPickupLocation: "Jaipur-WH",
      defaultParcelWeightGrams: 650,
      defaultParcelLengthCm: 28,
      defaultParcelBreadthCm: 21,
      defaultParcelHeightCm: 7,
      pickupPhone: "+91 9876543210",
      pickupAddressLine1: "Plot 12 Industrial Area",
    });

    const updated = await prisma.siteSettings.findUnique({ where: { id: "default" } });
    expect(updated?.storeDisplayName).toBe("m1test Storefront");
    expect(updated?.pickupState).toBe("Rajasthan");
    expect(updated?.pickupEmail).toBe("dispatch@example.com");
    expect(updated?.shiprocketPickupLocation).toBe("Jaipur-WH");
    expect(updated?.defaultParcelWeightGrams).toBe(650);
    expect(updated?.defaultParcelLengthCm).toBe(28);
    expect(updated?.defaultParcelBreadthCm).toBe(21);
    expect(updated?.defaultParcelHeightCm).toBe(7);

    const audit = await prisma.auditLog.findFirst({
      where: { actorId: ownerUserId, action: "SETTINGS_UPDATED" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).toBeTruthy();
    const metaStr = JSON.stringify(audit?.meta ?? {});
    expect(metaStr).not.toContain("9876543210");
    expect(metaStr).not.toContain("Plot 12 Industrial Area");
  });

  it("rejects non-OWNER attempts to modify store identity or parcel defaults", async () => {
    mockStaffUser.id = staffUserId;
    mockStaffUser.role = "STAFF";
    try {
      await expect(
        updateSettings({ storeDisplayName: "Unauthorized Change" })
      ).rejects.toThrow("Only the store Owner can change store identity and parcel settings");

      await expect(
        updateSettings({ defaultParcelWeightGrams: 900 })
      ).rejects.toThrow("Only the store Owner can change store identity and parcel settings");
    } finally {
      mockStaffUser.id = ownerUserId;
      mockStaffUser.role = "OWNER";
    }
  });

  it("sends configured Shiprocket pickup_location, parcel dimensions, and shipment_id-only assignAwb", async () => {
    vi.stubEnv("SHIPROCKET_EMAIL", "m1test@example.com"); vi.stubEnv("SHIPROCKET_PASSWORD", "m1test-not-a-real-password"); const fetchCalls: Array<{ url: string; body: unknown }> = [];
    vi.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      fetchCalls.push({ url, body });

      if (url.includes("/auth/login")) {
        return new Response(JSON.stringify({ token: "mock-sr-token" }), { status: 200 });
      }
      if (url.includes("/orders/create/adhoc")) {
        return new Response(
          JSON.stringify({ order_id: 55101, shipment_id: 77202 }),
          { status: 200 }
        );
      }
      if (url.includes("/courier/assign/awb")) {
        return new Response(
          JSON.stringify({
            awb_assign_status: 1,
            response: { data: { awb_code: "AWB998877", courier_name: "Delhivery" } },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    const sampleOrder = {
      id: genId(),
      displayId: `m1test-${genId().slice(0, 6)}`,
      customerEmail: "buyer@example.com",
      customerPhone: "9876543210",
      customerName: "m1test Buyer",
      shippingAddress: {
        line1: "42 Park Avenue",
        city: "Jaipur",
        state: "Rajasthan",
        pincode: "302001",
      },
      paymentMethod: "PREPAID",
      total: 150000,
      createdAt: new Date("2026-01-15T10:00:00.000Z"),
      items: [
        {
          id: genId(),
          orderId: "o1",
          productId: "p1",
          variantId: "v1",
          name: "m1test Tee",
          variantLabel: "L",
          qty: 1,
          unitPrice: 150000,
          discountPaise: 0,
          variant: { sku: "M1-TEE-L" },
        },
      ],
    } as unknown as OrderWithItemsAndVariants;

    const createRes = await shiprocketShippingProvider.createShipment(sampleOrder);
    expect(createRes.providerOrderId).toBe("55101");
    expect(createRes.providerShipmentId).toBe("77202");

    const createCall = fetchCalls.find((c) => c.url.includes("/orders/create/adhoc"));
    expect(createCall?.body).toMatchObject({
      pickup_location: "Jaipur-WH",
      weight: 0.65,
      length: 28,
      breadth: 21,
      height: 7,
    });

    const awbRes = await shiprocketShippingProvider.assignAwb(createRes.providerShipmentId!);
    expect(awbRes.awb).toBe("AWB998877");

    const awbCall = fetchCalls.find((c) => c.url.includes("/courier/assign/awb"));
    expect(awbCall?.body).toEqual({ shipment_id: 77202 });
  });
});
