import { getSettings } from "@/lib/settings";
import { requireStaff } from "@/lib/guards";
import { getSiteUrl } from "@/lib/seo/site-url";
import { getIndexingBlockedReason, isIndexingAllowed } from "@/lib/seo/indexing";
import AdminSettingsForm from "./AdminSettingsForm";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function AdminSettingsPage() {
  const [user, settings] = await Promise.all([requireStaff(), getSettings()]);
  const siteUrl = getSiteUrl();
  const indexingInput = {
    seoIndexingEnabled: settings.seoIndexingEnabled ?? false,
    nodeEnv: process.env.NODE_ENV,
    vercelEnv: process.env.VERCEL_ENV,
    siteUrl,
  };
  const seoStatus = {
    allowed: isIndexingAllowed(indexingInput),
    blockedReason: getIndexingBlockedReason(indexingInput),
  };

  return (
    <main className="px-7 py-9 max-w-5xl mx-auto space-y-6">
      <div className="flex items-center gap-2 text-xs text-stone-dark">
        <Link href="/admin" className="hover:underline">
          Dashboard
        </Link>
        <span>/</span>
        <span className="text-ink font-medium">Settings</span>
      </div>

      <div>
        <h1 className="font-display text-2xl font-medium text-ink">Store Settings</h1>
        <p className="text-xs text-stone-dark mt-1">Manage global payments, shipping, tax, contacts, marketing, and policy rules.</p>
      </div>

      <AdminSettingsForm
        isOwner={user.role === "OWNER"}
        seoStatus={seoStatus}
        initialSettings={{
          codEnabled: settings.codEnabled,
          codOrderCap: settings.codOrderCap,
          shippingFee: settings.shippingFee,
          freeShippingThreshold: settings.freeShippingThreshold,
          codFeeEnabled: settings.codFeeEnabled,
          codFee: settings.codFee,
          gstEnabled: settings.gstEnabled,
          gstRate: settings.gstRate,
          gstin: settings.gstin,
          businessName: settings.businessName,
          businessTagline: settings.businessTagline,
          supportEmail: settings.supportEmail,
          orderSenderEmail: settings.orderSenderEmail,
          businessAddress: settings.businessAddress,
          lowStockThreshold: settings.lowStockThreshold,
          welcomeCouponCode: settings.welcomeCouponCode,
          welcomeCouponPercent: settings.welcomeCouponPercent,
          birthdayDiscountPercent: settings.birthdayDiscountPercent,
          returnWindowDays: settings.returnWindowDays,
          abandonedCartDelayHours: settings.abandonedCartDelayHours,
          freeShippingOnPrepaid: settings.freeShippingOnPrepaid,
          codRequiresDeliveredOrder: settings.codRequiresDeliveredOrder,
          freeReturnShipping: settings.freeReturnShipping,
          refundProcessingHours: settings.refundProcessingHours,
          maxDeliveryDays: settings.maxDeliveryDays,
          legalName: settings.legalName,
          businessPhone: settings.businessPhone,
          businessState: settings.businessState,
          businessPincode: settings.businessPincode,
          whatsappSupportNumber: settings.whatsappSupportNumber,
          shiprocketPickupLocation: settings.shiprocketPickupLocation,
          grievanceOfficerName: settings.grievanceOfficerName,
          grievanceOfficerEmail: settings.grievanceOfficerEmail,
          grievanceOfficerPhone: settings.grievanceOfficerPhone,
          grievanceOfficerAddress: settings.grievanceOfficerAddress,
          businessAddressLine1: settings.businessAddressLine1,
          businessAddressLine2: settings.businessAddressLine2,
          businessCity: settings.businessCity,
          pickupAddressLine1: settings.pickupAddressLine1,
          pickupAddressLine2: settings.pickupAddressLine2,
          pickupCity: settings.pickupCity,
          pickupPincode: settings.pickupPincode,
          pickupPhone: settings.pickupPhone,
          ordersEmail: settings.ordersEmail,
          replyToEmail: settings.replyToEmail,
          dispatchHandlingNote: settings.dispatchHandlingNote,
          instagramUrl: settings.instagramUrl,
          facebookUrl: settings.facebookUrl,
          seoIndexingEnabled: settings.seoIndexingEnabled,
          googleSiteVerification: settings.googleSiteVerification,
          ogDefaultImageUrl: settings.ogDefaultImageUrl,
          storeDisplayName: settings.storeDisplayName,
          pickupState: settings.pickupState,
          pickupEmail: settings.pickupEmail,
          defaultParcelWeightGrams: settings.defaultParcelWeightGrams,
          defaultParcelLengthCm: settings.defaultParcelLengthCm,
          defaultParcelBreadthCm: settings.defaultParcelBreadthCm,
          defaultParcelHeightCm: settings.defaultParcelHeightCm,
        }}
      />
    </main>
  );
}
