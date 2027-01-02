import Group from "@/db/models/Group";
import Question from "@/db/models/Question";
import User from "@/db/models/User";
import type { Types } from "mongoose";
import type { HydratedDocument } from "mongoose";
import type { GroupDocument, IGroup, IGroupMember } from "@/types/models/group";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/api/errorHandling";
import { deleteGroupContent } from "./content";
import { isUserInGroup } from "./group";

// ─── Members ─────────────────────────────────────────────────

export async function getGroupMembers(userId: string, groupId: string) {
    await isUserInGroup(userId, groupId);

    const group = await Group.findById(groupId).populate({ path: "members", model: User });
    if (!group) throw new NotFoundError("Group not found");
    return group.members;
}

/** Join a group. Adds user to Group.members and groupId to User.groups. */
export async function joinGroup(
    userId: string,
    groupId: string
): Promise<{ group: GroupDocument; username: string }> {
    const user = await User.findById(userId);
    if (!user) throw new NotFoundError("User not found");

    const group = await Group.findOneAndUpdate(
        { _id: groupId, "members.user": { $ne: user._id } },
        { $push: { members: { user: user._id, name: user.username } } },
        { returnDocument: "after" }
    );
    if (!group && !(await Group.exists({ _id: groupId }))) {
        throw new NotFoundError("Group not found");
    }

    // For members too: a join that broke off halfway left the group out of their list.
    await User.updateOne({ _id: user._id }, { $addToSet: { groups: groupId } });
    if (!group) throw new ConflictError("User is already a member of this group");

    return { group, username: user.username };
}

/**
 * Takes one member out and leaves the others' entries alone, so they keep the points
 * they get at the same moment. Without its admin, the group goes to who joined first.
 */
export async function takeOutMember(
    groupId: string | Types.ObjectId,
    userId: string | Types.ObjectId
): Promise<GroupDocument | null> {
    const group = await Group.findOneAndUpdate(
        { _id: groupId },
        { $pull: { members: { user: userId } } },
        { returnDocument: "after" }
    );
    if (!group || group.members.length === 0) return group;
    if (group.members.some((member) => group.admin.equals(member.user))) return group;

    const [first] = [...group.members].sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime());
    // Unless that one has left by now: then their own leaving finds the next admin.
    await Group.updateOne(
        { _id: groupId, admin: group.admin, "members.user": first.user },
        { admin: first.user }
    );
    return Group.findById(groupId);
}

/**
 * Remove a member from a group. Handles:
 * - Self-leave (any member)
 * - Admin kick (admin only)
 * - Admin transfer if admin leaves
 * - Group deletion if last member leaves
 */
export async function removeMember(
    userId: string,
    groupId: string,
    memberId: string
): Promise<{ deleted: boolean; group?: GroupDocument }> {
    const group = await Group.findById(groupId);
    if (!group) throw new NotFoundError("Group not found");

    await isUserInGroup(userId, groupId, group);

    const member = await User.findById(memberId);
    const user = await User.findById(userId);
    if (!member || !user) throw new NotFoundError("User or group not found");

    if (userId !== memberId && !group.admin.equals(user._id)) {
        throw new ForbiddenError("You are not the admin of this group");
    }

    const remaining = await takeOutMember(groupId, member._id);
    if (!remaining) throw new NotFoundError("Group not found");
    await User.updateOne({ _id: member._id }, { $pull: { groups: groupId } });

    if (remaining.members.length === 0) {
        await Group.findByIdAndDelete(groupId);
        await deleteGroupContent(groupId);
        return { deleted: true };
    }

    return { deleted: false, group: remaining };
}

// ─── Points ──────────────────────────────────────────────────

/**
 * Calculates and updates streak for a member based on their participation.
 * - Streak increments if points were given yesterday
 * - Streak stays same if points already given today
 * - Streak continues if no question came between the last points and today
 * - Streak resets to 1 otherwise
 */
function calculateStreak(
    member: IGroupMember,
    today: Date,
    yesterday: Date,
    lastQuestionBeforeToday: Date | undefined
): number {
    if (member.lastPointDate && member.lastPointDate.toDateString() === yesterday.toDateString()) {
        // Increment streak if last points were given yesterday
        return member.streak + 1;
    }

    if (member.lastPointDate && member.lastPointDate.toDateString() === today.toDateString()) {
        // If points were already added today, do nothing to the streak
        return member.streak;
    }

    if (
        !lastQuestionBeforeToday ||
        (member.lastPointDate &&
            member.lastPointDate >=
                new Date(new Date(lastQuestionBeforeToday).setHours(0, 0, 0, 0)))
    ) {
        // No questions available, continue the streak
        return member.streak + 1;
    }

    // Reset streak
    return 1;
}

/**
 * Adds points to a group member and updates their streak.
 * Writes only this member's entry, so several people can get points at the same moment.
 *
 * @param group - The group as it was read. It isn't changed, only the stored one is.
 * @param userId - The user ID to add points to
 * @param points - Number of points to add
 * @throws Error if member is not found in group
 */
export async function addPointsToMember(
    group: HydratedDocument<IGroup>,
    userId: string | Types.ObjectId,
    points: number
): Promise<void> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);

    const memberEntry = group.members.find(
        (member: IGroupMember) => member.user.toString() === userId.toString()
    );

    if (!memberEntry) {
        throw new Error("Member not found in group");
    }

    const lastQuestion = await Question.findOne({
        groupId: group._id,
        usedAt: { $lt: today },
    }).sort({ usedAt: -1 });

    await Group.updateOne(
        { _id: group._id, "members.user": memberEntry.user },
        {
            $inc: { "members.$.points": points },
            $set: {
                "members.$.streak": calculateStreak(
                    memberEntry,
                    today,
                    yesterday,
                    lastQuestion?.usedAt
                ),
                "members.$.lastPointDate": today,
            },
        }
    );
}
