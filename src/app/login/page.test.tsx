import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "./page";
import { Toaster } from "@/components/ui/toaster";
import { stubLocalStorage } from "@/test/localStorage";

let search = "";
vi.mock("next/navigation", () => {
    const router = { push: vi.fn(), replace: vi.fn() };
    return { useRouter: () => router, useSearchParams: () => new URLSearchParams(search) };
});
vi.mock("next-auth/react", () => ({
    signIn: vi.fn(),
    useSession: () => ({ data: null, status: "unauthenticated" }),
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
});
