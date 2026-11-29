import { describe, it, expect } from "vitest";
import {
  FALLBACK_STORE_NAME,
  getStoreDisplayName,
  getStoreTagline,
} from "@/lib/store-identity";

describe("store-identity helpers", () => {
  it("prefers storeDisplayName over businessName and fallback", () => {
    expect(
      getStoreDisplayName({
        storeDisplayName: "  Atelier North  ",
        businessName: "North Retail Pvt Ltd",
      })
    ).toBe("Atelier North");
  });

  it("falls back to businessName when storeDisplayName is empty or whitespace", () => {
    expect(
      getStoreDisplayName({
        storeDisplayName: "   ",
        businessName: "  North Retail Pvt Ltd  ",
      })
    ).toBe("North Retail Pvt Ltd");
  });

  it("falls back to FALLBACK_STORE_NAME when both are empty, null, or undefined", () => {
    expect(getStoreDisplayName(null)).toBe(FALLBACK_STORE_NAME);
    expect(getStoreDisplayName(undefined)).toBe(FALLBACK_STORE_NAME);
    expect(
      getStoreDisplayName({
        storeDisplayName: "",
        businessName: "   ",
      })
    ).toBe(FALLBACK_STORE_NAME);
    expect(FALLBACK_STORE_NAME).toBe("Online Store");
  });

  it("returns trimmed tagline or empty string when missing", () => {
    expect(getStoreTagline({ businessTagline: "  Crafted daily  " })).toBe("Crafted daily");
    expect(getStoreTagline({ businessTagline: "   " })).toBe("");
    expect(getStoreTagline(null)).toBe("");
    expect(getStoreTagline(undefined)).toBe("");
  });
});
