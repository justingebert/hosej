// This file configures the initialization of Sentry on the server.
// The config you add here will be used whenever the server handles a request.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";

Sentry.init({
    enabled: process.env.ENV !== "dev",

    dsn: "https://d78943b8a6fd6804ae653bda2318fe79@o4511224419057664.ingest.de.sentry.io/4511224421023824",

    // API routes and the daily job catch their errors and log them, so nothing reaches
    // Sentry by itself. This reports everything logged with console.error.
    integrations: [
        Sentry.captureConsoleIntegration({ levels: ["error"] }),
        // Body, headers and cookies hold sign-in tokens and what people write. Sentry sends
        // them even with `sendDefaultPii: false`.
        Sentry.requestDataIntegration({
            include: { data: false, headers: false, cookies: false },
        }),
    ],

    // Define how likely traces are sampled. Adjust this value in production, or use tracesSampler for greater control.
    tracesSampleRate: 1,

    // Enable logs to be sent to Sentry
    enableLogs: true,

    // No IP address or other personal data.
    sendDefaultPii: false,
});
