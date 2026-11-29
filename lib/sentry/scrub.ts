import { maskEmail, maskPhone } from "@/lib/log-redact";

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?:\+?91[\s-]?)?[6-9]\d{9}\b/g;
const MAX_MESSAGE_LENGTH = 300;
const PRISMA_REDACTED_MESSAGE = "Prisma error (details removed)";

const SENSITIVE_HEADER_KEYS = new Set([
  "authorization",
  "auth",
  "cookie",
  "set-cookie",
  "x-api-key",
  "http_x_api_key",
  "x-razorpay-signature",
]);

export function isSentryEnabled(dsn?: string | null): boolean {
  return typeof dsn === "string" && dsn.trim().length > 0;
}

export function parseSentryTracesSampleRate(raw?: string | null): number {
  if (typeof raw !== "string" || raw.trim() === "") return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

export function getSentryConnectHost(dsn?: string | null): string | null {
  if (!isSentryEnabled(dsn)) return null;
  try {
    const parsed = new URL(dsn!.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function scrubStringPii(input: string): string {
  return input
    .replace(EMAIL_RE, (match) => maskEmail(match))
    .replace(PHONE_RE, (match) => maskPhone(match));
}

function isPrismaInvocationText(text: string): boolean {
  const lower = text.toLowerCase();
  if (text.trimStart().startsWith("Invalid `prisma")) {
    return true;
  }
  return lower.includes("prisma.") && lower.includes("invocation");
}

function scrubAndCapText(input: string): string {
  if (isPrismaInvocationText(input)) {
    return PRISMA_REDACTED_MESSAGE;
  }
  const masked = scrubStringPii(input);
  return masked.length > MAX_MESSAGE_LENGTH
    ? masked.slice(0, MAX_MESSAGE_LENGTH)
    : masked;
}

export function scrubEvent<T>(event: T): T {
  try {
    if (!event || typeof event !== "object") {
      return {} as T;
    }

    const cloned = { ...(event as Record<string, unknown>) };

    if (typeof cloned.message === "string") {
      cloned.message = scrubAndCapText(cloned.message);
    }

    if (cloned.logentry && typeof cloned.logentry === "object") {
      const logentry = { ...(cloned.logentry as Record<string, unknown>) };
      if (typeof logentry.message === "string") {
        logentry.message = scrubAndCapText(logentry.message);
      }
      if (typeof logentry.formatted === "string") {
        logentry.formatted = scrubAndCapText(logentry.formatted);
      }
      cloned.logentry = logentry;
    }

    if (cloned.request && typeof cloned.request === "object") {
      const req = { ...(cloned.request as Record<string, unknown>) };
      delete req.data;
      delete req.cookies;
      delete req.query_string;

      if (req.headers && typeof req.headers === "object") {
        const cleanHeaders: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(req.headers as Record<string, unknown>)) {
          if (!SENSITIVE_HEADER_KEYS.has(k.toLowerCase())) {
            cleanHeaders[k] = typeof v === "string" ? scrubStringPii(v) : v;
          }
        }
        req.headers = cleanHeaders;
      }

      if (typeof req.url === "string") {
        const qIdx = req.url.indexOf("?");
        if (qIdx >= 0) {
          req.url = req.url.slice(0, qIdx);
        }
      }

      cloned.request = req;
    }

    if (cloned.user && typeof cloned.user === "object") {
      const user = { ...(cloned.user as Record<string, unknown>) };
      delete user.email;
      delete user.ip_address;
      delete user.username;
      delete user.name;
      delete user.phone;
      cloned.user = user;
    }

    if (cloned.exception && typeof cloned.exception === "object") {
      const exc = { ...(cloned.exception as Record<string, unknown>) };
      if (Array.isArray(exc.values)) {
        exc.values = exc.values.map((item) => {
          if (!item || typeof item !== "object") return item;
          const val = { ...(item as Record<string, unknown>) };
          if (typeof val.value === "string") {
            val.value = scrubAndCapText(val.value);
          }
          return val;
        });
      }
      cloned.exception = exc;
    }

    if (Array.isArray(cloned.breadcrumbs)) {
      cloned.breadcrumbs = cloned.breadcrumbs.map((crumb) => {
        if (!crumb || typeof crumb !== "object") return crumb;
        const c = { ...(crumb as Record<string, unknown>) };
        delete c.data;
        if (typeof c.message === "string") {
          c.message = scrubAndCapText(c.message);
        }
        return c;
      });
    }

    return cloned as T;
  } catch {
    return {} as T;
  }
}
