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

/**
 * Join a group. Adds user to Group.members and groupId to User.groups.
 * TODO: Add transaction when replica set is available.
 */
export async function joinGroup(
    userId: string,
    groupId: string
): Promise<{ group: GroupDocument; username: string }> {
    const user = await User.findById(userId);
    if (!user) throw new NotFoundError("User not found");

    const group = await Group.findById(groupId);
    if (!group) throw new NotFoundError("Group not found");

    const isMember = group.members.some(
        (member: IGroupMember) => member.user.toString() === userId
    );
    if (isMember) {
        throw new ConflictError("User is already a member of this group");
    }

    group.members.push({ user: user._id, name: user.username } as IGroupMember);
    await group.save();

    if (!user.groups.includes(groupId)) {
        user.groups.push(groupId);
        await user.save();
    }

    return { group, username: user.username };
}

/**
 * Remove a member from a group. Handles:
 * - Self-leave (any member)
 * - Admin kick (admin only)
 * - Admin transfer if admin leaves
 * - Group deletion if last member leaves
 * TODO: Add transaction when replica set is available.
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

    group.members = group.members.filter(
        (m: IGroup["members"][number]) => m.user.toString() !== memberId
    );

    // Admin transfer if the person being removed is the admin
    if (group.admin.equals(member._id) && group.members.length > 0) {
        const newAdmin = group.members.sort(
            (a, b) => a?.joinedAt?.getTime() - b?.joinedAt?.getTime()
        )[0];
        group.admin = newAdmin.user;
    }
    await group.save();

    member.groups = member.groups.filter((g) => g.toString() !== groupId);
    await member.save();

    if (group.members.length === 0) {
        await Group.findByIdAndDelete(groupId);
        await deleteGroupContent(groupId);
        return { deleted: true };
    }

    return { deleted: false, group };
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
