import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { Types } from "mongoose";

vi.mock("@/lib/services/question", () => ({
    addTemplatePackToGroup: vi.fn().mockResolvedValue(undefined),
    getLatestPackId: vi.fn(async (packId: string) => packId.replace("-v3-", "-v4-")),
    activateSmartQuestions: vi.fn().mockResolvedValue([]),
}));
vi.mock("../jukebox", () => ({ createGroupJukebox: vi.fn().mockResolvedValue(true) }));
vi.mock("../rally", () => ({
    createRally: vi.fn().mockResolvedValue(undefined),
    startNextRally: vi.fn().mockResolvedValue(undefined),
    activateRallies: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/integrations/storage", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    generateSignedUrl: async (key: string) => ({ key, url: `https://signed.test/${key}` }),
}));

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import {
    makeUser,
    makeGroup,
    makeQuestion,
    makeRally,
    makeJukebox,
    makeChat,
    makeGroupContent,
    countGroupContent,
} from "@/test/factories";
import {
    isUserInGroup,
    isUserAdmin,
    createGroup,
    getUserGroups,
    getGroupWithAdminFlag,
    updateGroup,
    deleteGroup,
    getGroupStats,
    getGroupHistory,
} from "./group";
import german from "../../../../data/de/jukebox-mixtape.json";
import english from "../../../../data/en/jukebox-mixtape.json";
import Group from "@/db/models/Group";
import User from "@/db/models/User";
import Question from "@/db/models/Question";
import Rally from "@/db/models/Rally";
import Jukebox from "@/db/models/Jukebox";
import { createGroupJukebox } from "../jukebox";
import { addTemplatePackToGroup, activateSmartQuestions } from "@/lib/services/question";
import { ForbiddenError, NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import { RallyStatus } from "@/types/models/rally";
import { QuestionType } from "@/types/models/question";
import { UpdateGroupSchema } from "@/lib/validation/groups";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(async () => {
    await clearCollections();
    vi.clearAllMocks();
});

describe("isUserInGroup", () => {
    it("resolves when user is a member", async () => {
        const user = await makeUser();
        const group = await makeGroup({ members: [{ user: user._id, name: "u" }] });

        await expect(
            isUserInGroup(user._id.toString(), group._id.toString())
        ).resolves.toBeUndefined();
    });

    it("throws NotFoundError when group not found", async () => {
        const user = await makeUser();
        await expect(
            isUserInGroup(user._id.toString(), new Types.ObjectId().toString())
        ).rejects.toThrow(NotFoundError);
    });

    it("throws ForbiddenError when user is not a member", async () => {
        const member = await makeUser();
        const outsider = await makeUser();
        const group = await makeGroup({ members: [{ user: member._id, name: "m" }] });

        await expect(isUserInGroup(outsider._id.toString(), group._id.toString())).rejects.toThrow(
            ForbiddenError
        );
    });

    it("uses pre-loaded group when provided", async () => {
        const user = await makeUser();
        const group = await makeGroup({ members: [{ user: user._id, name: "u" }] });
        const findSpy = vi.spyOn(Group, "findById");

        await isUserInGroup(user._id.toString(), group._id.toString(), group);

        expect(findSpy).not.toHaveBeenCalled();
    });
});

describe("isUserAdmin", () => {
    it("resolves when user is admin", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });

        await expect(
            isUserAdmin(admin._id.toString(), group._id.toString())
        ).resolves.toBeUndefined();
    });

    it("throws NotFoundError when group not found", async () => {
        const user = await makeUser();
        await expect(
            isUserAdmin(user._id.toString(), new Types.ObjectId().toString())
        ).rejects.toThrow(NotFoundError);
    });

    it("throws ForbiddenError when user is not admin", async () => {
        const admin = await makeUser();
        const other = await makeUser();
        const group = await makeGroup({ admin: admin._id });

        await expect(isUserAdmin(other._id.toString(), group._id.toString())).rejects.toThrow(
            ForbiddenError
        );
    });
});

describe("createGroup", () => {
    it("creates group with admin as first member and updates user.groups", async () => {
        const user = await makeUser();

        const result = await createGroup(user._id.toString(), "Test Group");

        expect(result.name).toBe("Test Group");
        expect(result.admin.toString()).toBe(user._id.toString());
        expect(result.members[0].user.toString()).toBe(user._id.toString());

        const reloadedUser = await User.findById(user._id);
        expect(reloadedUser?.groups.map((g) => g.toString())).toContain(result._id.toString());
    });

    it("invokes addTemplatePackToGroup and activateSmartQuestions", async () => {
        const user = await makeUser();

        await createGroup(user._id.toString(), "Test Group");

        expect(addTemplatePackToGroup).toHaveBeenCalled();
        expect(activateSmartQuestions).toHaveBeenCalled();
    });

    it("defaults language to 'de' and uses the latest German starter pack", async () => {
        const user = await makeUser();

        const result = await createGroup(user._id.toString(), "Test Group");

        expect(result.language).toBe("de");
        expect(addTemplatePackToGroup).toHaveBeenCalledWith(
            expect.anything(),
            expect.stringMatching(/^starterpack-v4-de$/)
        );
    });

    it("persists language and picks the English starter pack when language='en'", async () => {
        const user = await makeUser();

        const result = await createGroup(user._id.toString(), "Test Group", "en");

        expect(result.language).toBe("en");
        expect(addTemplatePackToGroup).toHaveBeenCalledWith(
            expect.anything(),
            expect.stringMatching(/-en$/)
        );
    });

    it.each([
        ["de", german],
        ["en", english],
    ] as const)("starts a group in %s with a theme that the pack also has", async (lang, pack) => {
        const user = await makeUser();

        const { _id } = await createGroup(user._id.toString(), "Test Group", lang);

        const [groupId, { title }] = vi.mocked(createGroupJukebox).mock.calls[0];
        expect(groupId).toEqual(_id);
        // The pack leaves out what a group had by its name, so it has to be the same.
        expect(pack.map(({ theme }) => theme)).toContain(title);
    });

    it("throws ValidationError when name is missing", async () => {
        const user = await makeUser();
        await expect(createGroup(user._id.toString(), "")).rejects.toThrow(ValidationError);
    });

    it("throws NotFoundError when user not found", async () => {
        await expect(createGroup(new Types.ObjectId().toString(), "Test Group")).rejects.toThrow(
            NotFoundError
        );
    });
});

describe("getUserGroups", () => {
    it("returns populated groups", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u" }],
        });
        await User.findByIdAndUpdate(user._id, { $push: { groups: group._id } });

        const result = await getUserGroups(user._id.toString());

        expect(result).toHaveLength(1);
        expect((result[0] as { _id: Types.ObjectId })._id.toString()).toBe(group._id.toString());
    });

    it("adds each member's profile picture", async () => {
        const user = await makeUser({ avatar: "avatars/a.jpg" });
        const friend = await makeUser();
        const members = [
            { user: user._id, name: "u" },
            { user: friend._id, name: "f" },
        ];
        const first = await makeGroup({ admin: user._id, members });
        const second = await makeGroup({ admin: friend._id, members: [...members].reverse() });
        await User.findByIdAndUpdate(user._id, { groups: [first._id, second._id] });

        const result = await getUserGroups(user._id.toString());

        const pictures = result.map((g) => g.members.map((m) => [m.name, !!m.avatarUrl]));
        expect(pictures).toEqual([
            [
                ["u", true],
                ["f", false],
            ],
            [
                ["f", false],
                ["u", true],
            ],
        ]);
    });

    it("throws NotFoundError when user not found", async () => {
        await expect(getUserGroups(new Types.ObjectId().toString())).rejects.toThrow(NotFoundError);
    });
});

describe("getGroupWithAdminFlag", () => {
    it("returns userIsAdmin=true for admin", async () => {
        const admin = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [{ user: admin._id, name: "a" }],
        });

        const result = await getGroupWithAdminFlag(admin._id.toString(), group._id.toString());

        expect(result.userIsAdmin).toBe(true);
    });

    it("returns userIsAdmin=false for regular member", async () => {
        const admin = await makeUser();
        const member = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [
                { user: admin._id, name: "a" },
                { user: member._id, name: "m" },
            ],
        });

        const result = await getGroupWithAdminFlag(member._id.toString(), group._id.toString());

        expect(result.userIsAdmin).toBe(false);
    });

    it("throws NotFoundError when group not found", async () => {
        const user = await makeUser();
        await expect(
            getGroupWithAdminFlag(user._id.toString(), new Types.ObjectId().toString())
        ).rejects.toThrow(NotFoundError);
    });
});

describe("updateGroup", () => {
    it("updates group when user is admin", async () => {
        const admin = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [{ user: admin._id, name: "a" }],
        });

        const result = await updateGroup(admin._id.toString(), group._id.toString(), {
            name: "New Name",
        });

        expect(result.name).toBe("New Name");

        const reloaded = await Group.findById(group._id);
        expect(reloaded?.name).toBe("New Name");
    });

    it("updates question settings without replacing sibling feature branches", async () => {
        const admin = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [{ user: admin._id, name: "a" }],
        });

        const result = await updateGroup(admin._id.toString(), group._id.toString(), {
            features: {
                questions: {
                    settings: { questionCount: 2 },
                },
            },
        });

        expect(result.features.questions.settings.questionCount).toBe(2);
        expect(result.features.questions.settings.lastQuestionDate).toEqual(
            group.features.questions.settings.lastQuestionDate
        );
        expect(result.features.rallies.settings.rallyCount).toBe(
            group.features.rallies.settings.rallyCount
        );
        expect(result.features.jukebox.settings.concurrent).toEqual(
            group.features.jukebox.settings.concurrent
        );
    });

    it("keeps the Jukebox's rhythm and theme when an old app saves names and days", async () => {
        const admin = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            features: { jukebox: { settings: { everyDays: null, theme: "Throwback" } } },
        });
        const { features } = UpdateGroupSchema.parse({
            features: {
                jukebox: { settings: { concurrent: ["A", "B"], activationDays: [1, 15] } },
            },
        });

        const { features: saved } = await updateGroup(admin._id.toString(), group._id.toString(), {
            features,
        });

        expect(saved.jukebox.settings).toMatchObject({
            everyDays: null,
            theme: "Throwback",
            concurrent: ["A", "B"],
            activationDays: [1, 15],
        });
    });

    it("throws ForbiddenError when user is not admin", async () => {
        const admin = await makeUser();
        const other = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [
                { user: admin._id, name: "a" },
                { user: other._id, name: "o" },
            ],
        });

        await expect(
            updateGroup(other._id.toString(), group._id.toString(), { name: "New" })
        ).rejects.toThrow(ForbiddenError);
    });
});

describe("deleteGroup", () => {
    it("deletes group and pulls groupId from member user.groups", async () => {
        const admin = await makeUser();
        const member = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [
                { user: admin._id, name: "a" },
                { user: member._id, name: "m" },
            ],
        });
        await User.updateMany(
            { _id: { $in: [admin._id, member._id] } },
            { $push: { groups: group._id } }
        );

        await deleteGroup(admin._id.toString(), group._id.toString());

        expect(await Group.findById(group._id)).toBeNull();

        const adminAfter = await User.findById(admin._id);
        const memberAfter = await User.findById(member._id);
        expect(adminAfter?.groups.map((g) => g.toString()).includes(group._id.toString())).toBe(
            false
        );
        expect(memberAfter?.groups.map((g) => g.toString()).includes(group._id.toString())).toBe(
            false
        );
    });

    it("deletes the group's content and leaves other groups alone", async () => {
        const user = await makeUser();
        const members = [{ user: user._id, name: "u" }];
        const group = await makeGroup({ admin: user._id, members });
        const otherGroup = await makeGroup();
        await makeGroupContent(group._id);
        await makeGroupContent(otherGroup._id);

        await deleteGroup(user._id.toString(), group._id.toString());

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

    it("throws ForbiddenError when user is not admin", async () => {
        const admin = await makeUser();
        const other = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [
                { user: admin._id, name: "a" },
                { user: other._id, name: "o" },
            ],
        });

        await expect(deleteGroup(other._id.toString(), group._id.toString())).rejects.toThrow(
            ForbiddenError
        );
    });
});

describe("getGroupStats", () => {
    it("returns all stat counts from real data", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u" }],
        });

        await makeQuestion({ groupId: group._id, used: true });
        await makeQuestion({ groupId: group._id, used: true });
        await makeQuestion({ groupId: group._id, used: false });

        await makeRally({ groupId: group._id, status: RallyStatus.Completed });
        await makeRally({ groupId: group._id, status: RallyStatus.Created });
        await makeRally({
            groupId: group._id,
            status: RallyStatus.Created,
            templateId: new Types.ObjectId(),
        });

        await makeJukebox({ groupId: group._id });

        await makeChat({ group: group._id, entityModel: "Question" });

        const result = await getGroupStats(user._id.toString(), group._id.toString());

        expect(result.questionsUsedCount).toBe(2);
        expect(result.questionsLeftCount).toBe(1);
        expect(result.ralliesCompletedCount).toBe(1);
        expect(result.ralliesCreatedCount).toBe(1);
    });

    it("counts a rally win only when one photo has clearly the most votes", async () => {
        const a = await makeUser({ username: "anna" });
        const b = await makeUser({ username: "bo" });
        const group = await makeGroup({
            admin: a._id,
            members: [
                { user: a._id, name: "anna" },
                { user: b._id, name: "bo" },
            ],
        });
        const photo = (user: typeof a, votes: number) => ({
            userId: user._id,
            username: user.username,
            imageKey: "rally/x.jpg",
            time: new Date(),
            votes: Array.from({ length: votes }, () => ({
                user: new Types.ObjectId(),
                time: new Date(),
            })),
        });
        const completed = { groupId: group._id, status: RallyStatus.Completed };
        await makeRally({ ...completed, submissions: [photo(a, 1), photo(b, 3)] });
        await makeRally({ ...completed, submissions: [photo(a, 2), photo(b, 2)] });
        await makeRally({ ...completed, submissions: [photo(a, 0), photo(b, 0)] });
        await makeRally({ ...completed, submissions: [photo(a, 0)] });

        const result = await getGroupStats(a._id.toString(), group._id.toString());

        expect(result.rallyWins).toEqual([{ username: "bo", wins: 1 }]);
    });
});

describe("getGroupHistory", () => {
    it("returns used questions for the group", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "u" }],
        });

        await makeQuestion({
            groupId: group._id,
            used: true,
            active: false,
            question: "Used?",
            questionType: QuestionType.Custom,
        });
        await makeQuestion({
            groupId: group._id,
            used: false,
            question: "Unused",
        });

        const result = await getGroupHistory(user._id.toString(), group._id.toString(), 10, 0);

        expect(result).toHaveLength(1);
        expect(result[0].question).toBe("Used?");
    });

    it("filters by questionType and submittedBy", async () => {
        const userA = await makeUser();
        const userB = await makeUser();
        const group = await makeGroup({
            admin: userA._id,
            members: [
                { user: userA._id, name: "a" },
                { user: userB._id, name: "b" },
            ],
        });

        const base = { groupId: group._id, used: true, active: false };
        await makeQuestion({
            ...base,
            question: "Custom by A",
            questionType: QuestionType.Custom,
            submittedBy: userA._id,
        });
        await makeQuestion({
            ...base,
            question: "Text by B",
            questionType: QuestionType.Text,
            submittedBy: userB._id,
        });
        await makeQuestion({
            ...base,
            question: "Rating by A",
            questionType: QuestionType.Rating,
            submittedBy: userA._id,
        });

        const gid = group._id.toString();
        const uidA = userA._id.toString();

        const byType = await getGroupHistory(uidA, gid, 10, 0, undefined, [QuestionType.Text]);
        expect(byType.map((q) => q.question)).toEqual(["Text by B"]);

        const bySubmitter = await getGroupHistory(uidA, gid, 10, 0, undefined, undefined, [uidA]);
        expect(bySubmitter.map((q) => q.question).sort()).toEqual(["Custom by A", "Rating by A"]);

        const combined = await getGroupHistory(
            uidA,
            gid,
            10,
            0,
            undefined,
            [QuestionType.Rating],
            [uidA]
        );
        expect(combined.map((q) => q.question)).toEqual(["Rating by A"]);
    });
});
