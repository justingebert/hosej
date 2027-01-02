import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { Types } from "mongoose";

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeUser, makeGroup } from "@/test/factories";
import {
    createJukeboxPack,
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
import JukeboxTemplate from "@/db/models/JukeboxTemplate";
import Pack from "@/db/models/Pack";
import Question from "@/db/models/Question";
import Rally from "@/db/models/Rally";
import RallyTemplate from "@/db/models/RallyTemplate";
import Group from "@/db/models/Group";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import { QuestionType } from "@/types/models/question";
import { PackType, PackStatus } from "@/types/models/pack";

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

    it("keeps packs in the collection they have always been in", () => {
        expect(Pack.collection.name).toBe("questionpacks");
    });

    it("upserts the pack with metadata and defaults status to active", async () => {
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

        const pack = await Pack.findOne({ packId: "my-pack" });
        expect(pack?.name).toBe("My Pack");
        expect(pack?.description).toBe("A fun pack");
        expect(pack?.category).toBe("fun");
        expect(pack?.questionCount).toBe(3);
        expect(pack?.status).toBe(PackStatus.Active);
    });

    it("preserves existing pack status on re-upload", async () => {
        await Pack.create({
            packId: "existing-pack",
            name: "Existing",
            status: PackStatus.Deprecated,
        });

        await createTemplatesFromArray("existing-pack", [
            {
                category: "fun",
                questionType: QuestionType.Text,
                question: "Q1?",
            },
        ]);

        const pack = await Pack.findOne({ packId: "existing-pack" });
        expect(pack?.status).toBe(PackStatus.Deprecated);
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
        await Pack.create({
            packId: "old-pack",
            name: "Old Pack",
            status: PackStatus.Deprecated,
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
        await Pack.create({
            packId: "dead-pack",
            name: "Dead Pack",
            status: PackStatus.Archived,
        });

        await expect(addTemplatePackToGroup(group._id, "dead-pack")).rejects.toThrow(
            ValidationError
        );
    });

    it("throws NotFoundError when group not found", async () => {
        await Pack.create({
            packId: "pack-x",
            name: "Pack X",
            status: PackStatus.Active,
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

        await Pack.create({
            packId: "starter-pack",
            name: "Starter",
            status: PackStatus.Active,
        });

        await expect(addTemplatePackToGroup(group._id, "starter-pack")).rejects.toThrow(
            ConflictError
        );
    });

    it("throws NotFoundError when no templates found for pack", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });

        await Pack.create({
            packId: "empty-pack",
            name: "Empty",
            status: PackStatus.Active,
        });

        await expect(addTemplatePackToGroup(group._id, "empty-pack")).rejects.toThrow(
            NotFoundError
        );
    });

    it("creates questions and tracks pack on group", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });

        await Pack.create({
            packId: "test-pack",
            name: "Test",
            status: PackStatus.Active,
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
        await Pack.create([
            { packId: "b-pack", name: "B Pack", status: PackStatus.Active },
            { packId: "a-pack", name: "A Pack", status: PackStatus.Active },
            { packId: "d-pack", name: "D Pack", status: PackStatus.Deprecated },
            { packId: "z-pack", name: "Z Pack", status: PackStatus.Archived },
        ]);

        const result = await getAvailablePacks();

        expect(result).toHaveLength(2);
        expect(result[0].name).toBe("A Pack");
        expect(result[1].name).toBe("B Pack");
    });
});

describe("getAllPacks", () => {
    it("returns packs of every status sorted by name", async () => {
        await Pack.create([
            { packId: "b-pack", name: "B Pack", status: PackStatus.Active },
            { packId: "d-pack", name: "D Pack", status: PackStatus.Deprecated },
            { packId: "z-pack", name: "Z Pack", status: PackStatus.Archived },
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

        await Pack.create([
            {
                packId: "en-pack",
                name: "English Pack",
                status: PackStatus.Active,
                tags: ["en"],
            },
            {
                packId: "de-pack",
                name: "German Pack",
                status: PackStatus.Active,
                tags: ["de"],
            },
            {
                packId: "untagged-pack",
                name: "Untagged Pack",
                status: PackStatus.Active,
                tags: [],
            },
            {
                packId: "de-added",
                name: "Added German",
                status: PackStatus.Active,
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

        await Pack.create([
            { packId: "starter-pack", name: "Starter", status: PackStatus.Active },
            { packId: "deep-pack", name: "Deep", status: PackStatus.Active },
            { packId: "legacy-pack", name: "Legacy", status: PackStatus.Deprecated },
            { packId: "hidden-pack", name: "Hidden", status: PackStatus.Archived },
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
    const makePack = async (packId: string, status = PackStatus.Active) => {
        await Pack.create({ packId, name: packId.split("-")[0], status });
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
        await makePack("travel-v1-de", PackStatus.Deprecated);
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
        await makePack("travel-v3-de", PackStatus.Archived);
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
        await Pack.create({
            packId: "pack-x",
            name: "Pack X",
            status: PackStatus.Active,
        });

        const result = await updatePackStatus("pack-x", PackStatus.Deprecated);

        expect(result.status).toBe(PackStatus.Deprecated);
        const reloaded = await Pack.findOne({ packId: "pack-x" });
        expect(reloaded?.status).toBe(PackStatus.Deprecated);
    });

    it("throws NotFoundError when pack missing", async () => {
        await expect(updatePackStatus("ghost", PackStatus.Deprecated)).rejects.toThrow(
            NotFoundError
        );
    });
});

describe("deletePack", () => {
    it("deletes pack + templates and removes packId from groups, leaving Question.templateId dangling", async () => {
        const admin = await makeUser();
        const group = await makeGroup({ admin: admin._id });

        await Pack.create({
            packId: "doomed-pack",
            name: "Doomed",
            status: PackStatus.Active,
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

        expect(await Pack.findOne({ packId: "doomed-pack" })).toBeNull();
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
        await Pack.collection.insertOne({
            packId: "old-pack",
            name: "Old",
            tags: [],
            status: PackStatus.Active,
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

describe("Jukebox packs", () => {
    const THEMES = [{ theme: "Best song for cooking" }, { theme: " Best song to wake up to " }];

    it("only goes into the group's settings, once, and is listed on its own", async () => {
        const group = await makeGroup({ language: "en" });
        await createJukeboxPack("mix-v1-en", THEMES, { name: "Mixtape", tags: ["en"] });
        await createJukeboxPack("mix-v1-de", THEMES, { tags: ["de"] });
        await addTemplatePackToGroup(group._id, "mix-v1-en");

        const { jukebox, questions } = (await Group.findById(group._id).orFail()).features;
        expect([...jukebox.settings.packs]).toEqual(["mix-v1-en"]);
        expect([...questions.settings.packs]).toEqual([]);
        await expect(addTemplatePackToGroup(group._id, "mix-v1-en")).rejects.toThrow(ConflictError);

        const offered = (type?: PackType) => getGroupPacks(group._id.toString(), type);
        expect(await offered(PackType.Jukebox)).toMatchObject([
            { packId: "mix-v1-en", name: "Mixtape", questionCount: 2, added: true },
        ]);
        expect(await offered()).toEqual([]);
        expect(await offered(PackType.Rally)).toEqual([]);
    });

    it("is deleted with its themes and taken out of the groups", async () => {
        const group = await makeGroup();
        await createJukeboxPack("mix-v1-en", THEMES);
        await addTemplatePackToGroup(group._id, "mix-v1-en");

        expect(await deletePack("mix-v1-en")).toEqual({ templatesDeleted: 2, groupsUpdated: 1 });

        expect(await JukeboxTemplate.countDocuments()).toBe(0);
        const { jukebox } = (await Group.findById(group._id).orFail()).features;
        expect([...jukebox.settings.packs]).toEqual([]);
    });
});
