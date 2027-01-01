import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { Types } from "mongoose";

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import {
    makeUser,
    makeGroup,
    makeGroupContent,
    makeQuestion,
    countGroupContent,
} from "@/test/factories";
import { getGroupMembers, joinGroup, removeMember, addPointsToMember } from "./member";
import Group from "@/db/models/Group";
import User from "@/db/models/User";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/api/errorHandling";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(clearCollections);

describe("getGroupMembers", () => {
    it("returns group members", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u" }],
        });

        const result = await getGroupMembers(user._id.toString(), group._id.toString());

        expect(result).toHaveLength(1);
        expect(result[0].user.toString()).toBe(user._id.toString());
    });

    it("throws ForbiddenError when user is not a member", async () => {
        const member = await makeUser();
        const outsider = await makeUser();
        const group = await makeGroup({
            admin: member._id,
            members: [{ user: member._id, name: "m" }],
        });

        await expect(
            getGroupMembers(outsider._id.toString(), group._id.toString())
        ).rejects.toThrow(ForbiddenError);
    });
});

describe("joinGroup", () => {
    it("adds user to group and group to user", async () => {
        const admin = await makeUser();
        const newbie = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [{ user: admin._id, name: "a" }],
        });

        const result = await joinGroup(newbie._id.toString(), group._id.toString());

        const reloaded = await Group.findById(group._id);
        expect(reloaded?.members).toHaveLength(2);
        expect(reloaded?.members.some((m) => m.user.toString() === newbie._id.toString())).toBe(
            true
        );

        const reloadedUser = await User.findById(newbie._id);
        expect(reloadedUser?.groups.map((g) => g.toString()).includes(group._id.toString())).toBe(
            true
        );

        expect(result.username).toBe(newbie.username);
    });

    it("adds a person once when they join several times at the same moment", async () => {
        const newbie = await makeUser();
        const group = await makeGroup();
        const join = () => joinGroup(newbie._id.toString(), group._id.toString());

        const results = await Promise.allSettled([join(), join(), join()]);

        expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
        const { members } = await Group.findById(group._id).orFail();
        expect(members.filter(({ user }) => user.equals(newbie._id))).toHaveLength(1);
        expect((await User.findById(newbie._id).orFail()).groups).toHaveLength(1);
    });

    it("throws ConflictError when user is already a member", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u" }],
        });

        await expect(joinGroup(user._id.toString(), group._id.toString())).rejects.toThrow(
            ConflictError
        );
    });

    it("throws NotFoundError when user not found", async () => {
        const group = await makeGroup();

        await expect(
            joinGroup(new Types.ObjectId().toString(), group._id.toString())
        ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when group not found", async () => {
        const user = await makeUser();

        await expect(
            joinGroup(user._id.toString(), new Types.ObjectId().toString())
        ).rejects.toThrow(NotFoundError);
    });
});

describe("removeMember", () => {
    it("removes member from group", async () => {
        const admin = await makeUser();
        const member = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [
                { user: admin._id, name: "admin" },
                { user: member._id, name: "member" },
            ],
        });
        await User.findByIdAndUpdate(member._id, { $push: { groups: group._id } });

        const result = await removeMember(
            admin._id.toString(),
            group._id.toString(),
            member._id.toString()
        );

        expect(result.deleted).toBe(false);

        const reloaded = await Group.findById(group._id);
        expect(reloaded?.members).toHaveLength(1);
        expect(reloaded?.members.some((m) => m.user.toString() === member._id.toString())).toBe(
            false
        );

        const reloadedMember = await User.findById(member._id);
        expect(reloadedMember?.groups.map((g) => g.toString()).includes(group._id.toString())).toBe(
            false
        );
    });

    it("keeps the points others get at the same moment", async () => {
        const [admin, leaving, other] = [await makeUser(), await makeUser(), await makeUser()];
        const group = await makeGroup({
            admin: admin._id,
            members: [admin, leaving, other].map(({ _id }) => ({ user: _id, name: "u" })),
        });

        await Promise.all([
            removeMember(leaving._id.toString(), group._id.toString(), leaving._id.toString()),
            ...Array.from({ length: 10 }, () => addPointsToMember(group, other._id, 1)),
        ]);

        const { members } = await Group.findById(group._id).orFail();
        expect(members.map(({ user, points }) => [user.toString(), points])).toEqual([
            [admin._id.toString(), 0],
            [other._id.toString(), 10],
        ]);
    });

    it("takes both groups off the list of someone who leaves two at the same moment", async () => {
        const [admin, leaving] = [await makeUser(), await makeUser()];
        const members = [admin, leaving].map(({ _id }) => ({ user: _id, name: "u" }));
        const groups = [
            await makeGroup({ admin: admin._id, members }),
            await makeGroup({ admin: admin._id, members }),
        ];
        await User.updateOne({ _id: leaving._id }, { groups: groups.map(({ _id }) => _id) });

        const id = leaving._id.toString();
        await Promise.all(groups.map(({ _id }) => removeMember(id, _id.toString(), id)));

        expect((await User.findById(id).orFail()).groups).toHaveLength(0);
    });

    describe("admin role", () => {
        const JANUARY = new Date("2024-01-01T00:00:00.000Z");
        const FEBRUARY = new Date("2024-02-01T00:00:00.000Z");
        const MARCH = new Date("2024-03-01T00:00:00.000Z");

        async function setupGroup(joined: { admin: Date; member: Date; other: Date }) {
            const [admin, member, other] = [await makeUser(), await makeUser(), await makeUser()];
            const group = await makeGroup({
                admin: admin._id,
                members: [
                    { user: admin._id, name: "admin", joinedAt: joined.admin },
                    { user: member._id, name: "member", joinedAt: joined.member },
                    { user: other._id, name: "other", joinedAt: joined.other },
                ],
            });
            return {
                groupId: group._id.toString(),
                adminId: admin._id.toString(),
                memberId: member._id.toString(),
                otherId: other._id.toString(),
            };
        }

        const currentAdmin = async (groupId: string) =>
            (await Group.findById(groupId))?.admin.toString();

        it("stays with an admin who joined first and removes someone", async () => {
            const { groupId, adminId, memberId } = await setupGroup({
                admin: JANUARY,
                member: FEBRUARY,
                other: MARCH,
            });

            await removeMember(adminId, groupId, memberId);

            expect(await currentAdmin(groupId)).toBe(adminId);
        });

        it("stays with an admin who removes someone although another member joined earlier", async () => {
            const { groupId, adminId, memberId } = await setupGroup({
                admin: MARCH,
                member: FEBRUARY,
                other: JANUARY,
            });

            await removeMember(adminId, groupId, memberId);

            expect(await currentAdmin(groupId)).toBe(adminId);
        });

        it("goes to the earliest member when the admin leaves", async () => {
            const { groupId, adminId, otherId } = await setupGroup({
                admin: FEBRUARY,
                member: MARCH,
                other: JANUARY,
            });

            await removeMember(adminId, groupId, adminId);

            expect(await currentAdmin(groupId)).toBe(otherId);
        });

        it("goes to who is left when the admin and the next in line leave at the same moment", async () => {
            const { groupId, adminId, memberId, otherId } = await setupGroup({
                admin: JANUARY,
                member: FEBRUARY,
                other: MARCH,
            });

            await Promise.all([
                removeMember(adminId, groupId, adminId),
                removeMember(memberId, groupId, memberId),
            ]);

            const group = await Group.findById(groupId).orFail();
            expect(group.members.map(({ user }) => user.toString())).toEqual([otherId]);
            expect(group.admin.toString()).toBe(otherId);
        });

        it("stays with the admin when a member leaves", async () => {
            const { groupId, adminId, memberId } = await setupGroup({
                admin: MARCH,
                member: FEBRUARY,
                other: JANUARY,
            });

            await removeMember(memberId, groupId, memberId);

            expect(await currentAdmin(groupId)).toBe(adminId);
        });
    });

    it("deletes group when last member leaves", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u" }],
        });

        const result = await removeMember(
            user._id.toString(),
            group._id.toString(),
            user._id.toString()
        );

        expect(result.deleted).toBe(true);
        expect(await Group.findById(group._id)).toBeNull();
    });

    it("deletes the group's content, and only that, when the last member leaves", async () => {
        const user = await makeUser();
        const members = [{ user: user._id, name: "u" }];
        const group = await makeGroup({ admin: user._id, members });
        const otherGroup = await makeGroup();
        await makeGroupContent(group._id);
        await makeGroupContent(otherGroup._id);

        await removeMember(user._id.toString(), group._id.toString(), user._id.toString());

        expect(await countGroupContent(group._id)).toEqual({
            questions: 0,
            rallies: 0,
            jukeboxes: 0,
            chats: 0,
        });
        expect(await countGroupContent(otherGroup._id)).toEqual({
            questions: 1,
            rallies: 1,
            jukeboxes: 1,
            chats: 1,
        });
    });

    it("throws ForbiddenError when non-admin removes another member", async () => {
        const admin = await makeUser();
        const requester = await makeUser();
        const target = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [
                { user: admin._id, name: "admin" },
                { user: requester._id, name: "req" },
                { user: target._id, name: "tgt" },
            ],
        });

        await expect(
            removeMember(requester._id.toString(), group._id.toString(), target._id.toString())
        ).rejects.toThrow(ForbiddenError);
    });

    it("throws NotFoundError when group not found", async () => {
        const user = await makeUser();

        await expect(
            removeMember(user._id.toString(), new Types.ObjectId().toString(), user._id.toString())
        ).rejects.toThrow(NotFoundError);
    });
});

describe("addPointsToMember", () => {
    const saved = async (group: { _id: Types.ObjectId }) =>
        (await Group.findById(group._id).orFail()).members[0];

    it("adds points to member", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u", points: 10 }],
        });

        await addPointsToMember(group, user._id.toString(), 5);

        expect((await saved(group)).points).toBe(15);
    });

    it("gives everyone their points when several get some at the same moment", async () => {
        const users = await Promise.all(Array.from({ length: 5 }, () => makeUser()));
        const { _id } = await makeGroup({
            admin: users[0]._id,
            members: users.map((user) => ({ user: user._id, name: "u" })),
        });
        // Like groups from before Rally packs: Mongoose fills the list in, and saving the
        // whole group then only works for the first one.
        await Group.collection.updateOne(
            { _id },
            { $unset: { "features.rallies.settings.packs": 1 } }
        );
        const loaded = await Promise.all(users.map(() => Group.findById(_id).orFail()));

        await Promise.all(users.map((user, i) => addPointsToMember(loaded[i], user._id, 1)));

        const { members } = await Group.findById(_id).orFail();
        expect(members.map(({ points, streak }) => [points, streak])).toEqual(
            users.map(() => [1, 1])
        );
    });

    it("counts both when one person gets points twice at the same moment", async () => {
        const user = await makeUser();
        const { _id } = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u" }],
        });
        const loaded = [await Group.findById(_id).orFail(), await Group.findById(_id).orFail()];

        await Promise.all(loaded.map((group) => addPointsToMember(group, user._id, 1)));

        expect(await saved({ _id })).toMatchObject({ points: 2, streak: 1 });
    });

    it("throws when member is not found in group", async () => {
        const other = await makeUser();
        const group = await makeGroup({
            admin: other._id,
            members: [{ user: other._id, name: "o" }],
        });

        await expect(addPointsToMember(group, new Types.ObjectId().toString(), 5)).rejects.toThrow(
            "Member not found in group"
        );
    });

    it("increments streak if last points were given yesterday", async () => {
        const user = await makeUser();
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        yesterday.setHours(0, 0, 0, 0);

        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u", streak: 5, lastPointDate: yesterday }],
        });

        await addPointsToMember(group, user._id.toString(), 1);

        expect((await saved(group)).streak).toBe(6);
    });

    it("keeps streak if points already given today", async () => {
        const user = await makeUser();
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u", streak: 5, lastPointDate: today }],
        });

        await addPointsToMember(group, user._id.toString(), 1);

        expect((await saved(group)).streak).toBe(5);
    });

    it("resets streak to 1 if a day was missed", async () => {
        const user = await makeUser();
        const twoDaysAgo = new Date();
        twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);
        twoDaysAgo.setHours(0, 0, 0, 0);

        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        yesterday.setHours(0, 0, 0, 0);

        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u", streak: 5, lastPointDate: twoDaysAgo }],
        });
        await makeQuestion({ groupId: group._id, used: true, usedAt: yesterday });

        await addPointsToMember(group, user._id.toString(), 1);

        expect((await saved(group)).streak).toBe(1);
    });

    it("continues streak if no questions were available", async () => {
        const user = await makeUser();
        const threeDaysAgo = new Date();
        threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
        threeDaysAgo.setHours(0, 0, 0, 0);

        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u", streak: 5, lastPointDate: threeDaysAgo }],
        });
        await makeQuestion({ groupId: group._id, used: true, usedAt: threeDaysAgo });
        // Today's question, as the daily job leaves it.
        await makeQuestion({ groupId: group._id, used: true, active: true, usedAt: new Date() });
        group.features.questions.settings.lastQuestionDate = new Date();

        await addPointsToMember(group, user._id.toString(), 1);

        expect((await saved(group)).streak).toBe(6);
    });
});
