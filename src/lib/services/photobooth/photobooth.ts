import type { Types } from "mongoose";
import Group from "@/db/models/Group";
import Photobooth from "@/db/models/Photobooth";
import User from "@/db/models/User";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import { notify } from "@/lib/integrations/expoPush";
import { generateSignedUrl } from "@/lib/integrations/storage";
import { NotificationEvent } from "@/lib/notifications/templates";
import { clearActivityForEntities, recordActivity } from "@/lib/services/activity";
import { createChatForEntity } from "@/lib/services/chat";
import { addPointsToMember, isUserInGroup } from "@/lib/services/group";
import { assertImageKeyInFolder } from "@/lib/utils/imageKey";
import { SENT_PHOTOBOOTH_PHOTO_POINTS } from "@/lib/utils/POINT_CONFIG";
import { ActivityFeature, ActivityType } from "@/types/models/activityEvent";
import { EntityModel } from "@/types/models/chat";
import type { GroupDocument } from "@/types/models/group";
import type { NextPhotobooth, PhotoboothDocument, PhotoboothView } from "@/types/models/photobooth";
import { nextPhotoboothAt, roughly } from "./surprise";

const OPEN_FOR_MS = 24 * 60 * 60 * 1000;
/** As long as for Rally photos: a page in the app stays open for a while. */
const SIGNED_URL_TTL_SECONDS = 60 * 60;

// ─── Starting ───────────────────────────────────────────────────────────────

/**
 * The job that runs every 15 minutes. Starts what is due, however late the job is,
 * and picks a time for groups that have none yet. Safe to run twice at once: only
 * the run that moves a group's time on starts its photobooth.
 */
export async function startDuePhotobooths(now = new Date()): Promise<void> {
    const wantsPhotobooth = { "features.photobooth.settings.perWeek": { $ne: 0 } };
    const groups = await Group.find({
        ...wantsPhotobooth,
        $or: [{ nextPhotoboothAt: null }, { nextPhotoboothAt: { $lte: now } }],
    }).select("+nextPhotoboothAt");

    for (const group of groups) {
        try {
            const due = group.nextPhotoboothAt ?? null;
            const next = nextPhotoboothAt(group.features.photobooth.settings.perWeek, now);
            const { modifiedCount } = await Group.updateOne(
                { _id: group._id, nextPhotoboothAt: due },
                { nextPhotoboothAt: next }
            );
            if (due && modifiedCount === 1) await startPhotobooth(group, now);
        } catch (error) {
            console.error(`Photobooth failed for group ${group._id}:`, error);
        }
    }
}

export async function startPhotobooth(
    group: GroupDocument,
    now: Date
): Promise<PhotoboothDocument> {
    const groupId = group._id;
    const before = await Photobooth.find({ groupId }).select("_id");
    // One at a time: with daily photobooths the last one can still be open.
    await Photobooth.updateMany({ groupId, closesAt: { $gt: now } }, { closesAt: now });
    await clearActivityForEntities(before.map(({ _id }) => _id)).catch((err) =>
        console.error("Activity cleanup failed", err)
    );

    const photobooth = new Photobooth({
        groupId,
        startedAt: now,
        closesAt: new Date(now.getTime() + OPEN_FOR_MS),
    });
    const chat = await createChatForEntity(groupId, photobooth._id, EntityModel.Photobooth);
    photobooth.chat = chat._id;
    await photobooth.save();

    await recordActivity({
        groupId,
        type: ActivityType.PhotoboothStarted,
        feature: ActivityFeature.Photobooth,
        entityId: photobooth._id.toString(),
    }).catch((err) => console.error("Activity log failed", err));

    // Only to the app: the web app has no Photobooths.
    await notify({
        event: NotificationEvent.PhotoboothStarted,
        context: { groupName: group.name },
        groupId,
        prefKey: "photoboothNew",
        data: { type: "photoboothNew", groupId: groupId.toString() },
    });
    return photobooth;
}

// ─── Reading and sending ────────────────────────────────────────────────────

/**
 * The open photobooth, or the latest one with photos. The others' photos stay hidden
 * until yours is in or the photobooth is over.
 */
export async function getLatestPhotobooth(
    userId: string,
    groupId: string,
    now = new Date()
): Promise<PhotoboothView | null> {
    await isUserInGroup(userId, groupId);

    const photobooth = await Photobooth.findOne({
        groupId,
        $or: [{ closesAt: { $gt: now } }, { "photos.0": { $exists: true } }],
    }).sort({ startedAt: -1 });
    return photobooth && viewOf(photobooth, userId, now);
}

/** Only roughly: the exact time stays on the server. Null when none is planned. */
export async function getNextPhotobooth(
    userId: string,
    groupId: string,
    now = new Date()
): Promise<NextPhotobooth | null> {
    await isUserInGroup(userId, groupId);

    const group = await Group.findById(groupId).select("+nextPhotoboothAt");
    if (!group?.nextPhotoboothAt) return null;
    return roughly(group.nextPhotoboothAt, group.features.photobooth.settings.perWeek, now);
}

/** An old one, to look back at. */
export async function getPhotobooth(
    userId: string,
    groupId: string,
    photoboothId: string,
    now = new Date()
): Promise<PhotoboothView> {
    await isUserInGroup(userId, groupId);

    const photobooth = await Photobooth.findOne({ _id: photoboothId, groupId });
    if (!photobooth) throw new NotFoundError("Photobooth not found");
    return viewOf(photobooth, userId, now);
}

async function viewOf(
    { _id, startedAt, closesAt, photos, chat }: PhotoboothDocument,
    userId: string,
    now: Date
): Promise<PhotoboothView> {
    const isMine = (id: Types.ObjectId) => id.toString() === userId;
    const mayLook = closesAt <= now || photos.some((photo) => isMine(photo.userId));

    return {
        _id,
        startedAt,
        closesAt,
        sentBy: photos.map((photo) => photo.userId),
        photos: mayLook ? await Promise.all(photos.map(withUrls)) : null,
        chat: mayLook ? chat : null,
    };
}

async function withUrls({
    _id,
    userId,
    username,
    backKey,
    frontKey,
    sentAt,
}: PhotoboothDocument["photos"][number]) {
    const [back, front] = await Promise.all(
        [backKey, frontKey].map((key) => generateSignedUrl(key, SIGNED_URL_TTL_SECONDS))
    );
    return { _id, userId, username, backUrl: back.url, frontUrl: front.url, sentAt };
}

/** Both photos at once. One per person, and only while the photobooth is open. */
export async function addPhotoboothPhoto(
    userId: string,
    groupId: string,
    photoboothId: string,
    { backKey, frontKey }: { backKey: string; frontKey: string },
    now = new Date()
): Promise<void> {
    await isUserInGroup(userId, groupId);
    assertImageKeyInFolder(backKey, groupId);
    assertImageKeyInFolder(frontKey, groupId);

    const [group, user, photobooth] = await Promise.all([
        Group.findById(groupId),
        User.findById(userId),
        Photobooth.findOne({ _id: photoboothId, groupId }),
    ]);
    if (!group || !user) throw new NotFoundError("Group or user not found");
    if (!photobooth) throw new NotFoundError("Photobooth not found");
    if (photobooth.closesAt <= now) throw new ValidationError("This Photobooth is over");

    const { modifiedCount } = await Photobooth.updateOne(
        { _id: photoboothId, "photos.userId": { $ne: user._id } },
        {
            $push: {
                photos: {
                    userId: user._id,
                    username: user.username,
                    backKey,
                    frontKey,
                    sentAt: now,
                },
            },
        }
    );
    if (modifiedCount === 0) throw new ConflictError("You have already sent a photo");

    await addPointsToMember(group, userId, SENT_PHOTOBOOTH_PHOTO_POINTS);

    await recordActivity({
        groupId,
        actorUser: userId,
        type: ActivityType.PhotoboothPhoto,
        feature: ActivityFeature.Photobooth,
        entityId: photoboothId,
    }).catch((err) => console.error("Activity log failed", err));
}
