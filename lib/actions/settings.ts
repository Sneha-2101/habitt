"use server";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireStaff } from "@/lib/guards";
import { writeAudit } from "@/lib/audit";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { getSettings, type UpdateSiteSettingsInput } from "@/lib/settings";
import { validateImageBuffer } from "@/lib/uploads/image-check";
import { getSupabaseAdmin } from "@/lib/supabase";
import { safeErrorSummary } from "@/lib/log-redact";

export type { UpdateSiteSettingsInput };

const optionalPhoneSchema = z
  .string()
  .nullish()
  .transform((val) => {
    if (!val || !val.trim()) return null;
    let clean = val.replace(/\s+/g, "").replace(/-/g, "");
    if (clean.startsWith("+91")) clean = clean.substring(3);
    else if (clean.startsWith("91") && clean.length === 12) clean = clean.substring(2);
    else if (clean.startsWith("0") && clean.length === 11) clean = clean.substring(1);
    return clean;
  })
  .refine((val) => val === null || /^\d{10}$/.test(val), {
    message: "Must be a valid 10-digit Indian mobile number",
  });

const optionalPincodeSchema = z
  .string()
  .nullish()
  .transform((val) => (val?.trim() ? val.trim() : null))
  .refine((val) => val === null || /^\d{6}$/.test(val), {
    message: "Business pincode must be a 6-digit number",
  });

const optionalHttpsUrlSchema = z
  .string()
  .nullish()
  .transform((val) => (val?.trim() ? val.trim() : null))
  .refine(
    (val) => {
      if (val === null) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "Social URL must be a valid https:// URL" }
  );

const optionalEmailSchema = z
  .string()
  .nullish()
  .transform((val) => (val?.trim() ? val.trim() : null))
  .refine((val) => val === null || z.string().email().safeParse(val).success, {
    message: "Invalid email address",
  });

const settingsSchema = z.object({
  codEnabled: z.boolean().optional(),
  codOrderCap: z.number().int().min(0).optional(),
  shippingFee: z.number().int().min(0).optional(),
  freeShippingThreshold: z.number().int().min(0).optional(),
  codFeeEnabled: z.boolean().optional(),
  codFee: z.number().int().min(0).optional(),
  gstEnabled: z.boolean().optional(),
  gstRate: z.number().min(0).optional(),
  gstin: z.string().nullish(),
  gstFeeMode: z.enum(["COMPOSITE", "SEPARATE"]).optional(),
  gstFeeRate: z.number().min(0).max(100).optional(),
  invoicePrefix: z.string().trim().min(1).max(10).optional(),
  businessName: z.string().trim().min(1, "Business name is required").optional(),
  businessTagline: z.string().trim().max(160, "Tagline must be at most 160 characters").optional(),
  storeDisplayName: z.string().trim().max(80, "Store display name must be at most 80 characters").optional(),
  supportEmail: z.string().trim().email("Invalid support email address").optional(),
  orderSenderEmail: z.string().trim().email("Invalid order sender email address").optional(),
  businessAddress: z.string().nullish(),
  lowStockThreshold: z.number().int().min(0).optional(),
  welcomeCouponCode: z.string().trim().optional(),
  welcomeCouponPercent: z.number().int().min(0).max(100).optional(),
  birthdayDiscountPercent: z.number().int().min(0).max(100).optional(),
  returnWindowDays: z.number().int().min(0).optional(),
  abandonedCartDelayHours: z.number().int().min(1).optional(),
  freeShippingOnPrepaid: z.boolean().optional(),
  codRequiresDeliveredOrder: z.boolean().optional(),
  freeReturnShipping: z.boolean().optional(),
  refundProcessingHours: z
    .number()
    .int("Refund processing hours must be an integer")
    .min(1, "Refund processing hours must be between 1 and 240")
    .max(240, "Refund processing hours must be between 1 and 240")
    .optional(),
  maxDeliveryDays: z
    .number()
    .int("Max delivery days must be an integer")
    .min(1, "Max delivery days must be between 1 and 60")
    .max(60, "Max delivery days must be between 1 and 60")
    .optional(),
  legalName: z.string().nullish(),
  businessPhone: optionalPhoneSchema,
  businessState: z.string().nullish(),
  businessPincode: optionalPincodeSchema,
  whatsappSupportNumber: optionalPhoneSchema,
  shiprocketPickupLocation: z.string().trim().min(1).optional(),
  grievanceOfficerName: z.string().nullish(),
  grievanceOfficerEmail: z.string().trim().email("Invalid grievance officer email address").nullish().or(z.literal("")),
  grievanceOfficerPhone: optionalPhoneSchema,
  grievanceOfficerAddress: z.string().nullish(),
  businessAddressLine1: z.string().nullish(),
  businessAddressLine2: z.string().nullish(),
  businessCity: z.string().nullish(),
  pickupAddressLine1: z.string().trim().max(120, "Pickup address line 1 must be at most 120 characters").nullish(),
  pickupAddressLine2: z.string().trim().max(120, "Pickup address line 2 must be at most 120 characters").nullish(),
  pickupCity: z.string().trim().max(80, "Pickup city must be at most 80 characters").nullish(),
  pickupState: z.string().trim().max(80, "Pickup state must be at most 80 characters").optional(),
  pickupPincode: optionalPincodeSchema,
  pickupPhone: optionalPhoneSchema,
  pickupEmail: z
    .string()
    .trim()
    .max(120)
    .refine((val) => val === "" || z.string().email().safeParse(val).success, {
      message: "Invalid pickup email address",
    })
    .optional(),
  defaultParcelWeightGrams: z.number().int().min(1).max(30000).optional(),
  defaultParcelLengthCm: z.number().int().min(1).max(200).optional(),
  defaultParcelBreadthCm: z.number().int().min(1).max(200).optional(),
  defaultParcelHeightCm: z.number().int().min(1).max(200).optional(),
  ordersEmail: optionalEmailSchema,
  replyToEmail: optionalEmailSchema,
  dispatchHandlingNote: z.string().nullish(),
  instagramUrl: optionalHttpsUrlSchema,
  facebookUrl: optionalHttpsUrlSchema,
  seoIndexingEnabled: z.boolean().optional(),
  googleSiteVerification: z
    .string()
    .nullish()
    .transform((val) => (val?.trim() ? val.trim() : null))
    .refine((val) => val === null || /^[A-Za-z0-9_-]{10,100}$/.test(val), {
      message: "Google site verification token must be 10–100 characters (A-Z, a-z, 0-9, _, -)",
    }),
  ogDefaultImageUrl: z
    .string()
    .nullish()
    .transform((val) => (val?.trim() ? val.trim() : null))
    .refine(
      (val) => {
        if (val === null) return true;
        if (val.startsWith("/")) return true;
        try {
          const parsed = new URL(val);
          return parsed.protocol === "https:";
        } catch {
          return false;
        }
      },
      { message: "OG default image URL must be a valid https:// URL or relative path" }
    ),
});

function formatAuditValue(key: string, val: unknown): unknown {
  if (val === undefined || val === null) return null;
  const lower = key.toLowerCase();
  if (lower.includes("phone") || lower.includes("address")) {
    return "[redacted]";
  }
  if (lower.includes("gstin") && typeof val === "string") {
    return val.length > 4 ? `***${val.slice(-4)}` : val;
  }
  if (typeof val === "string") {
    return val.length > 200 ? val.substring(0, 200) + "..." : val;
  }
  return val;
}

export async function updateSettings(data: UpdateSiteSettingsInput) {
  const staff = await requireStaff();

  const parseResult = settingsSchema.safeParse(data);
  if (!parseResult.success) {
    const errorMsg = parseResult.error.errors.map((e) => e.message).join(", ");
    throw new Error(errorMsg || "Invalid settings input.");
  }

  const validated = parseResult.data;
  const current = await getSettings();

  if (
    validated.seoIndexingEnabled !== undefined &&
    validated.seoIndexingEnabled !== current.seoIndexingEnabled &&
    staff.role !== "OWNER"
  ) {
    throw new Error("Only the store Owner can change search engine indexing settings.");
  }

  const ownerOnlyIdentityOrParcel =
    (validated.storeDisplayName !== undefined && validated.storeDisplayName !== current.storeDisplayName) ||
    (validated.pickupState !== undefined && validated.pickupState !== current.pickupState) ||
    (validated.pickupEmail !== undefined && validated.pickupEmail !== current.pickupEmail) ||
    (validated.defaultParcelWeightGrams !== undefined &&
      validated.defaultParcelWeightGrams !== current.defaultParcelWeightGrams) ||
    (validated.defaultParcelLengthCm !== undefined &&
      validated.defaultParcelLengthCm !== current.defaultParcelLengthCm) ||
    (validated.defaultParcelBreadthCm !== undefined &&
      validated.defaultParcelBreadthCm !== current.defaultParcelBreadthCm) ||
    (validated.defaultParcelHeightCm !== undefined &&
      validated.defaultParcelHeightCm !== current.defaultParcelHeightCm);

  if (ownerOnlyIdentityOrParcel && staff.role !== "OWNER") {
    throw new Error("Only the store Owner can change store identity and parcel settings.");
  }

  const updated = await prisma.siteSettings.update({
    where: { id: "default" },
    data: {
      codEnabled: validated.codEnabled !== undefined ? validated.codEnabled : current.codEnabled,
      codOrderCap: validated.codOrderCap !== undefined ? validated.codOrderCap : current.codOrderCap,
      shippingFee: validated.shippingFee !== undefined ? validated.shippingFee : current.shippingFee,
      freeShippingThreshold: validated.freeShippingThreshold !== undefined ? validated.freeShippingThreshold : current.freeShippingThreshold,
      codFeeEnabled: validated.codFeeEnabled !== undefined ? validated.codFeeEnabled : current.codFeeEnabled,
      codFee: validated.codFee !== undefined ? validated.codFee : current.codFee,
      gstEnabled: validated.gstEnabled !== undefined ? validated.gstEnabled : current.gstEnabled,
      gstRate: validated.gstRate !== undefined ? validated.gstRate : current.gstRate,
      gstin: validated.gstin !== undefined ? (validated.gstin?.trim() || null) : current.gstin,
      businessName: validated.businessName !== undefined ? validated.businessName.trim() : current.businessName,
      businessTagline: validated.businessTagline !== undefined ? validated.businessTagline.trim() : current.businessTagline,
      supportEmail: validated.supportEmail !== undefined ? validated.supportEmail.trim() : current.supportEmail,
      orderSenderEmail: validated.orderSenderEmail !== undefined ? validated.orderSenderEmail.trim() : current.orderSenderEmail,
      businessAddress: validated.businessAddress !== undefined ? (validated.businessAddress?.trim() || null) : current.businessAddress,
      lowStockThreshold: validated.lowStockThreshold !== undefined ? validated.lowStockThreshold : current.lowStockThreshold,
      welcomeCouponCode: validated.welcomeCouponCode !== undefined ? validated.welcomeCouponCode.trim().toUpperCase() : current.welcomeCouponCode,
      welcomeCouponPercent: validated.welcomeCouponPercent !== undefined ? validated.welcomeCouponPercent : current.welcomeCouponPercent,
      birthdayDiscountPercent: validated.birthdayDiscountPercent !== undefined ? validated.birthdayDiscountPercent : current.birthdayDiscountPercent,
      returnWindowDays: validated.returnWindowDays !== undefined ? validated.returnWindowDays : current.returnWindowDays,
      abandonedCartDelayHours: validated.abandonedCartDelayHours !== undefined ? validated.abandonedCartDelayHours : current.abandonedCartDelayHours,
      freeShippingOnPrepaid: validated.freeShippingOnPrepaid !== undefined ? validated.freeShippingOnPrepaid : current.freeShippingOnPrepaid,
      codRequiresDeliveredOrder: validated.codRequiresDeliveredOrder !== undefined ? validated.codRequiresDeliveredOrder : current.codRequiresDeliveredOrder,
      freeReturnShipping: validated.freeReturnShipping !== undefined ? validated.freeReturnShipping : current.freeReturnShipping,
      refundProcessingHours: validated.refundProcessingHours !== undefined ? validated.refundProcessingHours : current.refundProcessingHours,
      maxDeliveryDays: validated.maxDeliveryDays !== undefined ? validated.maxDeliveryDays : current.maxDeliveryDays,
      legalName: validated.legalName !== undefined ? (validated.legalName?.trim() || null) : current.legalName,
      businessPhone: validated.businessPhone !== undefined ? validated.businessPhone : current.businessPhone,
      businessState: validated.businessState !== undefined ? (validated.businessState?.trim() || null) : current.businessState,
      businessPincode: validated.businessPincode !== undefined ? validated.businessPincode : current.businessPincode,
      whatsappSupportNumber: validated.whatsappSupportNumber !== undefined ? validated.whatsappSupportNumber : current.whatsappSupportNumber,
      shiprocketPickupLocation: validated.shiprocketPickupLocation !== undefined ? validated.shiprocketPickupLocation.trim() : current.shiprocketPickupLocation,
      grievanceOfficerName: validated.grievanceOfficerName !== undefined ? (validated.grievanceOfficerName?.trim() || null) : current.grievanceOfficerName,
      grievanceOfficerEmail: validated.grievanceOfficerEmail !== undefined ? (validated.grievanceOfficerEmail?.trim() || null) : current.grievanceOfficerEmail,
      grievanceOfficerPhone: validated.grievanceOfficerPhone !== undefined ? validated.grievanceOfficerPhone : current.grievanceOfficerPhone,
      grievanceOfficerAddress: validated.grievanceOfficerAddress !== undefined ? (validated.grievanceOfficerAddress?.trim() || null) : current.grievanceOfficerAddress,
      businessAddressLine1: validated.businessAddressLine1 !== undefined ? (validated.businessAddressLine1?.trim() || null) : current.businessAddressLine1,
      businessAddressLine2: validated.businessAddressLine2 !== undefined ? (validated.businessAddressLine2?.trim() || null) : current.businessAddressLine2,
      businessCity: validated.businessCity !== undefined ? (validated.businessCity?.trim() || null) : current.businessCity,
      pickupAddressLine1: validated.pickupAddressLine1 !== undefined ? (validated.pickupAddressLine1?.trim() || null) : current.pickupAddressLine1,
      pickupAddressLine2: validated.pickupAddressLine2 !== undefined ? (validated.pickupAddressLine2?.trim() || null) : current.pickupAddressLine2,
      pickupCity: validated.pickupCity !== undefined ? (validated.pickupCity?.trim() || null) : current.pickupCity,
      pickupPincode: validated.pickupPincode !== undefined ? validated.pickupPincode : current.pickupPincode,
      pickupPhone: validated.pickupPhone !== undefined ? validated.pickupPhone : current.pickupPhone,
      ordersEmail: validated.ordersEmail !== undefined ? validated.ordersEmail : current.ordersEmail,
      replyToEmail: validated.replyToEmail !== undefined ? validated.replyToEmail : current.replyToEmail,
      dispatchHandlingNote: validated.dispatchHandlingNote !== undefined ? (validated.dispatchHandlingNote?.trim() || null) : current.dispatchHandlingNote,
      instagramUrl: validated.instagramUrl !== undefined ? validated.instagramUrl : current.instagramUrl,
      facebookUrl: validated.facebookUrl !== undefined ? validated.facebookUrl : current.facebookUrl,
      seoIndexingEnabled: validated.seoIndexingEnabled !== undefined ? validated.seoIndexingEnabled : current.seoIndexingEnabled,
      googleSiteVerification: validated.googleSiteVerification !== undefined ? validated.googleSiteVerification : current.googleSiteVerification,
      ogDefaultImageUrl: validated.ogDefaultImageUrl !== undefined ? validated.ogDefaultImageUrl : current.ogDefaultImageUrl,
      storeDisplayName: validated.storeDisplayName !== undefined ? validated.storeDisplayName : current.storeDisplayName,
      pickupState: validated.pickupState !== undefined ? validated.pickupState : current.pickupState,
      pickupEmail: validated.pickupEmail !== undefined ? validated.pickupEmail : current.pickupEmail,
      defaultParcelWeightGrams:
        validated.defaultParcelWeightGrams !== undefined
          ? validated.defaultParcelWeightGrams
          : current.defaultParcelWeightGrams,
      defaultParcelLengthCm:
        validated.defaultParcelLengthCm !== undefined
          ? validated.defaultParcelLengthCm
          : current.defaultParcelLengthCm,
      defaultParcelBreadthCm:
        validated.defaultParcelBreadthCm !== undefined
          ? validated.defaultParcelBreadthCm
          : current.defaultParcelBreadthCm,
      defaultParcelHeightCm:
        validated.defaultParcelHeightCm !== undefined
          ? validated.defaultParcelHeightCm
          : current.defaultParcelHeightCm,
    },
  });

  const changedFields: Record<string, { before: unknown; after: unknown }> = {};
  for (const [key, afterVal] of Object.entries(updated)) {
    if (key === "id" || key === "createdAt" || key === "updatedAt") continue;
    const beforeVal = (current as Record<string, unknown>)[key];
    const beforeNorm = beforeVal === undefined ? null : beforeVal;
    const afterNorm = afterVal === undefined ? null : afterVal;
    if (beforeNorm !== afterNorm) {
      changedFields[key] = {
        before: formatAuditValue(key, beforeNorm),
        after: formatAuditValue(key, afterNorm),
      };
    }
  }

  if (Object.keys(changedFields).length > 0) {
    await writeAudit({
      actorId: staff.id,
      action: "SETTINGS_UPDATED",
      entity: "SiteSettings",
      entityId: "default",
      meta: {
        changes: changedFields as unknown as Prisma.InputJsonValue,
        changedKeys: Object.keys(changedFields),
      },
    });
  }

  revalidatePath("/admin/settings");
  revalidatePath("/checkout");
  revalidatePath("/shop");
  revalidatePath("/", "layout");
  revalidatePath("/sitemap.xml");
  revalidatePath("/robots.txt");
  revalidatePath("/feed/google");
  revalidatePath("/policies/returns");
  revalidatePath("/policies/shipping");
  revalidatePath("/policies/grievance");
  revalidatePath("/policies/privacy");
  revalidatePath("/policies/terms");
  revalidatePath("/about");
  revalidatePath("/contact");
  revalidatePath("/support");
  return updated;
}

export async function uploadOgDefaultImageAction(formData: FormData): Promise<{ url: string }> {
  const staff = await requireStaff();
  const file = formData.get("image") as File | null;
  if (!file || file.size === 0) {
    throw new Error("Please select an image file.");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const { mimeType, ext } = validateImageBuffer(buffer);

  const supabase = getSupabaseAdmin();
  const filePath = `seo/og-default-${Date.now()}-${Math.random().toString(36).substring(2)}.${ext}`;
  const { error } = await supabase.storage
    .from("product-images")
    .upload(filePath, buffer, {
      contentType: mimeType,
      upsert: true,
    });

  if (error) {
    console.error("Supabase OG image upload error:", safeErrorSummary(error));
    throw new Error("Failed to upload OG default image.");
  }

  const { data } = supabase.storage.from("product-images").getPublicUrl(filePath);
  const url = data.publicUrl;

  const current = await getSettings();
  await prisma.siteSettings.update({
    where: { id: "default" },
    data: { ogDefaultImageUrl: url },
  });

  await writeAudit({
    actorId: staff.id,
    action: "SETTINGS_UPDATED",
    entity: "SiteSettings",
    entityId: "default",
    meta: {
      changes: {
        ogDefaultImageUrl: { before: current.ogDefaultImageUrl, after: url },
      },
      changedKeys: ["ogDefaultImageUrl"],
    },
  });

  revalidatePath("/admin/settings");
  revalidatePath("/", "layout");
  revalidatePath("/shop");
  return { url };
}
