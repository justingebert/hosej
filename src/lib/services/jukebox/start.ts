import type { Types } from "mongoose";
import Group from "@/db/models/Group";
import Jukebox from "@/db/models/Jukebox";
import JukeboxTemplate from "@/db/models/JukeboxTemplate";
import { ConflictError, NotFoundError } from "@/lib/api/errorHandling";
import { notify } from "@/lib/integrations/expoPush";
import { sendNotification } from "@/lib/integrations/push";
import { NotificationEvent } from "@/lib/notifications/templates";
import { clearActivityForEntities, recordActivity } from "@/lib/services/activity";
import { createChatForEntity } from "@/lib/services/chat";
import { isUserInGroup } from "@/lib/services/group";
import { isDue, jobRun, nextStart } from "@/lib/services/rally/schedule";
import { ActivityFeature, ActivityType } from "@/types/models/activityEvent";
import { EntityModel } from "@/types/models/chat";
import type { GroupDocument } from "@/types/models/group";

type Id = string | Types.ObjectId;
type Theme = { title: string; templateId?: Types.ObjectId };

const isDuplicateKeyError = (error: unknown) => (error as { code?: number })?.code === 11000;

const findRunning = (groupId: Id) =>
    Jukebox.findOne({ groupId, active: true }).select("createdAt").lean();

/** One from the group's packs that it hasn't had, in mixed order, otherwise its own theme. */
async function pickTheme(group: GroupDocument): Promise<Theme> {
    const { packs, theme } = group.features.jukebox.settings;
    const fromPacks = await JukeboxTemplate.find({ packId: { $in: packs } }).lean();
    const had = await Jukebox.find({ groupId: group._id }).select("title templateId").lean();

    const open = fromPacks.filter((template) =>
        had.every(
            ({ title, templateId }) => title !== template.theme && !templateId?.equals(template._id)
        )
    );
    if (open.length === 0) return { title: theme };
    const next = open[Math.floor(Math.random() * open.length)];
    return { title: next.theme, templateId: next._id };
}

/** Returns false when one is running already: the database takes only one per group. */
export async function createGroupJukebox(
    groupId: Id,
    theme: Theme,
    startedBy?: string
): Promise<boolean> {
    let jukebox;
    try {
        jukebox = await Jukebox.create({ groupId, active: true, ...theme });
    } catch (error) {
        if (isDuplicateKeyError(error)) return false;
        throw error;
    }

    const chat = await createChatForEntity(groupId, jukebox._id, EntityModel.Jukebox);
    jukebox.chat = chat._id;
    await jukebox.save();

    recordActivity({
        groupId,
        actorUser: startedBy,
        type: ActivityType.JukeboxActivated,
        feature: ActivityFeature.Jukebox,
        entityId: String(jukebox._id),
        meta: { title: jukebox.title },
    }).catch((err) => console.error("Activity log failed", err));
    return true;
}

/** On the web and in the app. The two have separate audiences. */
async function tellGroup(group: GroupDocument, theme: string, exceptUserId?: string) {
    const userIds = group.members
        .map(({ user }) => user)
        .filter((id) => id.toString() !== exceptUserId);
    if (userIds.length === 0) return;

    const groupId = group._id.toString();
    const message = { event: NotificationEvent.JukeboxNew, context: { theme }, groupId, userIds };
    await sendNotification(message);
    await notify({ ...message, prefKey: "jukeboxNew", data: { type: "jukeboxNew", groupId } });
}

/** End the running one and start the next. Does nothing when somebody was faster. */
async function startNext(group: GroupDocument, ending?: Id, startedBy?: string): Promise<void> {
    const theme = await pickTheme(group);
    if (ending) {
        const { modifiedCount } = await Jukebox.updateOne(
            { _id: ending, groupId: group._id },
            { active: false }
        );
        if (modifiedCount === 1) {
            clearActivityForEntities([ending]).catch((err) =>
                console.error("Activity cleanup failed", err)
            );
        }
    }
    if (await createGroupJukebox(group._id, theme, startedBy)) {
        await tellGroup(group, theme.title, startedBy);
    }
}

/** The daily job, for one group. */
export async function startDueJukebox(group: GroupDocument, now = new Date()): Promise<void> {
    const { everyDays } = group.features.jukebox.settings;
    if (everyDays === null) return;

    const running = await findRunning(group._id);
    if (running && !isDue(jobRun(running.createdAt, everyDays), now)) return;
    await startNext(group, running?._id);
}

/**
 * Open to any member. `ending` is the one they saw running: a second tap on "Start"
 * must not end the new one.
 */
export async function startJukeboxByHand(
    userId: string,
    groupId: string,
    ending?: string
): Promise<void> {
    await isUserInGroup(userId, groupId);
    const group = await Group.findById(groupId);
    if (!group) throw new NotFoundError("Group not found");
    if (group.features.jukebox.settings.everyDays !== null) {
        throw new ConflictError("In this group, the next Jukebox starts by itself");
    }
    await startNext(group, ending, userId);
}

/** When the next one starts. `null` in `startsAt` means that the group starts it by hand. */
export async function getNextJukebox(
    userId: string,
    groupId: string,
    now = new Date()
): Promise<{ startsAt: Date | null }> {
    await isUserInGroup(userId, groupId);
    const group = await Group.findById(groupId);
    if (!group) throw new NotFoundError("Group not found");

    const running = await findRunning(groupId);
    return nextStart({
        // Unlike a Rally, the next one is always there.
        waiting: [{ startOn: null }],
        lastStart: running?.createdAt ?? null,
        everyDays: group.features.jukebox.settings.everyDays,
        now,
    })!;
}
