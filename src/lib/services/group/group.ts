import { Types } from "mongoose";
import Group from "@/db/models/Group";
import User from "@/db/models/User";
import Question from "@/db/models/Question";
import Rally from "@/db/models/Rally";
import { RallyStatus } from "@/types/models/rally";
import Chat from "@/db/models/Chat";
import Jukebox from "@/db/models/Jukebox";
import type { QuestionType } from "@/types/models/question";
import type {
    GroupDocument,
    GroupLanguage,
    IGroup,
    IGroupMember,
    GroupStatsDTO,
    UpdateGroupFeatures,
    UpdateGroupData,
} from "@/types/models/group";
import { ForbiddenError, NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import {
    addTemplatePackToGroup,
    activateSmartQuestions,
    getLatestPackId,
} from "@/lib/services/question";
import { resolveAvatarUrl } from "@/lib/services/user/user";
import { createGroupJukebox } from "../jukebox";
import { createRally, startNextRally } from "../rally";
import { deleteGroupContent } from "./content";

/**
 * Enrich a list of group members with avatar/lastOnline pulled from the
 * User collection. Returns a new array — does not mutate the input.
 */
export async function enrichMembersWithUserData(
    members: IGroupMember[]
): Promise<Array<IGroupMember & { avatarUrl?: string; lastOnline?: Date }>> {
    if (members.length === 0) return [];
    const memberIds = members.map((m) => m.user);
    const users = await User.find({ _id: { $in: memberIds } }, { avatar: 1, lastOnline: 1 }).lean();

    const userById = new Map(users.map((u) => [u._id.toString(), u]));

    return Promise.all(
        members.map(async (m) => {
            const userInfo = userById.get(m.user.toString());
            const avatarUrl = userInfo?.avatar
                ? ((await resolveAvatarUrl(userInfo.avatar)) ?? undefined)
                : undefined;
            return {
                ...m,
                avatarUrl,
                lastOnline: userInfo?.lastOnline ?? undefined,
            };
        })
    );
}

// ─── Authorization helpers ───────────────────────────────────

/**
 * Verify a user is a member of a group. Throws if not.
 * Accepts an optional pre-loaded group to avoid redundant DB calls.
 */
export async function isUserInGroup(
    userId: string,
    groupId: string,
    group?: GroupDocument | null
): Promise<void> {
    const g = group ?? (await Group.findById(groupId));
    if (!g) throw new NotFoundError("Group not found");

    const isMember = g.members.some((member: IGroupMember) => member.user.toString() === userId);
    if (!isMember) {
        throw new ForbiddenError("User is not a member of this group");
    }
}

/**
 * Verify a user is the admin of a group. Throws if not.
 * Accepts an optional pre-loaded group to avoid redundant DB calls.
 */
export async function isUserAdmin(
    userId: string,
    groupId: string,
    group?: GroupDocument | null
): Promise<void> {
    const g = group ?? (await Group.findById(groupId));
    if (!g) throw new NotFoundError("Group not found");

    const isAdmin = g.admin.toString() === userId.toString();
    if (!isAdmin) {
        throw new ForbiddenError("You are not an admin of this group");
    }
}

// ─── Group CRUD ──────────────────────────────────────────────

//TODO move to config
const STARTER_PACK_BY_LANGUAGE: Record<GroupLanguage, string> = {
    de: "starterpack-v3-de",
    en: "starterpack-v3-en",
};
//TODO move to config
const STARTER_RALLY_TASK_BY_LANGUAGE: Record<GroupLanguage, string> = {
    de: "Das lustigste Foto in deiner Galerie, ohne Erklärung",
    en: "The funniest photo on your phone, no explanation",
};

//TODO move to config
/** Also in the "Mixtape" packs, which leave it out for a group that had it. */
export const STARTER_JUKEBOX_THEME_BY_LANGUAGE: Record<GroupLanguage, string> = {
    de: "Bester Song aus deiner Kindheit",
    en: "Best song from your childhood",
};

export async function createGroup(
    userId: string,
    name: string,
    language: GroupLanguage = "de"
): Promise<GroupDocument> {
    if (!name) throw new ValidationError("Group name is required");

    const userAdmin = await User.findById(userId);
    if (!userAdmin) throw new NotFoundError("User not found");

    const member = { user: userAdmin._id, name: userAdmin.username };
    const newGroup = new Group({
        name,
        admin: userAdmin._id,
        language,
        members: [member],
    });
    await newGroup.save();

    userAdmin.groups.push(newGroup._id);
    await userAdmin.save();
    //questions
    const starterPack = await getLatestPackId(STARTER_PACK_BY_LANGUAGE[language]);
    await addTemplatePackToGroup(newGroup._id, starterPack);
    await activateSmartQuestions(newGroup._id);

    //activate stating rally
    await createRally(newGroup._id, {
        task: STARTER_RALLY_TASK_BY_LANGUAGE[language],
        lengthInDays: 2,
    });
    await startNextRally(newGroup, userId);

    await createGroupJukebox(newGroup._id, { title: STARTER_JUKEBOX_THEME_BY_LANGUAGE[language] });
    return newGroup;
}

export async function getUserGroups(userId: string) {
    const user = await User.findById(userId).populate({ path: "groups", model: Group });
    if (!user) throw new NotFoundError("User not found");

    const groups = (user.groups as unknown as GroupDocument[]).map((g) => g.toObject());
    // All groups at once, so the user lookup stays a single query.
    const members = await enrichMembersWithUserData(groups.flatMap((g) => g.members));
    let next = 0;
    return groups.map((g) => ({ ...g, members: g.members.map(() => members[next++]) }));
}

/**
 * Returns all groups (id + name + member count). Admin-only — caller must verify.
 */
export async function getAllGroups(): Promise<
    { _id: string; name: string; memberCount: number }[]
> {
    const groups = await Group.find({}, { name: 1, members: 1 }).lean();
    return groups.map((g) => ({
        _id: g._id.toString(),
        name: g.name,
        memberCount: g.members.length,
    }));
}

/**
 * Get a single group with a computed userIsAdmin flag.
 * Returns a plain object with the extra field, properly typed.
 * Members are enriched with avatar/lastOnline from the User collection.
 */
export async function getGroupWithAdminFlag(
    userId: string,
    groupId: string
): Promise<IGroup & { userIsAdmin: boolean }> {
    const groupDoc = await Group.findById(groupId);
    if (!groupDoc) throw new NotFoundError("Group not found");

    await isUserInGroup(userId, groupId, groupDoc);

    const group = groupDoc.toObject();
    const enrichedMembers = await enrichMembersWithUserData(group.members);
    return {
        ...group,
        members: enrichedMembers as IGroupMember[],
        userIsAdmin: groupDoc.admin.equals(userId),
    };
}

export async function updateGroup(
    userId: string,
    groupId: string,
    data: UpdateGroupData
): Promise<GroupDocument> {
    const group = await Group.findById(groupId);
    if (!group) throw new NotFoundError("Group not found");

    await isUserInGroup(userId, groupId, group);
    await isUserAdmin(userId, groupId, group);

    if (data.name !== undefined) group.name = data.name;
    if (data.features !== undefined) applyFeatureUpdates(group, data.features);

    await group.save();
    return group;
}

function applyFeatureUpdates(group: GroupDocument, features: UpdateGroupFeatures): void {
    for (const featureName of ["questions", "rallies", "jukebox", "photobooth"] as const) {
        const feature = features[featureName];
        if (!feature) continue;

        if (feature.settings) {
            for (const [settingName, value] of Object.entries(feature.settings)) {
                if (value !== undefined) {
                    group.set(`features.${featureName}.settings.${settingName}`, value);
                }
            }
        }
    }

    // The next check picks a time that fits the new setting.
    if (features.photobooth?.settings?.perWeek !== undefined) group.set("nextPhotoboothAt", null);
}

/**
 * Delete a group (admin only).
 * Uses bulk $pull instead of looping users one by one.
 */
export async function deleteGroup(userId: string, groupId: string): Promise<void> {
    const group = await Group.findById(groupId);
    if (!group) throw new NotFoundError("Group not found");

    await isUserInGroup(userId, groupId, group);
    await isUserAdmin(userId, groupId, group);

    const memberUserIds = group.members.map((m: IGroupMember) => m.user);
    await User.updateMany({ _id: { $in: memberUserIds } }, { $pull: { groups: groupId } });

    await Group.findByIdAndDelete(groupId);
    await deleteGroupContent(groupId);
}

// ─── Stats ───────────────────────────────────────────────────

export async function getGroupStats(userId: string, groupId: string): Promise<GroupStatsDTO> {
    await isUserInGroup(userId, groupId);

    const group = await Group.findById(groupId);
    if (!group) throw new NotFoundError("Group not found");

    const objectId = new Types.ObjectId(groupId);

    const [
        questionsUsedCount,
        questionsLeftCount,
        questionsByType,
        questionsByUser,
        selfCreatedUsedCount,
        selfCreatedLeftCount,
        packBreakdown,
        ralliesCompletedCount,
        ralliesCreatedCount,
        rallyWins,
        jukeboxStats,
        messages,
    ] = await Promise.all([
        Question.countDocuments({ groupId, used: true }),
        Question.countDocuments({ groupId, used: false }),
        Question.aggregate([
            { $match: { groupId: objectId } },
            { $group: { _id: "$questionType", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
        ]),
        Question.aggregate([
            {
                $match: {
                    groupId: objectId,
                    submittedBy: { $exists: true, $ne: null },
                },
            },
            { $group: { _id: "$submittedBy", count: { $sum: 1 } } },
            {
                $lookup: {
                    from: "users",
                    localField: "_id",
                    foreignField: "_id",
                    as: "user",
                },
            },
            { $unwind: "$user" },
            { $project: { _id: 0, username: "$user.username", count: 1 } },
            { $sort: { count: -1 } },
        ]),
        Question.countDocuments({
            groupId,
            used: true,
            submittedBy: { $exists: true, $ne: null },
        }),
        Question.countDocuments({
            groupId,
            used: false,
            submittedBy: { $exists: true, $ne: null },
        }),
        Question.aggregate([
            {
                $match: {
                    groupId: objectId,
                    templateId: { $exists: true, $ne: null },
                },
            },
            {
                $lookup: {
                    from: "questiontemplates",
                    localField: "templateId",
                    foreignField: "_id",
                    as: "template",
                },
            },
            { $unwind: "$template" },
            {
                $group: {
                    _id: "$template.packId",
                    total: { $sum: 1 },
                    used: { $sum: { $cond: ["$used", 1, 0] } },
                },
            },
            {
                $lookup: {
                    from: "questionpacks",
                    localField: "_id",
                    foreignField: "packId",
                    as: "pack",
                },
            },
            { $unwind: { path: "$pack", preserveNullAndEmptyArrays: true } },
            {
                $project: {
                    _id: 0,
                    packId: "$_id",
                    name: { $ifNull: ["$pack.name", "$_id"] },
                    total: 1,
                    used: 1,
                    left: { $subtract: ["$total", "$used"] },
                },
            },
            { $sort: { name: 1 } },
        ]),
        Rally.countDocuments({ groupId, status: RallyStatus.Completed }),
        // What members wrote, not the many tasks a pack puts in line.
        Rally.countDocuments({ groupId, status: RallyStatus.Created, templateId: null }),
        // Rally wins: only a clear first place counts, so no ties and no rallies without votes
        Rally.aggregate([
            { $match: { groupId: objectId, status: RallyStatus.Completed } },
            { $unwind: "$submissions" },
            {
                $group: {
                    _id: { rally: "$_id", votes: { $size: "$submissions.votes" } },
                    entries: { $sum: 1 },
                    winner: { $first: "$submissions" },
                },
            },
            { $sort: { "_id.votes": -1 } },
            {
                $group: {
                    _id: "$_id.rally",
                    votes: { $first: "$_id.votes" },
                    entries: { $first: "$entries" },
                    winner: { $first: "$winner" },
                },
            },
            { $match: { votes: { $gt: 0 }, entries: 1 } },
            { $group: { _id: "$winner.userId", wins: { $sum: 1 } } },
            {
                $lookup: {
                    from: "users",
                    localField: "_id",
                    foreignField: "_id",
                    as: "user",
                },
            },
            { $unwind: "$user" },
            { $project: { _id: 0, username: "$user.username", wins: 1 } },
            { $sort: { wins: -1 } },
        ]),
        // Jukebox: total songs and average rating
        Jukebox.aggregate([
            { $match: { groupId: objectId } },
            { $unwind: "$songs" },
            { $unwind: { path: "$songs.ratings", preserveNullAndEmptyArrays: true } },
            {
                $group: {
                    _id: null,
                    songIds: { $addToSet: "$songs._id" },
                    avgRating: { $avg: "$songs.ratings.rating" },
                },
            },
            { $project: { _id: 0, songsCount: { $size: "$songIds" }, avgRating: 1 } },
        ]),
        Chat.aggregate([
            { $match: { group: objectId } },
            { $unwind: "$messages" },
            { $count: "messagesCount" },
        ]),
    ]);

    const packQuestionsUsedCount = packBreakdown.reduce((sum, p) => sum + (p.used as number), 0);
    const packQuestionsLeftCount = packBreakdown.reduce((sum, p) => sum + (p.left as number), 0);

    return {
        group: group.toObject(),
        questionsUsedCount,
        questionsLeftCount,
        questionsByType,
        questionsByUser,
        selfCreatedUsedCount,
        selfCreatedLeftCount,
        packQuestionsUsedCount,
        packQuestionsLeftCount,
        packs: packBreakdown as GroupStatsDTO["packs"],
        ralliesCompletedCount,
        ralliesCreatedCount,
        rallyWins,
        jukeboxSongsCount: jukeboxStats[0]?.songsCount || 0,
        jukeboxAvgRating: Math.round((jukeboxStats[0]?.avgRating || 0) * 10) / 10,
        messagesCount: messages[0]?.messagesCount || 0,
    };
}

// ─── History ─────────────────────────────────────────────────

export async function getGroupHistory(
    userId: string,
    groupId: string,
    limit: number,
    offset: number,
    search?: string,
    questionType?: QuestionType[],
    submittedBy?: string[]
) {
    await isUserInGroup(userId, groupId);

    const filter: Record<string, unknown> = {
        groupId,
        used: true,
        active: false,
    };

    if (search) {
        filter.question = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    }

    if (questionType?.length) {
        filter.questionType = { $in: questionType };
    }

    if (submittedBy?.length) {
        filter.submittedBy = { $in: submittedBy };
    }

    return Question.find(filter).skip(offset).limit(limit).sort({ usedAt: -1, createdAt: -1 });
}
