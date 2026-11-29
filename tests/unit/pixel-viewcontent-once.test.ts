import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { shouldLoadPixel } from "@/lib/consent/consent";
import { buildViewContentPayload } from "@/lib/consent/pixel-payload";
import { queuePixelEvent, flushPixelQueue } from "@/lib/consent/pixel-queue";

describe("product page ViewContent fires once and respects consent", () => {
  it("RecordRecentlyViewed records recently viewed without firing ViewContent", () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), "components/RecordRecentlyViewed.tsx"),
      "utf8"
    );
    expect(src).toContain("recordRecentlyViewed(product)");
    expect(src).not.toContain("ViewContent");
    expect(src).not.toContain("trackPixelEvent");
  });

  it("TrackViewContentPixel is the single ViewContent caller on the product page", () => {
    const productPageSrc = fs.readFileSync(
      path.join(process.cwd(), "app/product/[slug]/page.tsx"),
      "utf8"
    );
    const trackVcSrc = fs.readFileSync(
      path.join(process.cwd(), "components/TrackViewContentPixel.tsx"),
      "utf8"
    );

    expect(productPageSrc).toContain("<TrackViewContentPixel");
    expect(productPageSrc).toContain("<RecordRecentlyViewed");
    expect(trackVcSrc).toContain('trackPixelEvent(\n      "ViewContent"');

    const payload = buildViewContentPayload({
      contentId: "HB-TEE-M",
      productName: "Heavy Tee",
      priceRupees: 1499,
    });
    expect(payload.content_ids).toEqual(["HB-TEE-M"]);
    expect(payload.content_type).toBe("product");
  });

  it("shouldLoadPixel blocks firing without consent or pixelId and queue flushes once", () => {
    expect(shouldLoadPixel({ pixelId: "123456", consent: "unset" })).toBe(false);
    expect(shouldLoadPixel({ pixelId: undefined, consent: "granted" })).toBe(false);
    expect(shouldLoadPixel({ pixelId: "123456", consent: "granted" })).toBe(true);

    const calls: unknown[][] = [];
    queuePixelEvent({ eventName: "ViewContent", data: { content_ids: ["HB-TEE-M"] } });
    flushPixelQueue((...args) => calls.push(args));
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toBe("ViewContent");
  });
});
