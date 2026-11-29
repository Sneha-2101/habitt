import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  getSentryConnectHost,
  isSentryEnabled,
  scrubEvent,
} from "@/lib/sentry/scrub";

const ROOT = process.cwd();

describe("isSentryEnabled", () => {
  it("returns false for empty, whitespace, null, or undefined DSN", () => {
    expect(isSentryEnabled("")).toBe(false);
    expect(isSentryEnabled("   ")).toBe(false);
    expect(isSentryEnabled(undefined)).toBe(false);
    expect(isSentryEnabled(null)).toBe(false);
  });

  it("returns true for a non-empty trimmed DSN", () => {
    expect(isSentryEnabled("https://abc123@o12345.ingest.sentry.io/67890")).toBe(true);
    expect(isSentryEnabled("  https://abc123@o12345.ingest.sentry.io/67890  ")).toBe(true);
  });

  it("extracts connect-src origin only for valid HTTP/HTTPS DSN", () => {
    expect(getSentryConnectHost("")).toBeNull();
    expect(getSentryConnectHost("not-a-url")).toBeNull();
    expect(getSentryConnectHost("https://key@o99.ingest.sentry.io/123")).toBe(
      "https://o99.ingest.sentry.io"
    );
  });
});

describe("scrubEvent", () => {
  it("strips request body, cookies, query strings, sensitive headers, and user PII", () => {
    const rawEvent = {
      message: "Failed for buyer@example.com phone 9876543210",
      request: {
        url: "https://example.com/checkout?token=secret123",
        query_string: "token=secret123",
        data: { password: "secret", phone: "9876543210" },
        cookies: { session: "abc" },
        headers: {
          authorization: "Bearer secret",
          Cookie: "next-auth.session-token=xyz",
          "Set-Cookie": "sid=123",
          "x-api-key": "sr-key",
          "x-razorpay-signature": "sig",
          "content-type": "application/json",
        },
      },
      user: {
        id: "user_123",
        email: "buyer@example.com",
        ip_address: "1.2.3.4",
        username: "buyer",
        phone: "9876543210",
      },
      exception: {
        values: [
          {
            type: "Error",
            value: "Order error for alice@domain.in (+91 9123456789)",
          },
        ],
      },
    };

    const scrubbed = scrubEvent(rawEvent);

    expect(scrubbed.request.data).toBeUndefined();
    expect(scrubbed.request.cookies).toBeUndefined();
    expect(scrubbed.request.query_string).toBeUndefined();
    expect(scrubbed.request.url).toBe("https://example.com/checkout");
    expect(scrubbed.request.headers).toEqual({
      "content-type": "application/json",
    });

    expect(scrubbed.user).toEqual({ id: "user_123" });

    expect(scrubbed.message).not.toContain("buyer@example.com");
    expect(scrubbed.message).not.toContain("9876543210");
    expect(scrubbed.message).toContain("b***@e***.com");
    expect(scrubbed.message).toContain("***10");

    const excVal = scrubbed.exception.values[0].value;
    expect(excVal).not.toContain("alice@domain.in");
    expect(excVal).not.toContain("9123456789");
    expect(excVal).toContain("a***@d***.in");
    expect(excVal).toContain("***89");
  });

  it("replaces Prisma invocation errors, caps messages at 300 chars, and drops breadcrumb.data", () => {
    const longText = "x".repeat(1000);
    const scrubbed = scrubEvent({
      message: "Invalid `prisma.user.findUnique()` invocation in /app/page.tsx: secret query",
      exception: {
        values: [
          {
            type: "PrismaClientKnownRequestError",
            value: "Error in prisma.order.create() invocation with email buyer@example.com",
            stacktrace: { frames: [{ filename: "order.ts" }] },
          },
          {
            type: "Error",
            value: longText,
          },
        ],
      },
      breadcrumbs: [
        {
          category: "ui.click",
          level: "info",
          message: longText,
          data: { email: "buyer@example.com", body: "secret" },
        },
      ],
    });

    expect(scrubbed.message).toBe("Prisma error (details removed)");
    expect(scrubbed.exception.values[0].type).toBe("PrismaClientKnownRequestError");
    expect(scrubbed.exception.values[0].value).toBe("Prisma error (details removed)");
    expect(scrubbed.exception.values[0].stacktrace).toEqual({
      frames: [{ filename: "order.ts" }],
    });
    expect(scrubbed.exception.values[1].value).toHaveLength(300);

    expect(scrubbed.breadcrumbs[0]).toEqual({
      category: "ui.click",
      level: "info",
      message: "x".repeat(300),
    });
    expect((scrubbed.breadcrumbs[0] as Record<string, unknown>).data).toBeUndefined();
  });

  it("handles missing fields and never throws on malformed input", () => {
    expect(scrubEvent({})).toEqual({});
    expect(() => scrubEvent(null as unknown as Record<string, unknown>)).not.toThrow();
    expect(() => scrubEvent(undefined as unknown as Record<string, unknown>)).not.toThrow();
    expect(() => scrubEvent("bad-input" as unknown as Record<string, unknown>)).not.toThrow();
    expect(() =>
      scrubEvent({
        request: "not-an-object",
        user: 123,
        exception: { values: null },
      } as unknown as Record<string, unknown>)
    ).not.toThrow();
  });
});

describe("Sentry config source-level guards", () => {
  it("guards Sentry.init with isSentryEnabled in all instrumentation files", () => {
    for (const file of [
      "instrumentation-client.ts",
      "sentry.server.config.ts",
      "sentry.edge.config.ts",
    ]) {
      const content = fs.readFileSync(path.join(ROOT, file), "utf8");
      expect(content).toContain("isSentryEnabled");
      expect(content).toContain("if (isSentryEnabled(dsn))");
      expect(content).toContain("scrubEvent");
    }
  });

  it("preserves existing security headers and Report-Only CSP in next.config.mjs", () => {
    const nextConfigSrc = fs.readFileSync(path.join(ROOT, "next.config.mjs"), "utf8");
    expect(nextConfigSrc).toContain('from "@sentry/nextjs/config"');
    expect(nextConfigSrc).toContain("withSentryConfig");
    expect(nextConfigSrc).toContain("Content-Security-Policy-Report-Only");
    expect(nextConfigSrc).toContain("Strict-Transport-Security");
    expect(nextConfigSrc).toContain("X-Content-Type-Options");
    expect(nextConfigSrc).toContain("Referrer-Policy");
    expect(nextConfigSrc).toContain("Permissions-Policy");
    expect(nextConfigSrc).toContain("X-Frame-Options");
  });
});
