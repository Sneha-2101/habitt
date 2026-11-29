import type { OrderWithItemsAndVariants } from "./provider";

export class ShiprocketValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShiprocketValidationError";
  }
}

export interface ShiprocketParcelSettings {
  shiprocketPickupLocation?: string | null;
  defaultParcelWeightGrams?: number | null;
  defaultParcelLengthCm?: number | null;
  defaultParcelBreadthCm?: number | null;
  defaultParcelHeightCm?: number | null;
}

export interface ShiprocketCreateOrderPayload {
  order_id: string;
  order_date: string;
  pickup_location: string;
  billing_customer_name: string;
  billing_last_name: string;
  billing_address: string;
  billing_address_2: string;
  billing_city: string;
  billing_pincode: string;
  billing_state: string;
  billing_country: string;
  billing_email: string;
  billing_phone: string;
  shipping_is_billing: boolean;
  order_items: Array<{
    name: string;
    sku: string;
    units: number;
    selling_price: string;
  }>;
  payment_method: "Prepaid" | "COD";
  sub_total: string;
  length: number;
  breadth: number;
  height: number;
  weight: number;
}

function nonEmptyString(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function buildShiprocketCreateOrderPayload(
  order: OrderWithItemsAndVariants,
  settings: ShiprocketParcelSettings
): ShiprocketCreateOrderPayload {
  const pickupLocation = nonEmptyString(settings.shiprocketPickupLocation);
  if (!pickupLocation) {
    throw new ShiprocketValidationError("Pickup nickname is not set in Settings");
  }

  const addr =
    typeof order.shippingAddress === "object" && order.shippingAddress !== null
      ? (order.shippingAddress as Record<string, unknown>)
      : {};

  const customerName = nonEmptyString(order.customerName);
  if (!customerName) {
    throw new ShiprocketValidationError("Order address missing customer name");
  }

  const street = nonEmptyString(addr.line1) ?? nonEmptyString(addr.street);
  if (!street) {
    throw new ShiprocketValidationError("Order address missing street address");
  }

  const city = nonEmptyString(addr.city);
  if (!city) {
    throw new ShiprocketValidationError("Order address missing city");
  }

  const state = nonEmptyString(addr.state);
  if (!state) {
    throw new ShiprocketValidationError("Order address missing state");
  }

  const pincode = nonEmptyString(addr.pincode) ?? nonEmptyString(addr.postalCode);
  if (!pincode) {
    throw new ShiprocketValidationError("Order address missing pincode");
  }

  const phone = nonEmptyString(order.customerPhone) ?? nonEmptyString(addr.phone);
  if (!phone) {
    throw new ShiprocketValidationError("Order address missing phone");
  }

  const email = nonEmptyString(order.customerEmail) ?? nonEmptyString(addr.email) ?? "";
  const addressLine2 = nonEmptyString(addr.line2) ?? "";

  const lineItems = order.items.map((item) => {
    const sku = item.variant?.sku?.trim() || item.variantId;
    const netPaise = item.unitPrice * item.qty - (item.discountPaise || 0);
    const unitNetPaise = Math.max(100, Math.round(netPaise / item.qty));

    return {
      name: item.name,
      sku,
      units: item.qty,
      selling_price: (unitNetPaise / 100).toFixed(2),
    };
  });

  const weightGrams = settings.defaultParcelWeightGrams ?? 500;
  const length = settings.defaultParcelLengthCm ?? 25;
  const breadth = settings.defaultParcelBreadthCm ?? 20;
  const height = settings.defaultParcelHeightCm ?? 5;

  return {
    order_id: order.displayId,
    order_date: order.createdAt.toISOString().replace("T", " ").substring(0, 19),
    pickup_location: pickupLocation,
    billing_customer_name: customerName,
    billing_last_name: "",
    billing_address: street,
    billing_address_2: addressLine2,
    billing_city: city,
    billing_pincode: pincode,
    billing_state: state,
    billing_country: "India",
    billing_email: email,
    billing_phone: phone,
    shipping_is_billing: true,
    order_items: lineItems,
    payment_method: order.paymentMethod === "COD" ? "COD" : "Prepaid",
    sub_total: (order.total / 100).toFixed(2),
    length,
    breadth,
    height,
    weight: Number((weightGrams / 1000).toFixed(3)),
  };
}

export function buildShiprocketAssignAwbBody(
  shipmentId: string | number,
  courierId?: string | number | null
): { shipment_id: number; courier_id?: number } {
  const numericShipmentId =
    typeof shipmentId === "number" ? shipmentId : Number(String(shipmentId).trim());
  if (!Number.isInteger(numericShipmentId) || numericShipmentId <= 0) {
    throw new ShiprocketValidationError("Invalid Shiprocket shipment_id");
  }

  if (courierId !== undefined && courierId !== null && String(courierId).trim() !== "") {
    const numericCourierId =
      typeof courierId === "number" ? courierId : Number(String(courierId).trim());
    if (!Number.isInteger(numericCourierId) || numericCourierId <= 0) {
      throw new ShiprocketValidationError("Invalid Shiprocket courier_id");
    }
    return {
      shipment_id: numericShipmentId,
      courier_id: numericCourierId,
    };
  }

  return { shipment_id: numericShipmentId };
}
