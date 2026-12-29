import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import SetupNamePage from "./page";

let callbackUrl = "";
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
    useRouter: () => router,
    useSearchParams: () => new URLSearchParams({ callbackUrl }),
}));
vi.mock("next-auth/react", () => ({
    useSession: () => ({ data: { user: { needsNameSetup: false } }, status: "authenticated" }),
}));

it.each([
    ["/join/abc", "/join/abc"],
    ["https://example.com", "/groups"],
    ["//example.com", "/groups"],
])("goes from %s to %s once there is a name", (from, expected) => {
    callbackUrl = from;
    render(<SetupNamePage />);

    expect(router.replace).toHaveBeenLastCalledWith(expected);
});
