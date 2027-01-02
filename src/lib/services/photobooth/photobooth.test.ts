import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose, { type Types } from "mongoose";

vi.mock("@/lib/integrations/storage", () => import("@/test/fakes/storage"));
vi.mock("@/lib/integrations/expoPush", () => ({ notify: vi.fn() }));

import { clearCollections, setupTestDb, teardownTestDb } from "@/test/db";
import { makeGroup, makeUser } from "@/test/factories";
import ActivityEvent from "@/db/models/ActivityEvent";
import Chat from "@/db/models/Chat";
import Group from "@/db/models/Group";
import Photobooth from "@/db/models/Photobooth";
import {
    ConflictError,
    ForbiddenError,
    NotFoundError,
    ValidationError,
} from "@/lib/api/errorHandling";
import { notify } from "@/lib/integrations/expoPush";
import { getMissedActivity } from "@/lib/services/activity";
import { deleteGroup, updateGroup } from "@/lib/services/group";
import {
    addPhotoboothPhoto,
    getLatestPhotobooth,
    getNextPhotobooth,
    getPhotobooth,
    startDuePhotobooths,
} from "./photobooth";
import { EntityModel } from "@/types/models/chat";

const NOW = new Date("2026-12-29T13:20:00Z");
const hoursLater = (hours: number) => new Date(NOW.getTime() + hours * 60 * 60 * 1000);

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(async () => {
    await clearCollections();
    vi.clearAllMocks();
});

const plannedFor = async (groupId: Types.ObjectId) =>
    (await Group.findById(groupId).select("+nextPhotoboothAt"))!.nextPhotoboothAt;

const setNext = (groupId: Types.ObjectId, nextPhotoboothAt: Date | null) =>
    Group.updateOne({ _id: groupId }, { nextPhotoboothAt });

const photoOf = (groupId: string) => ({
    backKey: `${groupId}/photobooth/x/back`,
    frontKey: `${groupId}/photobooth/x/front`,
});

/** Mia and Leo in a group, with a photobooth that starts at NOW. */
async function openPhotobooth() {
    const [mia, leo] = await Promise.all([makeUser(), makeUser()]);
    const group = await makeGroup({
        name: "Sunday Crew",
        admin: mia._id,
        members: [
            { user: mia._id, name: "Mia" },
            { user: leo._id, name: "Leo" },
        ],
    });
    await setNext(group._id, NOW);
    await startDuePhotobooths(NOW);
    const photobooth = (await Photobooth.findOne({ groupId: group._id }))!;
    return {
        group,
        groupId: group._id.toString(),
        photoboothId: photobooth._id.toString(),
        mia: mia._id.toString(),
        leo: leo._id.toString(),
    };
}

describe("startDuePhotobooths", () => {
    it("first only picks a time, and starts nothing", async () => {
        const group = await makeGroup();

        await startDuePhotobooths(NOW);

        expect((await plannedFor(group._id))! > NOW).toBe(true);
        expect(await Photobooth.countDocuments()).toBe(0);
        expect(notify).not.toHaveBeenCalled();
    });

    it("starts what is due, tells the group and plans the next one", async () => {
        const { group, groupId } = await openPhotobooth();

        const photobooth = (await Photobooth.findOne({ groupId }))!;
        expect(photobooth.startedAt).toEqual(NOW);
        expect(photobooth.closesAt).toEqual(hoursLater(24));
        expect(
            await Chat.countDocuments({ _id: photobooth.chat, entityModel: EntityModel.Photobooth })
        ).toBe(1);
        expect(notify).toHaveBeenCalledTimes(1);
        expect(notify).toHaveBeenCalledWith(
            expect.objectContaining({
                groupId: group._id,
                prefKey: "photoboothNew",
                data: { type: "photoboothNew", groupId },
            })
        );
        expect((await plannedFor(group._id))! > NOW).toBe(true);
    });

    it("catches up on a missed check, and leaves the ones that aren't due alone", async () => {
        const [missed, later] = [await makeGroup(), await makeGroup()];
        await setNext(missed._id, hoursLater(-5));
        await setNext(later._id, hoursLater(1));

        await startDuePhotobooths(NOW);

        expect(await Photobooth.countDocuments({ groupId: missed._id })).toBe(1);
        expect(await Photobooth.countDocuments({ groupId: later._id })).toBe(0);
        expect(await plannedFor(later._id)).toEqual(hoursLater(1));
    });

    it("starts one photobooth when two checks run at the same time", async () => {
        const group = await makeGroup();
        await setNext(group._id, NOW);

        await Promise.all([startDuePhotobooths(NOW), startDuePhotobooths(NOW)]);

        expect(await Photobooth.countDocuments()).toBe(1);
        expect(notify).toHaveBeenCalledTimes(1);
    });

    it("starts none in a group that turned them off", async () => {
        const group = await makeGroup({ features: { photobooth: { settings: { perWeek: 0 } } } });
        await setNext(group._id, NOW);

        await startDuePhotobooths(NOW);

        expect(await Photobooth.countDocuments()).toBe(0);
    });

    it("closes the one before, and what was new there is no news anymore", async () => {
        const { group, groupId, photoboothId, mia } = await openPhotobooth();
        await addPhotoboothPhoto(mia, groupId, photoboothId, photoOf(groupId), hoursLater(1));
        await setNext(group._id, hoursLater(20));

        await startDuePhotobooths(hoursLater(20));

        expect((await Photobooth.findById(photoboothId))!.closesAt).toEqual(hoursLater(20));
        expect(await ActivityEvent.countDocuments({ entityId: photoboothId })).toBe(0);
    });
});

describe("the planned time", () => {
    it("is not in a normal read of the group", async () => {
        const group = await makeGroup();
        await startDuePhotobooths(NOW);

        const read = (await Group.findById(group._id))!;
        expect(JSON.stringify(read)).not.toContain("nextPhotoboothAt");
    });

    it("is picked again when the setting changes", async () => {
        const { group, groupId, mia } = await openPhotobooth();

        const updated = await updateGroup(mia, groupId, {
            features: { photobooth: { settings: { perWeek: 7 } } },
        });
        expect(updated.features.photobooth.settings.perWeek).toBe(7);
        expect(await plannedFor(group._id)).toBeNull();

        await startDuePhotobooths(NOW);
        // Daily: always tomorrow, the 30th.
        expect((await plannedFor(group._id))!.toISOString()).toMatch(/^2026-12-30/);
    });
});

describe("getLatestPhotobooth", () => {
    it("hides the others' photos and the chat until yours is in", async () => {
        const { groupId, photoboothId, mia, leo } = await openPhotobooth();
        await addPhotoboothPhoto(leo, groupId, photoboothId, photoOf(groupId), hoursLater(1));

        const before = (await getLatestPhotobooth(mia, groupId, hoursLater(2)))!;
        expect(before.sentBy.map(String)).toEqual([leo]);
        expect(before.photos).toBeNull();
        expect(before.chat).toBeNull();

        await addPhotoboothPhoto(mia, groupId, photoboothId, photoOf(groupId), hoursLater(3));

        const after = (await getLatestPhotobooth(mia, groupId, hoursLater(3)))!;
        expect(after.photos).toHaveLength(2);
        expect(after.photos![0]).toMatchObject({
            backUrl: expect.stringContaining("/back"),
            frontUrl: expect.stringContaining("/front"),
            sentAt: hoursLater(1),
        });
        expect(after.chat).not.toBeNull();
    });

    it("shows them to everyone once it is over", async () => {
        const { groupId, photoboothId, mia, leo } = await openPhotobooth();
        await addPhotoboothPhoto(leo, groupId, photoboothId, photoOf(groupId), hoursLater(1));

        const photobooth = await getLatestPhotobooth(mia, groupId, hoursLater(24));
        expect(photobooth!.photos).toHaveLength(1);
    });

    it("leaves out one that is over and got no photos", async () => {
        const { groupId, mia } = await openPhotobooth();
        expect(await getLatestPhotobooth(mia, groupId, hoursLater(25))).toBeNull();
    });

    it("is only for members", async () => {
        const { groupId } = await openPhotobooth();
        const stranger = await makeUser();
        await expect(getLatestPhotobooth(stranger._id.toString(), groupId)).rejects.toThrow(
            ForbiddenError
        );
    });
});

describe("getNextPhotobooth", () => {
    it("says roughly when, and never the time", async () => {
        const { group, groupId, mia } = await openPhotobooth();
        await setNext(group._id, new Date("2027-01-02T15:40:00Z"));
        expect(await getNextPhotobooth(mia, groupId, NOW)).toBe("thisWeek");
    });

    it("is null without a planned one", async () => {
        const { group, groupId, mia } = await openPhotobooth();
        await setNext(group._id, null);
        expect(await getNextPhotobooth(mia, groupId, NOW)).toBeNull();
    });

    it("is only for members", async () => {
        const { groupId } = await openPhotobooth();
        const stranger = await makeUser();
        await expect(getNextPhotobooth(stranger._id.toString(), groupId)).rejects.toThrow(
            ForbiddenError
        );
    });
});

describe("getPhotobooth", () => {
    it("opens an old one, also when there is a newer one", async () => {
        const { group, groupId, photoboothId, mia, leo } = await openPhotobooth();
        await addPhotoboothPhoto(leo, groupId, photoboothId, photoOf(groupId), hoursLater(1));
        // Still open, and Mia hasn't sent hers.
        expect((await getPhotobooth(mia, groupId, photoboothId, hoursLater(2))).photos).toBeNull();

        await setNext(group._id, hoursLater(48));
        await startDuePhotobooths(hoursLater(48));

        const old = await getPhotobooth(mia, groupId, photoboothId, hoursLater(49));
        expect(old._id.toString()).toBe(photoboothId);
        expect(old.photos).toHaveLength(1);
        expect(old.chat).not.toBeNull();
    });

    it("is only for members, and only in its own group", async () => {
        const { groupId, photoboothId, mia } = await openPhotobooth();
        const stranger = (await makeUser())._id.toString();
        await expect(getPhotobooth(stranger, groupId, photoboothId)).rejects.toThrow(
            ForbiddenError
        );
        const other = await makeGroup({
            members: [{ user: new mongoose.Types.ObjectId(mia), name: "Mia" }],
        });
        await expect(getPhotobooth(mia, other._id.toString(), photoboothId)).rejects.toThrow(
            NotFoundError
        );
    });
});

describe("addPhotoboothPhoto", () => {
    it("gives one point", async () => {
        const { group, groupId, photoboothId, mia } = await openPhotobooth();
        await addPhotoboothPhoto(mia, groupId, photoboothId, photoOf(groupId), hoursLater(1));

        const { members } = (await Group.findById(group._id))!;
        expect(members.map(({ points }) => points)).toEqual([1, 0]);
    });

    it("takes one per person, also when they come at the same time", async () => {
        const { group, groupId, photoboothId, mia } = await openPhotobooth();
        const send = () =>
            addPhotoboothPhoto(mia, groupId, photoboothId, photoOf(groupId), hoursLater(1));

        const results = await Promise.allSettled([send(), send()]);

        const failed = results.filter((result) => result.status === "rejected");
        expect(failed).toHaveLength(1);
        expect(failed[0].reason).toBeInstanceOf(ConflictError);
        expect((await Photobooth.findById(photoboothId))!.photos).toHaveLength(1);
        expect((await Group.findById(group._id))!.members[0].points).toBe(1);
    });

    it("takes none once it is over", async () => {
        const { groupId, photoboothId, mia } = await openPhotobooth();
        await expect(
            addPhotoboothPhoto(mia, groupId, photoboothId, photoOf(groupId), hoursLater(24))
        ).rejects.toThrow(ValidationError);
    });

    it("refuses photos from another group's folder", async () => {
        const { groupId, photoboothId, mia } = await openPhotobooth();
        const foreign = { ...photoOf(groupId), frontKey: "other/photobooth/x/front" };
        await expect(
            addPhotoboothPhoto(mia, groupId, photoboothId, foreign, hoursLater(1))
        ).rejects.toThrow(ValidationError);
    });
});

it("counts the start and the others' photos as new, not your own", async () => {
    const { groupId, photoboothId, mia, leo } = await openPhotobooth();
    await addPhotoboothPhoto(leo, groupId, photoboothId, photoOf(groupId), hoursLater(1));

    expect((await getMissedActivity(groupId, mia)).photobooth).toBe(2);
    expect((await getMissedActivity(groupId, leo)).photobooth).toBe(1);
});

it("goes with the group", async () => {
    const { groupId, mia } = await openPhotobooth();
    await deleteGroup(mia, groupId);
    expect(await Photobooth.countDocuments()).toBe(0);
});
