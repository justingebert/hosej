import GoogleProvider from "next-auth/providers/google";
import CredentialsProvider from "next-auth/providers/credentials";
import type { AuthOptions } from "next-auth";
import {
    authorizeDevice,
    jwtCallback,
    sessionCallback,
    signInCallback,
} from "@/lib/auth/callbacks";
import { env } from "@/env";

export const authOptions: AuthOptions = {
    providers: [
        GoogleProvider({
            clientId: env.AUTH_GOOGLE_ID,
            clientSecret: env.AUTH_GOOGLE_SECRET,
            // No email: people are found by their Google ID, and nothing else needs it.
            authorization: { params: { scope: "openid profile" } },
            httpOptions: {
                timeout: 10000,
            },
        }),
        CredentialsProvider({
            name: "Device ID",
            credentials: {
                deviceId: { label: "Device ID", type: "text" },
            },
            authorize: authorizeDevice,
        }),
    ],
    callbacks: {
        signIn: signInCallback,
        jwt: jwtCallback,
        session: sessionCallback,
    },
    pages: {
        signIn: "/login",
        error: "/auth/error",
    },
    secret: env.NEXTAUTH_SECRET,
};
