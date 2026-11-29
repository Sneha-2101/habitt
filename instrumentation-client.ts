import {
  isSentryEnabled,
  parseSentryTracesSampleRate,
  scrubEvent,
} from "./lib/sentry/scrub";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim();

if (isSentryEnabled(dsn)) {
  import("@sentry/nextjs")
    .then((Sentry) =>
      Sentry.init({
        dsn,
        environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV,
        tracesSampleRate: parseSentryTracesSampleRate(
          process.env.SENTRY_TRACES_SAMPLE_RATE
        ),
        dataCollection: {
          userInfo: false,
          cookies: false,
          httpHeaders: false,
          httpBodies: [],
          databaseQueryData: false,
          genAI: { inputs: false, outputs: false },
        },
        beforeSend(event) {
          return scrubEvent(event);
        },
      })
    )
    .catch(() => {});
}
