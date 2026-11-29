import { describe, it, expect } from "vitest";
import {
  ShiprocketValidationError,
  buildShiprocketAssignAwbBody,
  buildShiprocketCreateOrderPayload,
  type ShiprocketParcelSettings,
} from "@/lib/shipping/shiprocket-payloads";
import type { OrderWithItemsAndVariants } from "@/lib/shipping/provider";

function makeSampleOrder(
  overrides: Partial<OrderWithItemsAndVariants> = {}
): OrderWithItemsAndVariants {
  return {
    id: "ord_1",
    displayId: "ORD-1001",
    userId: null,
    customerEmail: "buyer@example.com",
    customerPhone: "9876543210",
    customerName: "Asha Verma",
    shippingAddress: {
      line1: "42 Park Avenue",
      line2: "Suite 3B",
      city: "Jaipur",
      state: "Rajasthan",
      pincode: "302001",
    },
    status: "PAID",
    paymentStatus: "PAID",
    paymentMethod: "PREPAID",
    subtotal: 199900,
    discount: 0,
    shippingCost: 0,
    total: 199900,
    walletUsed: 0,
    couponCode: null,
    couponDiscount: 0,
    giftCardCode: null,
    giftCardDiscount: 0,
    influencerCode: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    razorpayOrderId: null,
    razorpayPaymentId: null,
    notes: null,
    gstInvoiceNumber: null,
    gstTaxablePaise: 0,
    gstCgstPaise: 0,
    gstSgstPaise: 0,
    gstIgstPaise: 0,
    gstBuyerStateCode: null,
    gstSellerStateCode: null,
    gstIsInterstate: false,
    codConfirmedAt: null,
    codConfirmedBy: null,
    deliveredAt: null,
    createdAt: new Date("2026-01-15T10:30:00.000Z"),
    updatedAt: new Date("2026-01-15T10:30:00.000Z"),
    items: [
      {
        id: "oi_1",
        orderId: "ord_1",
        productId: "prod_1",
        variantId: "var_1",
        name: "Linen Shirt",
        variantLabel: "M / Olive",
        qty: 1,
        unitPrice: 199900,
        discountPaise: 0,
        costPrice: 80000,
        gstRateBps: 500,
        gstHsnCode: "6205",
        gstTaxablePaise: 190381,
        gstCgstPaise: 4760,
        gstSgstPaise: 4759,
        gstIgstPaise: 0,
        variant: {
          id: "var_1",
          productId: "prod_1",
          sku: "LN-SHIRT-M",
          size: "M",
          color: "Olive",
          colorHex: null,
          price: 199900,
          compareAtPrice: null,
          costPrice: 80000,
          stock: 10,
          reservedStock: 0,
          isActive: true,
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      },
    ],
    ...overrides,
  } as OrderWithItemsAndVariants;
}

const VALID_SETTINGS: ShiprocketParcelSettings = {
  shiprocketPickupLocation: "Jaipur-WH-01",
  defaultParcelWeightGrams: 750,
  defaultParcelLengthCm: 30,
  defaultParcelBreadthCm: 22,
  defaultParcelHeightCm: 8,
};

describe("buildShiprocketCreateOrderPayload", () => {
  it("builds payload using configured pickup location and parcel dimensions", () => {
    const payload = buildShiprocketCreateOrderPayload(makeSampleOrder(), VALID_SETTINGS);

    expect(payload.pickup_location).toBe("Jaipur-WH-01");
    expect(payload.order_id).toBe("ORD-1001");
    expect(payload.order_date).toBe("2026-01-15 10:30:00");
    expect(payload.billing_customer_name).toBe("Asha Verma");
    expect(payload.billing_address).toBe("42 Park Avenue");
    expect(payload.billing_address_2).toBe("Suite 3B");
    expect(payload.billing_city).toBe("Jaipur");
    expect(payload.billing_state).toBe("Rajasthan");
    expect(payload.billing_pincode).toBe("302001");
    expect(payload.billing_phone).toBe("9876543210");
    expect(payload.payment_method).toBe("Prepaid");
    expect(payload.sub_total).toBe("1999.00");
    expect(payload.weight).toBe(0.75);
    expect(payload.length).toBe(30);
    expect(payload.breadth).toBe(22);
    expect(payload.height).toBe(8);
    expect(payload.order_items).toEqual([
      {
        name: "Linen Shirt",
        sku: "LN-SHIRT-M",
        units: 1,
        selling_price: "1999.00",
      },
    ]);
  });

  it("throws ShiprocketValidationError when pickup nickname is missing or blank", () => {
    expect(() =>
      buildShiprocketCreateOrderPayload(makeSampleOrder(), {
        ...VALID_SETTINGS,
        shiprocketPickupLocation: "   ",
      })
    ).toThrow(ShiprocketValidationError);
  });

  it("throws ShiprocketValidationError instead of falling back to hardcoded city/state/pincode", () => {
    const missingPincode = makeSampleOrder({
      shippingAddress: {
        line1: "42 Park Avenue",
        city: "Jaipur",
        state: "Rajasthan",
      },
    });
    expect(() =>
      buildShiprocketCreateOrderPayload(missingPincode, VALID_SETTINGS)
    ).toThrow(ShiprocketValidationError);

    const missingState = makeSampleOrder({
      shippingAddress: {
        line1: "42 Park Avenue",
        city: "Jaipur",
        pincode: "302001",
      },
    });
    expect(() =>
      buildShiprocketCreateOrderPayload(missingState, VALID_SETTINGS)
    ).toThrow(ShiprocketValidationError);
  });
});

describe("buildShiprocketAssignAwbBody", () => {
  it("sends numeric shipment_id and omits courier_id by default", () => {
    const body = buildShiprocketAssignAwbBody("987654");
    expect(body).toEqual({ shipment_id: 987654 });
    expect("courier_id" in body).toBe(false);
  });

  it("includes numeric courier_id only when explicitly provided", () => {
    const body = buildShiprocketAssignAwbBody("987654", "42");
    expect(body).toEqual({ shipment_id: 987654, courier_id: 42 });
  });

  it("throws ShiprocketValidationError on non-numeric or non-positive shipmentId or courierId", () => {
    expect(() => buildShiprocketAssignAwbBody("abc")).toThrow(ShiprocketValidationError);
    expect(() => buildShiprocketAssignAwbBody(0)).toThrow(ShiprocketValidationError);
    expect(() => buildShiprocketAssignAwbBody("987654", "bad")).toThrow(
      ShiprocketValidationError
    );
  });
});
