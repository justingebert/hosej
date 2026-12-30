import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "./page";
import { Toaster } from "@/components/ui/toaster";
import { stubLocalStorage } from "@/test/localStorage";

let search = "";
let session: object | null = null;
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => {
    return { useRouter: () => router, useSearchParams: () => new URLSearchParams(search) };
});
vi.mock("next-auth/react", () => ({
    signIn: vi.fn(),
    useSession: () => ({
        data: session,
        status: session ? "authenticated" : "unauthenticated",
    }),
}));
vi.mock("@/components/common/PWAInstallButton", () => ({ default: () => null }));

function renderLogin() {
    render(
        <>
            <LoginPage />
            <Toaster />
        </>
    );
}

describe("login page", () => {
    beforeEach(() => {
        stubLocalStorage();
        vi.stubGlobal("matchMedia", () => ({
            matches: false,
            addEventListener: () => {},
            removeEventListener: () => {},
        }));
    });

    afterEach(() => {
        session = null;
    });

    it.each([
        ["/groups/1/dashboard", "/groups/1/dashboard"],
        // NextAuth adds the address of the site.
        [`${window.location.origin}/groups/1`, `${window.location.origin}/groups/1`],
        ["https://example.com", "/groups"],
        ["//example.com", "/groups"],
    ])("goes from %s to %s after signing in", async (callbackUrl, expected) => {
        search = new URLSearchParams({ callbackUrl }).toString();
        session = { user: {} };
        renderLogin();

        await waitFor(() => expect(router.push).toHaveBeenLastCalledWith(expected));
    });

    it("shows no error on a normal visit", async () => {
        search = "";
        renderLogin();

        await screen.findByRole("button", { name: /continue with google/i });
        expect(screen.queryByText("Sign-in failed")).not.toBeInTheDocument();
    });

    it("says so when NextAuth reports a failed sign-in", async () => {
        search = "error=OAuthCallback";
        renderLogin();

        expect(await screen.findByText("Sign-in failed")).toBeInTheDocument();
    });

    it("says so when the Google account belongs to another HoseJ account", async () => {
        search = "callbackUrl=/settings&error=GoogleAccountTaken";
        session = { user: {} };
        renderLogin();

        expect(await screen.findByText("Google account already in use")).toBeInTheDocument();
        await waitFor(() => expect(router.push).toHaveBeenLastCalledWith("/settings"));
    });
});
