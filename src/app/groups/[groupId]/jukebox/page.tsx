"use client";

import BackLink from "@/components/ui/custom/BackLink";
import Header from "@/components/ui/custom/Header";
import { useAuthRedirect } from "@/hooks/useAuthRedirect";
import fetcher from "@/lib/fetcher";
import { useParams } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { useToast } from "@/hooks/use-toast";
import type { IJukeboxProcessed } from "@/types/models/jukebox";
import { Card } from "@/components/ui/card";
import { JukeboxSearch } from "@/app/groups/[groupId]/jukebox/_components/jukeboxSearch";
import { JukeboxSubmissions } from "@/app/groups/[groupId]/jukebox/_components/jukeboxSubmissions";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { useMarkFeatureSeen } from "@/hooks/useMarkFeatureSeen";
import { SkeletonList } from "@/components/ui/custom/SkeletonList";

const JukeboxPage = () => {
    const { user } = useAuthRedirect();
    const params = useParams<{ groupId: string }>();
    const groupId = params ? params.groupId : "";
    useMarkFeatureSeen(groupId, "jukebox");
    const { toast } = useToast();

    // Done, even before the list is loaded again.
    const [addedTo, setAddedTo] = useState<string | null>(null);

    const { data: jukeboxes, isLoading } = useSWR<IJukeboxProcessed[]>(
        user ? `/api/groups/${groupId}/jukebox?isActive=true` : null,
        fetcher
    );
    const jukebox = jukeboxes?.[0];

    return (
        <>
            <Header
                leftComponent={<BackLink href={`/groups/${groupId}/dashboard`} />}
                title={jukeboxes ? (jukebox?.title ?? "Jukebox") : null}
            />
            {isLoading || !jukeboxes ? (
                <div className="flex flex-col gap-3">
                    <Skeleton className="w-full h-10" />
                    <SkeletonList count={7} className="w-full h-24" />
                </div>
            ) : !jukebox ? (
                <div className="flex items-center justify-center">
                    <Card className="text-center p-6 ">
                        <h2 className="font-bold">Not active</h2>
                    </Card>
                </div>
            ) : (
                <div className="space-y-4">
                    {!jukebox.userHasSubmitted && addedTo !== jukebox._id && (
                        <>
                            <JukeboxSearch
                                jukebox={jukebox}
                                toast={toast}
                                onAdded={() => setAddedTo(jukebox._id)}
                            />
                            <Separator />
                        </>
                    )}
                    <JukeboxSubmissions jukebox={jukebox} user={user!} toast={toast} />
                </div>
            )}
        </>
    );
};

export default JukeboxPage;
