/**
 * Server-side environment variable validation.
 *
 * Import this module early (e.g. in API route wrappers or dbConnect)
 * so missing vars are caught at startup rather than at runtime.
 */

function requireEnv(name: string): string {
    const value = process.env[name];
    if (!value) {
        throw new Error(`Missing required environment variable: ${name}`);
    }
    return value;
}

function optionalEnv(name: string): string | undefined {
    const silent = process.env.ENV === "dev" || process.env.NODE_ENV === "test";
    if (!process.env[name] && !silent) {
        console.warn(
            `Warning: Optional environment variable ${name} is not set. This may disable certain features or cause unexpected behavior.`
        );
    }
    return process.env[name] || undefined;
}

/** Needed on the live site, optional for previews and development. */
const productionEnv = process.env.VERCEL_ENV === "production" ? requireEnv : optionalEnv;

/** Validated server env — import and use instead of raw process.env */
export const env = {
    // Database
    MONGODB_URI: requireEnv("MONGODB_URI"),

    // Auth
    NEXTAUTH_SECRET: requireEnv("NEXTAUTH_SECRET"),
    AUTH_GOOGLE_ID: requireEnv("AUTH_GOOGLE_ID"),
    AUTH_GOOGLE_SECRET: requireEnv("AUTH_GOOGLE_SECRET"),
    // Native (iOS/Android) Google OAuth client IDs accepted as id_token audiences,
    // comma-separated. The web AUTH_GOOGLE_ID is always accepted in addition.
    GOOGLE_MOBILE_CLIENT_IDS: optionalEnv("GOOGLE_MOBILE_CLIENT_IDS")
        ?.split(",")
        .map((s) => s.trim())
        .filter(Boolean),

    // Firebase
    FIREBASE_SERVICE_ACCOUNT: requireEnv("FIREBASE_SERVICE_ACCOUNT"),

    // Expo Push (optional — recommended to prevent spoofed sends if a token leaks)
    EXPO_ACCESS_TOKEN: optionalEnv("EXPO_ACCESS_TOKEN"),

    // AWS
    AWS_REGION: requireEnv("AWS_REGION"),
    AWS_BUCKET_NAME: requireEnv("AWS_BUCKET_NAME"),

    // Apple Music (songs for the Jukebox)
    APPLE_MUSIC_KEY_ID: productionEnv("APPLE_MUSIC_KEY_ID"),
    APPLE_MUSIC_TEAM_ID: productionEnv("APPLE_MUSIC_TEAM_ID"),
    APPLE_MUSIC_PRIVATE_KEY: productionEnv("APPLE_MUSIC_PRIVATE_KEY"),

    // Cron
    CRON_SECRET: requireEnv("CRON_SECRET"),

    // Upstash (rate limiting is off without it)
    UPSTASH_REDIS_REST_URL: productionEnv("UPSTASH_REDIS_REST_URL"),
    UPSTASH_REDIS_REST_TOKEN: productionEnv("UPSTASH_REDIS_REST_TOKEN"),

    // Sentry (optional - error tracking/session replay for deployment
    SENTRY_AUTH_TOKEN: optionalEnv("SENTRY_AUTH_TOKEN"),
} as const;
