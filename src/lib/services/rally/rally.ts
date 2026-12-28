import Rally from "@/db/models/Rally";
import Group from "@/db/models/Group";
import User from "@/db/models/User";
import { Types } from "mongoose";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import { generateSignedUrl } from "@/lib/integrations/storage";
import { resolveAvatarUrl } from "@/lib/services/user/user";
import { isUserInGroup, addPointsToMember } from "@/lib/services/group";
import { createChatForEntity } from "@/lib/services/chat";
import { EntityModel } from "@/types/models/chat";
import { sendNotification } from "@/lib/integrations/push";
import { notify } from "@/lib/integrations/expoPush";
import { NotificationEvent } from "@/lib/notifications/templates";
import {
    CREATED_RALLY_POINTS,
    SUBMITTED_RALLY_POINTS,
    VOTED_RALLY_POINTS,
} from "@/lib/utils/POINT_CONFIG";
import { assertImageKeyInFolder } from "@/lib/utils/imageKey";
import { RallyStatus } from "@/types/models/rally";
import type { NextRally, RallyDocument } from "@/types/models/rally";
import type { GroupDocument } from "@/types/models/group";
import { isDue, jobRun, nextStart, startOfDay } from "./schedule";
import { clearActivityForEntities, recordActivity } from "@/lib/services/activity";
import { ActivityFeature, ActivityType } from "@/types/models/activityEvent";

const SIGNED_URL_TTL_SECONDS = 60 * 60;

const RUNNING = [RallyStatus.Submission, RallyStatus.Voting];

type Id = string | Types.ObjectId;

// ─── Photos, voting, finished ───────────────────────────────────────────────

/** Tell the group on the web and in the app. The two have separate audiences. */
async function tellGroup(group: GroupDocument, event: NotificationEvent, exceptUserId?: string) {
    const userIds = group.members
        .map((member) => member.user)
        .filter((id) => id.toString() !== exceptUserId);
    if (userIds.length === 0) return;

    const groupId = group._id.toString();
    const message = { event, context: { groupName: group.name }, groupId, userIds };
    await sendNotification(message);
    await notify({ ...message, prefKey: "rallyNew", data: { type: "rallyNew", groupId } });
}

/** Open it for photos. Returns false when it is not waiting anymore. */
async function startRally(
    rally: RallyDocument,
    group: GroupDocument,
    { now, submissionEnd, startedBy }: { now: Date; submissionEnd: Date; startedBy?: string }
): Promise<boolean> {
    const { modifiedCount } = await Rally.updateOne(
        { _id: rally._id, status: RallyStatus.Created },
        { status: RallyStatus.Submission, startTime: now, submissionEnd }
    );
    if (modifiedCount === 0) return false;

    recordActivity({
        groupId: group._id,
        actorUser: startedBy,
        type: ActivityType.RallyActivated,
        feature: ActivityFeature.Rally,
        entityId: rally._id.toString(),
        meta: { task: rally.task },
    }).catch((err) => console.error("Activity log failed", err));

    await tellGroup(group, NotificationEvent.RallyStarted, startedBy);
    return true;
}

/**
 * The finished Rallies on the page: for the rest of their last day, and the latest with
 * photos until the next one starts. Several when they ended on the same day.
 */
async function finishedOnPage(groupId: Id, now: Date): Promise<RallyDocument[]> {
    const finished = { groupId, status: RallyStatus.Completed };
    const endedToday = { votingEnd: { $gte: startOfDay(now) } };
    if (await Rally.exists({ groupId, status: { $in: RUNNING } })) {
        return Rally.find({ ...finished, ...endedToday });
    }

    const latest = await Rally.findOne(finished).sort({ votingEnd: -1 });
    if (!latest?.votingEnd) return [];
    return Rally.find({
        ...finished,
        votingEnd: { $gte: startOfDay(latest.votingEnd) },
        $or: [endedToday, { "submissions.0": { $exists: true } }],
    });
}

/** What happened in Rallies that left the page is no news anymore. */
async function clearOldActivity(groupId: Id, now: Date): Promise<void> {
    const onPage = await finishedOnPage(groupId, now);
    const gone = await Rally.find({
        groupId,
        status: RallyStatus.Completed,
        _id: { $nin: onPage.map(({ _id }) => _id) },
    }).select("_id");
    await clearActivityForEntities(gone.map(({ _id }) => _id)).catch((err) =>
        console.error("Activity cleanup failed", err)
    );
}

/** Close the photos, or the vote, of everything whose day has come. */
async function advanceRunning(group: GroupDocument, now: Date): Promise<void> {
    const running = await Rally.find({ groupId: group._id, status: { $in: RUNNING } });

    for (const rally of running) {
        if (rally.status === RallyStatus.Submission && isDue(rally.submissionEnd, now)) {
            // Without photos there is nothing to vote for.
            const empty = rally.submissions.length === 0;
            rally.status = empty ? RallyStatus.Completed : RallyStatus.Voting;
            rally.votingEnd = empty ? now : jobRun(now, 1);
            await rally.save();
            if (!empty) await tellGroup(group, NotificationEvent.RallyVoting);
        } else if (rally.status === RallyStatus.Voting && isDue(rally.votingEnd, now)) {
            rally.status = RallyStatus.Completed;
            rally.votingEnd = now;
            await rally.save();
            await tellGroup(group, NotificationEvent.RallyResults);
        }
    }
}

/** What is waiting, oldest first, and when the latest one started. */
async function getQueue(groupId: Id) {
    const [waiting, last] = await Promise.all([
        Rally.find({ groupId, status: RallyStatus.Created }).sort({ createdAt: 1 }),
        Rally.findOne({
            groupId,
            status: { $ne: RallyStatus.Created },
            startTime: { $ne: null },
        }).sort({
            startTime: -1,
        }),
    ]);
    return { waiting, lastStart: last?.startTime ?? null };
}

/**
 * What comes next of those waiting for their turn: members' own Rallies first, oldest
 * first, then the tasks from packs in mixed order. Not at random: two people who tap
 * "Start" at the same moment have to get the same one.
 */
function nextInLine({ waiting, lastStart }: Awaited<ReturnType<typeof getQueue>>) {
    const inLine = waiting.filter(({ startOn }) => !startOn);
    const own = inLine.find(({ templateId }) => !templateId);
    return own ?? inLine[(lastStart?.getTime() ?? 0) % inLine.length];
}

/** Start what has its day today, and the next in line when the group's rhythm says so. */
async function startDue(group: GroupDocument, now: Date): Promise<void> {
    const queue = await getQueue(group._id);
    const { waiting, lastStart } = queue;
    const start = (rally: RallyDocument) =>
        startRally(rally, group, { now, submissionEnd: jobRun(now, rally.lengthInDays) });

    const dated = waiting.filter(({ startOn }) => isDue(startOn, now));
    for (const rally of dated) await start(rally);
    if (dated.length > 0) return;

    const { everyDays } = group.features.rallies.settings;
    const next = nextInLine(queue);
    if (!next || everyDays === null) return;
    if (lastStart && !isDue(jobRun(lastStart, everyDays), now)) return;

    // One at a time, and the winner is on the page for at least a day.
    const busy = await Rally.exists({
        groupId: group._id,
        $or: [
            { status: { $in: RUNNING } },
            { status: RallyStatus.Completed, votingEnd: { $gte: startOfDay(now) } },
        ],
    });
    if (!busy) await start(next);
}

/** The daily job, for one group. */
export async function processRallyStateTransitions(groupId: string, now = new Date()) {
    const group = await Group.findById(groupId);
    if (!group) return;

    await advanceRunning(group, now);
    await startDue(group, now);
    await clearOldActivity(groupId, now);
}

// ─── Reading, writing and starting ──────────────────────────────────────────

/**
 * The Rallies on the page: running ones and the latest finished one. With `next`
 * when none is running.
 */
export async function getActiveRallies(
    userId: string,
    groupId: string
): Promise<{ rallies: RallyDocument[]; next: NextRally; message?: string }> {
    await isUserInGroup(userId, groupId);

    const group = await Group.findById(groupId);
    if (!group) throw new NotFoundError("Group not found");

    const now = new Date();
    const running = await Rally.find({ groupId, status: { $in: RUNNING } });
    const rallies = [...running, ...(await finishedOnPage(groupId, now))];

    let next: NextRally = null;
    if (running.length === 0) {
        const { everyDays } = group.features.rallies.settings;
        next = nextStart({ ...(await getQueue(groupId)), everyDays, now });
    }

    if (rallies.length === 0) {
        return { message: "No active rallies", rallies, next };
    }

    return { rallies, next };
}

/** An old Rally, opened from the history. */
export async function getFinishedRally(
    userId: string,
    groupId: string,
    rallyId: string
): Promise<RallyDocument> {
    await isUserInGroup(userId, groupId);

    const rally = await Rally.findOne({ groupId, _id: rallyId, status: RallyStatus.Completed });
    if (!rally) throw new NotFoundError("Rally not found");
    return rally;
}

type NewRally = { task: string; lengthInDays: number; startOn?: Date; templateId?: Types.ObjectId };

/**
 * Create a new rally for a group. With authorization and points
 */
export async function createRallyByUser(
    userId: string,
    groupId: string,
    data: NewRally
): Promise<void> {
    await isUserInGroup(userId, groupId);

    const { task, lengthInDays } = data;
    if (!task || !lengthInDays) {
        throw new ValidationError("task and lengthInDays are required");
    }

    const group = await Group.findById(groupId);
    const submittingUser = await User.findById(userId);
    if (!group || !submittingUser) throw new NotFoundError("Group or user not found");

    await createRally(groupId, data, userId);

    await addPointsToMember(group, userId, CREATED_RALLY_POINTS);
}

/**
 * Create a new rally for a group.
 */
export async function createRally(
    groupId: string | Types.ObjectId,
    data: NewRally,
    createdBy?: string
): Promise<void> {
    const newRally = new Rally({
        groupId,
        task: data.task,
        lengthInDays: data.lengthInDays,
        startOn: data.startOn,
        templateId: data.templateId,
        createdBy,
    });
    await newRally.save();
    const chat = await createChatForEntity(groupId, newRally._id, EntityModel.Rally);
    newRally.chat = chat._id;
    await newRally.save();
}

/** Start the next in line right now. Does nothing when none is waiting for its turn. */
export async function startNextRally(group: GroupDocument, startedBy?: string): Promise<void> {
    const now = new Date();
    const next = nextInLine(await getQueue(group._id));
    if (!next) return;

    // The rest of today comes on top: one day is never just a few hours.
    const submissionEnd = jobRun(now, next.lengthInDays + 1);
    if (await startRally(next, group, { now, submissionEnd, startedBy })) {
        await clearOldActivity(group._id, now);
    }
}

/**
 * Start the next Rally by hand and return what is running. Open to any member:
 * one runs at a time, so the worst a member can do is start it a bit early.
 */
export async function activateRallies(
    userId: string,
    groupId: string
): Promise<{ rallies: RallyDocument[] }> {
    await isUserInGroup(userId, groupId);

    const group = await Group.findById(groupId);
    if (!group) throw new NotFoundError("Group not found");

    const running = { groupId, status: { $in: RUNNING } };
    if (!(await Rally.exists(running))) await startNextRally(group, userId);

    return { rallies: await Rally.find(running) };
}

/**
 * Get submissions for a rally with presigned S3 URLs, sorted by vote count.
 * Until voting starts, that is only your own.
 */
export async function getSubmissions(
    userId: string,
    groupId: string,
    rallyId: string
): Promise<Record<string, unknown>[]> {
    await isUserInGroup(userId, groupId);

    const rally = await Rally.findOne({ groupId, _id: rallyId });
    if (!rally) throw new NotFoundError("Rally not found");

    const visible = rally.submissions.filter(
        (s) => rally.status !== RallyStatus.Submission || s.userId.toString() === userId
    );

    // Look up avatars for everyone who submitted, in one query.
    const submitterIds = visible.map((s) => s.userId);
    const submitters = await User.find({ _id: { $in: submitterIds } }, { avatar: 1 }).lean();
    const avatarKeyById = new Map(submitters.map((u) => [u._id.toString(), u.avatar]));

    const submissions = await Promise.all(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        visible.map(async (submission: any) => {
            // An hour, not minutes: the mobile client holds a rally screen open far
            // longer than a browser tab, and an expired URL renders as a blank image
            // with no error to catch (the query already succeeded).
            const { url } = await generateSignedUrl(submission.imageKey, SIGNED_URL_TTL_SECONDS);
            const avatarKey = avatarKeyById.get(submission.userId.toString());
            const avatarUrl = (await resolveAvatarUrl(avatarKey)) ?? undefined;

            return {
                ...(submission.toObject ? submission.toObject() : submission),
                imageUrl: url,
                avatarUrl,
            };
        })
    );

    submissions.sort((a, b) => b.votes.length - a.votes.length);

    return submissions;
}

/**
 * Add a submission to a rally.
 * Prevents duplicate submissions from the same user.
 * Only allowed during the submission phase.
 */
export async function addSubmission(
    userId: string,
    groupId: string,
    rallyId: string,
    imageKey: string
): Promise<RallyDocument> {
    await isUserInGroup(userId, groupId);

    if (!imageKey) {
        throw new ValidationError("imageKey is required");
    }
    assertImageKeyInFolder(imageKey, groupId);

    const group = await Group.findById(groupId);
    const sendUser = await User.findById(userId);
    if (!group || !sendUser) throw new NotFoundError("Group or user not found");

    const rally = await Rally.findOne({ groupId, _id: rallyId });
    if (!rally) throw new NotFoundError("Rally not found");

    if (rally.status !== RallyStatus.Submission) {
        throw new ValidationError("Submissions are not accepted in this phase");
    }

    const existingSubmission = rally.submissions.find((s) => s.userId.toString() === userId);
    if (existingSubmission) {
        throw new ConflictError("You have already submitted to this rally");
    }

    const newSubmission = {
        userId: sendUser._id,
        username: sendUser.username,
        imageKey,
        time: Date.now(),
    };

    const updatedRally = await Rally.findByIdAndUpdate(
        rallyId,
        { $push: { submissions: newSubmission } },
        { new: true, runValidators: true }
    );

    if (!updatedRally) throw new NotFoundError("Rally not found");

    await addPointsToMember(group, userId, SUBMITTED_RALLY_POINTS);

    recordActivity({
        groupId,
        actorUser: userId,
        type: ActivityType.RallySubmission,
        feature: ActivityFeature.Rally,
        entityId: rallyId,
    }).catch((err) => console.error("Activity log failed", err));

    return updatedRally;
}

/**
 * Vote on a rally submission.
 * Prevents: self-voting, duplicate votes, voting when not in voting phase.
 * Uses atomic $push to prevent race conditions on duplicate votes.
 */
export async function voteOnSubmission(
    userId: string,
    groupId: string,
    rallyId: string,
    submissionId: string
): Promise<void> {
    await isUserInGroup(userId, groupId);

    const group = await Group.findById(groupId);
    if (!group) throw new NotFoundError("Group not found");

    const rally = await Rally.findOne({ groupId, _id: rallyId });
    if (!rally) throw new NotFoundError("Rally not found");

    if (rally.status !== RallyStatus.Voting) {
        throw new ValidationError("Voting is not open for this rally");
    }

    const submission = rally.submissions.find((s) => s._id.toString() === submissionId);
    if (!submission) throw new NotFoundError("Submission not found");

    if (submission.userId.toString() === userId) {
        throw new ConflictError("You cannot vote on your own submission");
    }

    // Atomic $push with duplicate guard — prevents race conditions
    const result = await Rally.updateOne(
        {
            _id: rallyId,
            // One vote per Rally, not one per photo.
            "submissions.votes.user": { $ne: new Types.ObjectId(userId) },
        },
        {
            $push: {
                "submissions.$[photo].votes": {
                    user: new Types.ObjectId(userId),
                    time: new Date(),
                },
            },
        },
        { arrayFilters: [{ "photo._id": new Types.ObjectId(submissionId) }] }
    );

    if (result.modifiedCount === 0) {
        throw new ConflictError("User already voted");
    }

    await addPointsToMember(group, userId, VOTED_RALLY_POINTS);

    recordActivity({
        groupId,
        actorUser: userId,
        type: ActivityType.RallyVote,
        feature: ActivityFeature.Rally,
        entityId: rallyId,
    }).catch((err) => console.error("Activity log failed", err));
}
