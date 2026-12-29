import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { clearCollections, setupTestDb, teardownTestDb } from "@/test/db";
import { makeGroup, makeUser } from "@/test/factories";
import ActivityEvent from "@/db/models/ActivityEvent";
import User from "@/db/models/User";
import { ActivityFeature, ActivityType } from "@/types/models/activityEvent";
import { getGroupsWithActivity, markFeatureSeen } from "./activityEvent";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(clearCollections);

it("counts Photobooths on the group list only for an app that can open them", async () => {
    const mia = await makeUser();
    const userId = mia._id.toString();
    const group = await makeGroup({ admin: mia._id, members: [{ user: mia._id, name: "Mia" }] });
    const groupId = group._id.toString();
    const entityId = group._id;
    await User.updateOne({ _id: mia._id }, { groups: [group._id] });
    await ActivityEvent.create([
        { groupId, entityId, feature: ActivityFeature.Rally, type: ActivityType.RallySubmission },
        {
            groupId,
            entityId,
            feature: ActivityFeature.Photobooth,
            type: ActivityType.PhotoboothStarted,
        },
    ]);

    expect(await getGroupsWithActivity(userId)).toEqual({ [groupId]: 1 });
    expect(await getGroupsWithActivity(userId, { withPhotobooth: true })).toEqual({ [groupId]: 2 });

    await markFeatureSeen(groupId, userId, ActivityFeature.Photobooth);

    expect(await getGroupsWithActivity(userId, { withPhotobooth: true })).toEqual({ [groupId]: 1 });
});
