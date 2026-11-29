export const FALLBACK_STORE_NAME = "Online Store";

export interface StoreIdentityInput {
  storeDisplayName?: string | null;
  businessName?: string | null;
  businessTagline?: string | null;
}

export function getStoreDisplayName(settings?: StoreIdentityInput | null): string {
  return (
    settings?.storeDisplayName?.trim() ||
    settings?.businessName?.trim() ||
    FALLBACK_STORE_NAME
  );
}

export function getStoreTagline(settings?: StoreIdentityInput | null): string {
  return settings?.businessTagline?.trim() || "";
}
