import Group from "@/db/models/Group";
import { startOfDay } from "@/lib/services/rally/schedule";
import type { GroupDocument, IGroup } from "@/types/models/group";

/**
 * Runs one part of the daily job for a group, unless it has run today. The job can be
 * started twice, and the day is taken before the work begins. So a part that fails is
 * not tried again that day, and the other parts go on.
 */
export async function runOncePerDay(
    group: GroupDocument,
    part: keyof NonNullable<IGroup["lastDailyRun"]>,
    run: () => Promise<void>
): Promise<void> {
    const now = new Date();
    const field = `lastDailyRun.${part}`;
    try {
        const { modifiedCount } = await Group.updateOne(
            { _id: group._id, [field]: { $not: { $gte: startOfDay(now) } } },
            { [field]: now }
        );
        if (modifiedCount === 1) await run();
    } catch (error) {
        console.error(`Daily job failed for group ${group._id} (${group.name}), ${part}:`, error);
    }
}
