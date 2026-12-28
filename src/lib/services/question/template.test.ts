import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { Types } from "mongoose";

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeUser, makeGroup } from "@/test/factories";
import {
    createRallyPack,
    createTemplatesFromArray,
    addTemplatePackToGroup,
    getAvailablePacks,
    getAllPacks,
    getGroupPacks,
    getLatestPackId,
    updatePackStatus,
    deletePack,
} from "./template";
import QuestionTemplate from "@/db/models/QuestionTemplate";
import QuestionPack from "@/db/models/QuestionPack";
import Question from "@/db/models/Question";
import Rally from "@/db/models/Rally";
import RallyTemplate from "@/db/models/RallyTemplate";
import Group from "@/db/models/Group";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import { QuestionType } from "@/types/models/question";
import { PackType, QuestionPackStatus } from "@/types/models/questionPack";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(clearCollections);

describe("createTemplatesFromArray", () => {
    it("creates valid templates and returns loaded count", async () => {
        const result = await createTemplatesFromArray("test-pack", [
            {
                category: "fun",
                questionType: QuestionType.Custom,
                question: "What is fun?",
                options: ["A", "B"],
            },
            {
                category: "serious",
                questionType: QuestionType.Text,
                question: "Describe yourself",
            },
        ]);

        expect(result.loaded).toBe(2);
        expect(result.errors).toHaveLength(0);

        const stored = await QuestionTemplate.find({ packId: "test-pack" });
        expect(stored).toHaveLength(2);
    });

    it("upserts QuestionPack with metadata and defaults status to active", async () => {
        await createTemplatesFromArray(
            "my-pack",
            [
                {
                    category: "fun",
                    questionType: QuestionType.Text,
                    question: "Q1?",
                },
                {
                    category: "fun",
                    questionType: QuestionType.Text,
                    question: "Q2?",
                },
                {
                    category: "fun",
                    questionType: QuestionType.Text,
                    question: "Q3?",
                },
            ],
            { name: "My Pack", description: "A fun pack", category: "fun" }
        );

        const pack = await QuestionPack.findOne({ packId: "my-pack" });
        expect(pack?.name).toBe("My Pack");
        expect(pack?.description).toBe("A fun pack");
        expect(pack?.category).toBe("fun");
        expect(pack?.questionCount).toBe(3);
        expect(pack?.status).toBe(QuestionPackStatus.Active);
    });

    it("preserves existing pack status on re-upload", async () => {
        await QuestionPack.create({
            packId: "existing-pack",
            name: "Existing",
            status: QuestionPackStatus.Deprecated,
        });

        await createTemplatesFromArray("existing-pack", [
            {
                category: "fun",
                questionType: QuestionType.Text,
                question: "Q1?",
            },
        ]);

        const pack = await QuestionPack.findOne({ packId: "existing-pack" });
        expect(pack?.status).toBe(QuestionPackStatus.Deprecated);
    });

    it("throws ValidationError for empty packId", async () => {
        await expect(createTemplatesFromArray("", [])).rejects.toThrow(ValidationError);
        await expect(createTemplatesFromArray("  ", [])).rejects.toThrow(ValidationError);
    });

    it("returns validation errors without inserting anything", async () => {
        const result = await createTemplatesFromArray("test-pack", [
            {
                category: "",
                questionType: "invalid-type",
                question: "",
            },
        ]);

        expect(result.loaded).toBe(0);
        expect(result.errors.length).toBeGreaterThan(0);

        const stored = await QuestionTemplate.find({ packId: "test-pack" });
        expect(stored).toHaveLength(0);
    });
});

describe("addTemplatePackToGroup", () => {
    it("throws NotFoundError when pack not found", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });

        await expect(addTemplatePackToGroup(group._id, "nonexistent-pack")).rejects.toThrow(
            NotFoundError
        );
    });

    it("throws ValidationError when pack is deprecated", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });
        await QuestionPack.create({
            packId: "old-pack",
            name: "Old Pack",
            status: QuestionPackStatus.Deprecated,
        });
        await QuestionTemplate.create({
            packId: "old-pack",
            category: "fun",
            questionType: QuestionType.Text,
            question: "Q?",
        });

        await expect(addTemplatePackToGroup(group._id, "old-pack")).rejects.toThrow(
            ValidationError
        );
    });

    it("throws ValidationError when pack is archived", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });
        await QuestionPack.create({
            packId: "dead-pack",
            name: "Dead Pack",
            status: QuestionPackStatus.Archived,
        });

        await expect(addTemplatePackToGroup(group._id, "dead-pack")).rejects.toThrow(
            ValidationError
        );
    });

    it("throws NotFoundError when group not found", async () => {
        await QuestionPack.create({
            packId: "pack-x",
            name: "Pack X",
            status: QuestionPackStatus.Active,
        });

        await expect(addTemplatePackToGroup(new Types.ObjectId(), "pack-x")).rejects.toThrow(
            NotFoundError
        );
    });

    it("throws ConflictError when pack already added", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });
        group.features.questions.settings.packs = ["starter-pack"];
        await group.save();

        await QuestionPack.create({
            packId: "starter-pack",
            name: "Starter",
            status: QuestionPackStatus.Active,
        });

        await expect(addTemplatePackToGroup(group._id, "starter-pack")).rejects.toThrow(
            ConflictError
        );
    });

    it("throws NotFoundError when no templates found for pack", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });

        await QuestionPack.create({
            packId: "empty-pack",
            name: "Empty",
            status: QuestionPackStatus.Active,
        });

        await expect(addTemplatePackToGroup(group._id, "empty-pack")).rejects.toThrow(
            NotFoundError
        );
    });

    it("creates questions and tracks pack on group", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });

        await QuestionPack.create({
            packId: "test-pack",
            name: "Test",
            status: QuestionPackStatus.Active,
        });
        await QuestionTemplate.create([
            {
                packId: "test-pack",
                category: "fun",
                questionType: QuestionType.Custom,
                question: "Q1?",
                multiSelect: false,
                options: ["A", "B"],
            },
            {
                packId: "test-pack",
                category: "fun",
                questionType: QuestionType.Text,
                question: "Q2?",
            },
        ]);

        await addTemplatePackToGroup(group._id, "test-pack");

        const questions = await Question.find({ groupId: group._id });
        expect(questions).toHaveLength(2);
        expect(questions[0].submittedBy).toBeNull();

        const reloaded = await Group.findById(group._id);
        expect(reloaded?.features.questions.settings.packs).toContain("test-pack");
    });
});

describe("getAvailablePacks", () => {
    it("returns only active packs sorted by name", async () => {
        await QuestionPack.create([
            { packId: "b-pack", name: "B Pack", status: QuestionPackStatus.Active },
            { packId: "a-pack", name: "A Pack", status: QuestionPackStatus.Active },
            { packId: "d-pack", name: "D Pack", status: QuestionPackStatus.Deprecated },
            { packId: "z-pack", name: "Z Pack", status: QuestionPackStatus.Archived },
        ]);

        const result = await getAvailablePacks();

        expect(result).toHaveLength(2);
        expect(result[0].name).toBe("A Pack");
        expect(result[1].name).toBe("B Pack");
    });
});

describe("getAllPacks", () => {
    it("returns packs of every status sorted by name", async () => {
        await QuestionPack.create([
            { packId: "b-pack", name: "B Pack", status: QuestionPackStatus.Active },
            { packId: "d-pack", name: "D Pack", status: QuestionPackStatus.Deprecated },
            { packId: "z-pack", name: "Z Pack", status: QuestionPackStatus.Archived },
        ]);

        const result = await getAllPacks();

        expect(result).toHaveLength(3);
    });
});

describe("getGroupPacks", () => {
    it("throws NotFoundError when group not found", async () => {
        await expect(getGroupPacks(new Types.ObjectId().toString())).rejects.toThrow(NotFoundError);
    });

    it("filters out active packs tagged with a different language but keeps cross-language added packs", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id, language: "en" });
        group.features.questions.settings.packs = ["de-added"];
        await group.save();

        await QuestionPack.create([
            {
                packId: "en-pack",
                name: "English Pack",
                status: QuestionPackStatus.Active,
                tags: ["en"],
            },
            {
                packId: "de-pack",
                name: "German Pack",
                status: QuestionPackStatus.Active,
                tags: ["de"],
            },
            {
                packId: "untagged-pack",
                name: "Untagged Pack",
                status: QuestionPackStatus.Active,
                tags: [],
            },
            {
                packId: "de-added",
                name: "Added German",
                status: QuestionPackStatus.Active,
                tags: ["de"],
            },
        ]);

        const result = await getGroupPacks(group._id.toString());

        const ids = result.map((p) => p.packId).sort();
        expect(ids).toEqual(["de-added", "en-pack", "untagged-pack"]);
        expect(result.find((p) => p.packId === "de-added")?.added).toBe(true);
    });

    it("returns active packs plus any added packs (even deprecated/archived)", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });
        group.features.questions.settings.packs = ["starter-pack", "legacy-pack"];
        await group.save();

        await QuestionPack.create([
            { packId: "starter-pack", name: "Starter", status: QuestionPackStatus.Active },
            { packId: "deep-pack", name: "Deep", status: QuestionPackStatus.Active },
            { packId: "legacy-pack", name: "Legacy", status: QuestionPackStatus.Deprecated },
            { packId: "hidden-pack", name: "Hidden", status: QuestionPackStatus.Archived },
        ]);

        const result = await getGroupPacks(group._id.toString());

        const ids = result.map((p) => p.packId).sort();
        expect(ids).toEqual(["deep-pack", "legacy-pack", "starter-pack"]);

        const starter = result.find((p) => p.packId === "starter-pack");
        const deep = result.find((p) => p.packId === "deep-pack");
        const legacy = result.find((p) => p.packId === "legacy-pack");
        expect(starter?.added).toBe(true);
        expect(deep?.added).toBe(false);
        expect(legacy?.added).toBe(true);
    });
});

describe("pack versions", () => {
    const makePack = async (packId: string, status = QuestionPackStatus.Active) => {
        await QuestionPack.create({ packId, name: packId.split("-")[0], status });
        await QuestionTemplate.create({
            packId,
            category: "fun",
            questionType: QuestionType.Text,
            question: `Question of ${packId}?`,
        });
    };
    const makeGroupWith = async (packs: string[]) => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });
        group.features.questions.settings.packs = packs;
        await group.save();
        return group;
    };
    const listed = async (packs: string[]) => {
        const group = await makeGroupWith(packs);
        const result = await getGroupPacks(group._id.toString());
        return result.map((p) => [p.packId, p.added]);
    };

    it("offers a new group only the latest version", async () => {
        await makePack("travel-v2-de");
        await makePack("travel-v10-de");
        await makePack("travel-v1-de");

        expect(await listed([])).toEqual([["travel-v10-de", false]]);
    });

    it("keeps a group on the version it has and doesn't offer newer ones", async () => {
        await makePack("travel-v1-de", QuestionPackStatus.Deprecated);
        await makePack("travel-v2-de");

        expect(await listed(["travel-v1-de"])).toEqual([["travel-v1-de", true]]);
    });

    it("treats other languages and similar names as different packs", async () => {
        await makePack("travel-v1-de");
        await makePack("travel-v1-en");
        await makePack("travelgames-v1-de");

        const packs = await listed(["travel-v1-de"]);
        expect(packs.map(([id]) => id).sort()).toEqual([
            "travel-v1-de",
            "travel-v1-en",
            "travelgames-v1-de",
        ]);
    });

    it("refuses to add a second version of a pack", async () => {
        await makePack("travel-v1-de");
        await makePack("travel-v2-de");
        const group = await makeGroupWith(["travel-v1-de"]);

        await expect(addTemplatePackToGroup(group._id, "travel-v2-de")).rejects.toThrow(
            ConflictError
        );
        expect(await Question.countDocuments({ groupId: group._id })).toBe(0);
    });

    it("finds the latest active version", async () => {
        await makePack("travel-v1-de");
        await makePack("travel-v2-de");
        await makePack("travel-v3-de", QuestionPackStatus.Archived);
        await makePack("travel-v4-en");

        expect(await getLatestPackId("travel-v1-de")).toBe("travel-v2-de");
    });

    it("throws NotFoundError when no version is active", async () => {
        await expect(getLatestPackId("travel-v1-de")).rejects.toThrow(NotFoundError);
    });

    it("never changes a version after it was uploaded", async () => {
        await makePack("travel-v1-de");

        await expect(
            createTemplatesFromArray("travel-v1-de", [
                { category: "fun", questionType: QuestionType.Text, question: "Another?" },
            ])
        ).rejects.toThrow(ConflictError);
        expect(await QuestionTemplate.countDocuments({ packId: "travel-v1-de" })).toBe(1);
    });
});

describe("updatePackStatus", () => {
    it("changes status and returns updated pack", async () => {
        await QuestionPack.create({
            packId: "pack-x",
            name: "Pack X",
            status: QuestionPackStatus.Active,
        });

        const result = await updatePackStatus("pack-x", QuestionPackStatus.Deprecated);

        expect(result.status).toBe(QuestionPackStatus.Deprecated);
        const reloaded = await QuestionPack.findOne({ packId: "pack-x" });
        expect(reloaded?.status).toBe(QuestionPackStatus.Deprecated);
    });

    it("throws NotFoundError when pack missing", async () => {
        await expect(updatePackStatus("ghost", QuestionPackStatus.Deprecated)).rejects.toThrow(
            NotFoundError
        );
    });
});

describe("deletePack", () => {
    it("deletes pack + templates and removes packId from groups, leaving Question.templateId dangling", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });

        await QuestionPack.create({
            packId: "doomed-pack",
            name: "Doomed",
            status: QuestionPackStatus.Active,
        });
        await QuestionTemplate.create([
            {
                packId: "doomed-pack",
                category: "fun",
                questionType: QuestionType.Text,
                question: "Q1?",
            },
            {
                packId: "doomed-pack",
                category: "fun",
                questionType: QuestionType.Text,
                question: "Q2?",
            },
        ]);

        await addTemplatePackToGroup(group._id, "doomed-pack");

        const questionsBefore = await Question.find({ groupId: group._id });
        expect(questionsBefore).toHaveLength(2);
        const templateIdsBefore = questionsBefore.map((q) => q.templateId?.toString());

        const result = await deletePack("doomed-pack");

        expect(result.templatesDeleted).toBe(2);
        expect(result.groupsUpdated).toBe(1);

        expect(await QuestionPack.findOne({ packId: "doomed-pack" })).toBeNull();
        expect(await QuestionTemplate.find({ packId: "doomed-pack" })).toHaveLength(0);

        const reloaded = await Group.findById(group._id);
        expect(reloaded?.features.questions.settings.packs).not.toContain("doomed-pack");

        // Historical questions survive with dangling templateId
        const questionsAfter = await Question.find({ groupId: group._id });
        expect(questionsAfter).toHaveLength(2);
        const templateIdsAfter = questionsAfter.map((q) => q.templateId?.toString());
        expect(templateIdsAfter).toEqual(templateIdsBefore);
    });

    it("throws NotFoundError when pack missing", async () => {
        await expect(deletePack("ghost")).rejects.toThrow(NotFoundError);
    });
});

describe("Rally packs", () => {
    const TASKS = [
        { task: "Your latest screenshot", lengthInDays: 2 },
        { task: "The worst parked car", lengthInDays: 7 },
    ];
    const newGroup = async () => {
        const admin = await makeUser();
        return makeGroup({ admin: admin._id });
    };
    const packsOf = async (id: Types.ObjectId) => (await Group.findById(id))!.features;

    it("puts its tasks in line, with their days and nobody as the writer", async () => {
        const group = await newGroup();
        await createRallyPack("rally-a-v1-en", TASKS, { name: "A" });

        await addTemplatePackToGroup(group._id, "rally-a-v1-en");

        const rallies = await Rally.find({ groupId: group._id }).sort({ createdAt: 1 });
        expect(rallies.map(({ task, lengthInDays }) => ({ task, lengthInDays }))).toEqual(TASKS);
        for (const rally of rallies) {
            expect(rally.status).toBe("created");
            expect(rally.createdBy).toBeUndefined();
            expect(rally.templateId).toBeDefined();
            expect(rally.chat).toBeDefined();
        }
        const { questions, rallies: settings } = await packsOf(group._id);
        expect([...settings.settings.packs]).toEqual(["rally-a-v1-en"]);
        expect([...questions.settings.packs]).toEqual([]);
        expect(await Question.countDocuments({ groupId: group._id })).toBe(0);
    });

    it("can't be added twice, also not as another version", async () => {
        const group = await newGroup();
        await createRallyPack("rally-a-v1-en", TASKS);
        await createRallyPack("rally-a-v2-en", TASKS);
        await addTemplatePackToGroup(group._id, "rally-a-v1-en");

        await expect(addTemplatePackToGroup(group._id, "rally-a-v2-en")).rejects.toThrow(
            ConflictError
        );
        expect(await Rally.countDocuments({ groupId: group._id })).toBe(2);
    });

    it("gives new groups the latest version and leaves a group's own tasks alone", async () => {
        const before = await newGroup();
        await createRallyPack("rally-a-v1-de", TASKS);
        await addTemplatePackToGroup(before._id, "rally-a-v1-de");
        await createRallyPack("rally-a-v2-de", [{ task: "Better", lengthInDays: 3 }]);

        const offered = async (id: Types.ObjectId) =>
            (await getGroupPacks(id.toString(), PackType.Rally)).map(({ packId, added }) => ({
                packId,
                added,
            }));
        expect(await offered((await newGroup())._id)).toEqual([
            { packId: "rally-a-v2-de", added: false },
        ]);
        expect(await offered(before._id)).toEqual([{ packId: "rally-a-v1-de", added: true }]);
        const tasks = (await Rally.find({ groupId: before._id })).map(({ task }) => task);
        expect(tasks.sort()).toEqual(TASKS.map(({ task }) => task).sort());
    });

    it("never changes after it was uploaded, and shares its names with question packs", async () => {
        await createRallyPack("same-v1-en", TASKS);
        await expect(createRallyPack("same-v1-en", TASKS)).rejects.toThrow(ConflictError);
        await expect(
            createTemplatesFromArray("same-v1-en", [
                { category: "fun", questionType: QuestionType.Text, question: "Q?" },
            ])
        ).rejects.toThrow(ConflictError);
    });

    it("lists each kind on its own; packs without a type are questions", async () => {
        const group = await newGroup();
        await createRallyPack("rally-a-v1-de", TASKS, { tags: ["de"] });
        await createRallyPack("rally-a-v1-en", TASKS, { tags: ["en"] });
        // As the packs from before Rally packs are stored.
        await QuestionPack.collection.insertOne({
            packId: "old-pack",
            name: "Old",
            tags: [],
            status: QuestionPackStatus.Active,
        } as never);

        const ids = async (type?: PackType) =>
            (await getGroupPacks(group._id.toString(), type)).map(({ packId }) => packId);

        expect(await ids()).toEqual(["old-pack"]);
        expect(await ids(PackType.Rally)).toEqual(["rally-a-v1-de"]);
    });

    it("is deleted with its tasks and taken out of the groups; Rallies stay", async () => {
        const group = await newGroup();
        await createRallyPack("rally-a-v1-en", TASKS);
        await addTemplatePackToGroup(group._id, "rally-a-v1-en");

        expect(await deletePack("rally-a-v1-en")).toEqual({
            templatesDeleted: 2,
            groupsUpdated: 1,
        });

        expect(await RallyTemplate.countDocuments()).toBe(0);
        expect([...(await packsOf(group._id)).rallies.settings.packs]).toEqual([]);
        expect(await Rally.countDocuments({ groupId: group._id })).toBe(2);
    });
});
