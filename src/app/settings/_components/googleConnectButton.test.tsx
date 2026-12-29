import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "next-auth";
import { signIn } from "next-auth/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleConnectButton } from "./googleConnectButton";
import { stubLocalStorage } from "@/test/localStorage";

vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";

function user(id: string, googleConnected: boolean) {
    return { _id: id, googleConnected } as Session["user"];
}

async function startConnecting(id: string) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    const { unmount } = render(<GoogleConnectButton user={user(id, false)} className="" />);
    fireEvent.click(screen.getByRole("button", { name: /connect with google/i }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith("google", expect.anything()));
    unmount();
}

describe("GoogleConnectButton", () => {
    beforeEach(() => {
        vi.mocked(signIn).mockClear();
        stubLocalStorage();
        localStorage.setItem("deviceId", DEVICE_ID);
    });

    // The device ID is the only way back into a device account.
    it("keeps the device ID while Google has not answered", async () => {
        await startConnecting("max");

        expect(localStorage.getItem("deviceId")).toBe(DEVICE_ID);
    });

    it("removes the device ID once this account is connected", async () => {
        await startConnecting("max");
        render(<GoogleConnectButton user={user("max", true)} className="" />);

        expect(localStorage.getItem("deviceId")).toBeNull();
    });

    it("keeps the device ID when Google signs in to a different account", async () => {
        await startConnecting("max");
        render(<GoogleConnectButton user={user("other", true)} className="" />);

        expect(localStorage.getItem("deviceId")).toBe(DEVICE_ID);
    });
});
