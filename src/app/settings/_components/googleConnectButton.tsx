import { useEffect } from "react";
import type { Session } from "next-auth";
import { useToast } from "@/hooks/use-toast";
import { v4 as uuidv4 } from "uuid";
import { signIn } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { FcGoogle } from "react-icons/fc";

// The account that started connecting, until Google has answered.
const CONNECTING_USER_KEY = "googleConnectingUserId";

export function GoogleConnectButton({
    user,
    className,
}: {
    user?: Session["user"];
    className: string;
}) {
    const { toast } = useToast();
    const userId = user?._id;
    const googleConnected = user?.googleConnected;

    // The device ID is the only way back into a device account, so it goes only
    // once that same account is connected. Google may also have signed in to
    // another account it already belonged to.
    useEffect(() => {
        if (!googleConnected) return;
        if (localStorage.getItem(CONNECTING_USER_KEY) === String(userId)) {
            localStorage.removeItem("deviceId");
        }
        localStorage.removeItem(CONNECTING_USER_KEY);
    }, [userId, googleConnected]);

    const handlegoogleDisconnect = async () => {
        const deviceId = uuidv4();
        localStorage.setItem("deviceId", deviceId);

        const confirmation = window.confirm(
            "If you did not Connect your Google or Mail, all data will be lost if you log out. Do you wish to continue?"
        );
        if (!confirmation) return;

        await fetch("/api/users/google", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: user?._id, deviceId }),
        });

        await signIn("credentials", { redirect: false, deviceId });
        toast({ title: "Google account unlinked!" });
    };

    return (
        <div className={className}>
            {user?.googleConnected ? (
                <Button onClick={handlegoogleDisconnect} className="w-full" variant="destructive">
                    <FcGoogle className="mr-2" size={24} />
                    Disconnect Google
                </Button>
            ) : (
                <Button
                    onClick={async () => {
                        const res = await fetch("/api/users/google/connect-token", {
                            method: "POST",
                        });
                        if (!res.ok) return;
                        localStorage.setItem(CONNECTING_USER_KEY, String(user?._id));
                        signIn("google", { callbackUrl: `/settings` });
                    }}
                    className="w-full"
                >
                    <FcGoogle className="mr-2" />
                    Connect with Google
                </Button>
            )}
        </div>
    );
}
