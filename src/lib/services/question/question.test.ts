import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { Types } from "mongoose";

vi.mock("@/lib/integrations/storage", () => import("@/test/fakes/storage"));

import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeUser, makeGroup, makeQuestion } from "@/test/factories";
import {
    createQuestion,
    createQuestionFromTemplate,
    getActiveQuestions,
    getQuestionById,
    voteOnQuestion,
    rateQuestion,
    getQuestionResults,
    activateSmartQuestions,
    deactivateCurrentQuestions,
    parseVoteResponse,
} from "./question";
import Question from "@/db/models/Question";
import Chat from "@/db/models/Chat";
import Group from "@/db/models/Group";
import { resetStorageFake } from "@/test/fakes/storage";
import { NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import { VOTED_QUESTION_POINTS } from "@/lib/utils/POINT_CONFIG";
import { PairingKeySource, PairingMode, QuestionType } from "@/types/models/question";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(async () => {
    await clearCollections();
    resetStorageFake();
    vi.clearAllMocks();
});

describe("createQuestion", () => {
    it("creates a question with a linked chat and awards points", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U", points: 0 }],
        });

        const result = await createQuestion(group._id.toString(), user._id.toString(), {
            category: "general",
            questionType: QuestionType.Custom,
            question: "Test?",
            options: ["A", "B"],
        });

        expect(result.question).toBe("Test?");
        expect(result.chat).toBeTruthy();

        const stored = await Question.findById(result._id);
        expect(stored?.options).toEqual(["A", "B"]);

        const chat = await Chat.findById(result.chat);
        expect(chat?.entity.toString()).toBe(stored?._id.toString());

        const reloaded = await (await import("@/db/models/Group")).default.findById(group._id);
        expect(reloaded?.members[0].points).toBeGreaterThan(0);
    });

    it("throws ValidationError when required fields are missing", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });

        await expect(
            createQuestion(group._id.toString(), user._id.toString(), {
                category: "",
                questionType: QuestionType.Custom,
                question: "Test?",
            })
        ).rejects.toThrow(ValidationError);
    });

    it("auto-generates 1-10 options for rating type", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });

        const result = await createQuestion(group._id.toString(), user._id.toString(), {
            category: "fun",
            questionType: QuestionType.Rating,
            question: "Rate this?",
        });

        expect(result.options).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    });

    it("creates a pairing question with required fields", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });

        const result = await createQuestion(group._id.toString(), user._id.toString(), {
            category: "fun",
            questionType: QuestionType.Pairing,
            question: "Match members to traits",
            pairing: {
                keySource: PairingKeySource.Custom,
                mode: PairingMode.Exclusive,
                keys: ["Alice", "Bob"],
                values: ["Funny", "Smart"],
            },
        });

        expect(result.pairing?.keys).toEqual(["Alice", "Bob"]);
    });

    it("throws ValidationError for pairing without pairing config", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });

        await expect(
            createQuestion(group._id.toString(), user._id.toString(), {
                category: "fun",
                questionType: QuestionType.Pairing,
                question: "Match?",
            })
        ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError for pairing with fewer than 2 values", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });

        await expect(
            createQuestion(group._id.toString(), user._id.toString(), {
                category: "fun",
                questionType: QuestionType.Pairing,
                question: "Match?",
                pairing: {
                    keySource: PairingKeySource.Custom,
                    mode: PairingMode.Open,
                    keys: ["A", "B"],
                    values: ["X"],
                },
            })
        ).rejects.toThrow(ValidationError);
    });

    it("throws ValidationError for exclusive pairing with fewer values than keys", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });

        await expect(
            createQuestion(group._id.toString(), user._id.toString(), {
                category: "fun",
                questionType: QuestionType.Pairing,
                question: "Match?",
                pairing: {
                    keySource: PairingKeySource.Custom,
                    mode: PairingMode.Exclusive,
                    keys: ["A", "B", "C"],
                    values: ["X", "Y"],
                },
            })
        ).rejects.toThrow(ValidationError);
    });
});

describe("createQuestion allowNewOptions", () => {
    async function create(questionType: QuestionType, allowNewOptions?: boolean) {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const { _id } = await createQuestion(group._id.toString(), user._id.toString(), {
            category: "general",
            questionType,
            question: "Test?",
            options: ["A", "B"],
            allowNewOptions,
        });
        return Question.findById(_id).orFail();
    }

    it("stores what the writer chose, and nothing when they didn't", async () => {
        expect((await create(QuestionType.Custom, true)).allowNewOptions).toBe(true);
        expect((await create(QuestionType.Custom, false)).allowNewOptions).toBe(false);

        const untouched = await create(QuestionType.Custom);
        expect(untouched.allowNewOptions).toBeUndefined();
        expect(untouched.addedOptions).toHaveLength(0);
    });

    it("ignores it for other types", async () => {
        expect((await create(QuestionType.Users, true)).allowNewOptions).toBeUndefined();
    });
});

describe("createQuestion texts", () => {
    async function create(data: Partial<Parameters<typeof createQuestion>[2]>) {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const { _id } = await createQuestion(group._id.toString(), user._id.toString(), {
            category: "general",
            questionType: QuestionType.Custom,
            question: "Test?",
            ...data,
        });
        return Question.findById(_id).orFail();
    }

    it("saves the options without invisible characters, and none that is empty", async () => {
        const { options } = await create({ options: ["Tea\u200b", "\u200b", "a\nb "] });

        expect(options).toEqual(["Tea", "a b"]);
    });

    it("does the same for matches", async () => {
        const { pairing } = await create({
            questionType: QuestionType.Pairing,
            pairing: {
                keySource: PairingKeySource.Custom,
                mode: PairingMode.Open,
                keys: ["Cat\u200b", "Dog", "\u200b"],
                values: ["loud\n", "quiet"],
            },
        });

        expect(pairing).toMatchObject({ keys: ["Cat", "Dog"], values: ["loud", "quiet"] });
    });

    it("leaves names of members as they are, votes are stored by name", async () => {
        const users = await create({ questionType: QuestionType.Users, options: ["Ada  L"] });
        expect(users.options).toEqual(["Ada  L"]);

        const { pairing } = await create({
            questionType: QuestionType.Pairing,
            pairing: {
                keySource: PairingKeySource.Members,
                mode: PairingMode.Open,
                keys: ["Ada  L"],
                values: ["loud", "quiet"],
            },
        });
        expect(pairing?.keys).toEqual(["Ada  L"]);
    });
});

describe("createQuestion images", () => {
    async function create(data: { image?: string; options?: unknown[] }, group: { _id: unknown }) {
        const user = await makeUser();
        return createQuestion(String(group._id), user._id.toString(), {
            category: "Daily",
            questionType: data.options ? QuestionType.Image : QuestionType.Text,
            question: "Test?",
            ...data,
        });
    }

    it("accepts images stored under the group", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const image = `${group._id}/question/q1/main`;
        const options = [
            { key: `${group._id}/question-option/q1/a`, url: "https://bucket.example.com/a" },
            { key: `${group._id}/question-option/q1/b`, url: "https://bucket.example.com/b" },
        ];

        const result = await createQuestion(group._id.toString(), user._id.toString(), {
            category: "Daily",
            questionType: QuestionType.Image,
            question: "Which one?",
            image,
            options,
        });

        expect(result.image).toBe(image);
        expect(result.options).toEqual(options);
    });

    it("rejects a main image stored under another group", async () => {
        const group = await makeGroup();
        await expect(
            create({ image: `${new Types.ObjectId()}/question/q1/main` }, group)
        ).rejects.toThrow(ValidationError);
    });

    it("rejects image options stored under another group", async () => {
        const group = await makeGroup();
        await expect(
            create({ options: [{ key: `${new Types.ObjectId()}/question-option/q1/a` }] }, group)
        ).rejects.toThrow(ValidationError);
    });

    it("rejects image options without a key", async () => {
        const group = await makeGroup();
        await expect(create({ options: ["just text"] }, group)).rejects.toThrow(ValidationError);
    });
});

describe("createQuestionFromTemplate", () => {
    it("creates a question without awarding points", async () => {
        const admin = await makeUser();
        const group = await makeGroup({
            admin: admin._id,
            members: [{ user: admin._id, name: "A", points: 0 }],
        });

        const result = await createQuestionFromTemplate(
            group._id,
            "general",
            QuestionType.Custom,
            "Template Q?",
            "",
            ["A", "B"],
            new Types.ObjectId()
        );

        expect(result.question).toBe("Template Q?");
        expect(result.submittedBy).toBeNull();

        const Group = (await import("@/db/models/Group")).default;
        const reloaded = await Group.findById(group._id);
        expect(reloaded?.members[0].points ?? 0).toBe(0);
    });
});

describe("getActiveQuestions", () => {
    it("returns empty array when no active questions", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });

        const result = await getActiveQuestions(group._id.toString(), user._id.toString());

        expect(result.questions).toEqual([]);
        expect(result.completionPercentage).toBe(0);
    });

    it("lists the members' own first, the oldest first", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const open = (question: string, day: number, submittedBy?: Types.ObjectId) =>
            makeQuestion({
                groupId: group._id,
                question,
                submittedBy,
                active: true,
                used: true,
                createdAt: new Date(2026, 0, day),
            });
        await open("from a pack", 1);
        await open("own, newer", 3, user._id);
        await open("own, older", 2, user._id);

        const result = await getActiveQuestions(group._id.toString(), user._id.toString());

        expect(result.questions.map((q) => q.question)).toEqual([
            "own, older",
            "own, newer",
            "from a pack",
        ]);
    });

    it("returns questions with userHasVoted and userRating", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const q = await makeQuestion({
            groupId: group._id,
            active: true,
            used: true,
            options: ["A", "B"],
        });
        q.answers.push({
            user: user._id,
            response: "A",
            time: new Date(),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
        q.rating.good.push(user._id);
        await q.save();

        const result = await getActiveQuestions(group._id.toString(), user._id.toString());

        expect(result.questions).toHaveLength(1);
        expect(result.questions[0]).toMatchObject({
            userHasVoted: true,
            userRating: "good",
        });
    });

    it("says whether an answer can be added", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const canAdd = async (overrides: Parameters<typeof makeQuestion>[0]) => {
            await Question.deleteMany({});
            await makeQuestion({ groupId: group._id, active: true, used: true, ...overrides });
            const { questions } = await getActiveQuestions(
                group._id.toString(),
                user._id.toString()
            );
            return questions[0].canAddOptions;
        };

        expect(await canAdd({ options: ["A", "B", "C"] })).toBe(true);
        expect(await canAdd({ options: ["A", "B"] })).toBe(false);
        expect(await canAdd({ options: ["A", "B"], allowNewOptions: true })).toBe(true);
        expect(await canAdd({ options: ["A", "B", "C"], allowNewOptions: false })).toBe(false);
        expect(await canAdd({ questionType: QuestionType.Users, options: ["A", "B", "C"] })).toBe(
            false
        );
        expect(await canAdd({ questionType: QuestionType.Rating, allowNewOptions: true })).toBe(
            false
        );
    });

    it("calculates completion percentage", async () => {
        const user = await makeUser();
        const other = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [
                { user: user._id, name: "U" },
                { user: other._id, name: "O" },
            ],
        });
        const q = await makeQuestion({ groupId: group._id, active: true, used: true });
        q.answers.push(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            { user: user._id, response: "A", time: new Date() } as any,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            { user: other._id, response: "B", time: new Date() } as any
        );
        await q.save();

        const result = await getActiveQuestions(group._id.toString(), user._id.toString());

        expect(result.completionPercentage).toBe(100);
    });
});

describe("getQuestionById", () => {
    it("returns question when found", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await makeQuestion({ groupId: group._id });

        const result = await getQuestionById(group._id.toString(), q._id.toString());

        expect(result.question).toBe(q.question);
    });

    it("throws NotFoundError when question not found", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });

        await expect(
            getQuestionById(group._id.toString(), new Types.ObjectId().toString())
        ).rejects.toThrow(NotFoundError);
    });

    it("generates signed URL for image questions", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await makeQuestion({
            groupId: group._id,
            question: "Pick one",
            questionType: QuestionType.Custom,
        });
        q.image = "group1/question/q1/image.jpg";
        await q.save();

        const result = await getQuestionById(group._id.toString(), q._id.toString());

        expect(result.imageUrl).toBe("https://fake-s3.example.com/group1/question/q1/image.jpg");
    });
});

describe("voteOnQuestion with image options", () => {
    async function setup() {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const key = `${group._id}/question-option/q1/a`;
        const q = await makeQuestion({
            groupId: group._id,
            questionType: QuestionType.Image,
            options: [{ key }, { key: `${group._id}/question-option/q1/b` }],
            active: true,
        });
        return { ids: [group._id, q._id, user._id].map(String) as [string, string, string], key };
    }

    it("accepts a vote for one of the options", async () => {
        const { ids, key } = await setup();

        await expect(voteOnQuestion(...ids, [key])).resolves.toEqual({ alreadyVoted: false });
    });

    // Results turn each voted key into a signed photo URL, so a free-text vote
    // would open any photo in the bucket.
    it("rejects a vote for an image that is not an option", async () => {
        const { ids, key } = await setup();

        await expect(
            voteOnQuestion(...ids, [key, `${new Types.ObjectId()}/rally/r1/photo`])
        ).rejects.toThrow(ValidationError);

        const reloaded = await Question.findById(ids[1]);
        expect(reloaded?.answers).toHaveLength(0);
    });
});

describe("voteOnQuestion", () => {
    it("submits a vote and awards points", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U", points: 0 }],
        });
        const q = await makeQuestion({ groupId: group._id, options: ["A", "B"], active: true });

        const result = await voteOnQuestion(
            group._id.toString(),
            q._id.toString(),
            user._id.toString(),
            "A"
        );

        expect(result.alreadyVoted).toBe(false);

        const reloaded = await Question.findById(q._id);
        expect(reloaded?.answers).toHaveLength(1);

        const Group = (await import("@/db/models/Group")).default;
        const groupReloaded = await Group.findById(group._id);
        expect(groupReloaded?.members[0].points).toBeGreaterThan(0);
    });

    it("returns alreadyVoted=true when user already voted", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const q = await makeQuestion({ groupId: group._id, active: true });
        q.answers.push(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            { user: user._id, response: "A", time: new Date() } as any
        );
        await q.save();

        const result = await voteOnQuestion(
            group._id.toString(),
            q._id.toString(),
            user._id.toString(),
            "B"
        );

        expect(result.alreadyVoted).toBe(true);
    });

    it("throws NotFoundError when question not found", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });

        await expect(
            voteOnQuestion(
                group._id.toString(),
                new Types.ObjectId().toString(),
                user._id.toString(),
                "A"
            )
        ).rejects.toThrow(NotFoundError);
    });

    it("throws ValidationError for invalid response", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await makeQuestion({ groupId: group._id, active: true });

        await expect(
            voteOnQuestion(
                group._id.toString(),
                q._id.toString(),
                user._id.toString(),
                123 as unknown as string
            )
        ).rejects.toThrow(ValidationError);
    });

    it("throws NotFoundError when question belongs to another group", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const otherGroup = await makeGroup({ admin: user._id });
        const q = await makeQuestion({ groupId: otherGroup._id, active: true });

        await expect(
            voteOnQuestion(group._id.toString(), q._id.toString(), user._id.toString(), "A")
        ).rejects.toThrow(NotFoundError);
    });

    it("throws ValidationError when question is not active", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const q = await makeQuestion({ groupId: group._id, active: false, used: true });

        await expect(
            voteOnQuestion(group._id.toString(), q._id.toString(), user._id.toString(), "A")
        ).rejects.toThrow(ValidationError);
    });

    it("accepts pairing vote with valid keys and values", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const q = await makeQuestion({
            groupId: group._id,
            questionType: QuestionType.Pairing,
            active: true,
        });
        q.pairing = {
            keySource: PairingKeySource.Custom,
            mode: PairingMode.Exclusive,
            keys: ["Alice", "Bob"],
            values: ["Funny", "Smart"],
        };
        await q.save();

        const result = await voteOnQuestion(
            group._id.toString(),
            q._id.toString(),
            user._id.toString(),
            { Alice: "Funny", Bob: "Smart" }
        );

        expect(result.alreadyVoted).toBe(false);
    });

    it("rejects exclusive pairing vote with duplicate values", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await makeQuestion({
            groupId: group._id,
            questionType: QuestionType.Pairing,
            active: true,
        });
        q.pairing = {
            keySource: PairingKeySource.Custom,
            mode: PairingMode.Exclusive,
            keys: ["Alice", "Bob"],
            values: ["Funny", "Smart"],
        };
        await q.save();

        await expect(
            voteOnQuestion(group._id.toString(), q._id.toString(), user._id.toString(), {
                Alice: "Funny",
                Bob: "Funny",
            })
        ).rejects.toThrow(ValidationError);
    });

    it("allows open pairing vote with duplicate values", async () => {
        const user = await makeUser();
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "U" }],
        });
        const q = await makeQuestion({
            groupId: group._id,
            questionType: QuestionType.Pairing,
            active: true,
        });
        q.pairing = {
            keySource: PairingKeySource.Custom,
            mode: PairingMode.Open,
            keys: ["Alice", "Bob"],
            values: ["Funny", "Smart"],
        };
        await q.save();

        const result = await voteOnQuestion(
            group._id.toString(),
            q._id.toString(),
            user._id.toString(),
            { Alice: "Funny", Bob: "Funny" }
        );

        expect(result.alreadyVoted).toBe(false);
    });

    it("rejects pairing vote with invalid key", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await makeQuestion({
            groupId: group._id,
            questionType: QuestionType.Pairing,
            active: true,
        });
        q.pairing = {
            keySource: PairingKeySource.Custom,
            mode: PairingMode.Open,
            keys: ["Alice", "Bob"],
            values: ["Funny", "Smart"],
        };
        await q.save();

        await expect(
            voteOnQuestion(group._id.toString(), q._id.toString(), user._id.toString(), {
                Charlie: "Funny",
            })
        ).rejects.toThrow(ValidationError);
    });
});

describe("voteOnQuestion, one vote per person", () => {
    async function setup(overrides: Parameters<typeof makeQuestion>[0] = {}) {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await makeQuestion({
            groupId: group._id,
            options: ["Tea", "Milk ", "Water"],
            active: true,
            ...overrides,
        });
        return {
            vote: (response: unknown) =>
                voteOnQuestion(
                    group._id.toString(),
                    q._id.toString(),
                    user._id.toString(),
                    response
                ),
            stored: async () => (await Question.findById(q._id).orFail()).answers[0]?.response,
        };
    }

    it("counts the same answer once", async () => {
        const single = await setup();
        await single.vote(["Tea", "Tea", " Tea "]);
        expect(await single.stored()).toEqual(["Tea"]);

        const several = await setup({ multiSelect: true });
        await several.vote(["Tea", "Water", "Tea"]);
        expect(await several.stored()).toEqual(["Tea", "Water"]);
    });

    it("takes several answers only where the question allows it", async () => {
        const single = await setup();
        await expect(single.vote(["Tea", "Water"])).rejects.toThrow(ValidationError);
        expect(await single.stored()).toBeUndefined();

        const text = await setup({ questionType: QuestionType.Text, options: [] });
        await expect(text.vote(["Tea", "Water"])).rejects.toThrow(ValidationError);
    });

    it.each([QuestionType.Custom, QuestionType.Users, QuestionType.Rating])(
        "takes only the options of a %s question",
        async (questionType) => {
            const { vote, stored } = await setup({ questionType });

            await expect(vote(["Juice"])).rejects.toThrow(ValidationError);
            expect(await stored()).toBeUndefined();

            // The spaces around an option are cut off in a vote.
            await vote(["Milk "]);
            expect(await stored()).toEqual(["Milk"]);
        }
    );

    it("takes a text of up to 5000 letters", async () => {
        const text = { questionType: QuestionType.Text, options: [] };

        const long = await setup(text);
        await long.vote(["a".repeat(5000)]);
        expect(await long.stored()).toHaveLength(1);

        const tooLong = await setup(text);
        await expect(tooLong.vote(["a".repeat(5001)])).rejects.toThrow(ValidationError);
    });
});

describe("voteOnQuestion with a new option", () => {
    async function setup(overrides: Parameters<typeof makeQuestion>[0] = {}) {
        const users = await Promise.all([makeUser(), makeUser(), makeUser()]);
        const group = await makeGroup({
            admin: users[0]._id,
            members: users.map((user) => ({ user: user._id, name: "U", points: 0 })),
        });
        const q = await makeQuestion({
            groupId: group._id,
            options: ["Tea", "Milk ", "Water"],
            active: true,
            ...overrides,
        });
        const [ada, bo, cy] = users.map((user) => user._id.toString());
        return {
            ada,
            bo,
            cy,
            vote: (userId: string, response: unknown, newOption?: string) =>
                voteOnQuestion(group._id.toString(), q._id.toString(), userId, response, newOption),
            reload: () => Question.findById(q._id).orFail(),
            points: async () =>
                (await Group.findById(group._id).orFail()).members.map(({ points }) => points),
        };
    }
    const responses = (q: { answers: { response: unknown }[] }) =>
        q.answers.map(({ response }) => response);

    it("saves the vote, the option and who added it", async () => {
        const { ada, vote, reload, points } = await setup();

        await expect(vote(ada, ["Juice"], "Juice")).resolves.toEqual({ alreadyVoted: false });

        const q = await reload();
        expect(q.options).toEqual(["Tea", "Milk ", "Water", "Juice"]);
        expect(responses(q)).toEqual([["Juice"]]);
        expect(q.toObject().addedOptions).toEqual([
            { user: new Types.ObjectId(ada), option: "Juice" },
        ]);
        expect(await points()).toEqual([VOTED_QUESTION_POINTS, 0, 0]);
    });

    it("lets the others vote for it like for any option", async () => {
        const { ada, bo, cy, vote, reload } = await setup({ multiSelect: true });

        await vote(ada, ["Tea", "Juice"], "Juice");
        await vote(bo, ["Juice", "Water"]);
        await vote(cy, ["Juice", "Soda"], "Soda");

        const q = await reload();
        expect(q.options).toEqual(["Tea", "Milk ", "Water", "Juice", "Soda"]);
        expect(responses(q)).toEqual([
            ["Tea", "Juice"],
            ["Juice", "Water"],
            ["Juice", "Soda"],
        ]);
    });

    it("counts for the existing option when it is the same", async () => {
        const { ada, bo, vote, reload } = await setup({ multiSelect: true });

        await vote(ada, ["tea"], "tea");
        await vote(bo, ["MILK", "Milk", "Water"], "MILK");

        const q = await reload();
        expect(q.options).toHaveLength(3);
        expect(q.addedOptions).toHaveLength(0);
        expect(responses(q)).toEqual([["Tea"], ["Milk", "Water"]]);
    });

    it("saves it without invisible characters and line breaks", async () => {
        const { ada, vote, reload } = await setup({ multiSelect: true });
        const typed = "Apple\n\njuice\u200b";

        await vote(ada, ["Tea", typed], typed);

        const q = await reload();
        expect(q.options).toEqual(["Tea", "Milk ", "Water", "Apple juice"]);
        expect(q.addedOptions).toMatchObject([{ option: "Apple juice" }]);
        expect(responses(q)).toEqual([["Tea", "Apple juice"]]);
    });

    it("counts for the existing option when it only looks different to a computer", async () => {
        const { ada, bo, vote, reload } = await setup({ options: ["Tea", "Milk", "Ka\u0308se"] });

        await vote(ada, ["te\u200ba"], "te\u200ba");
        await vote(bo, ["Käse"], "Käse");

        const q = await reload();
        expect(q.options).toHaveLength(3);
        expect(responses(q)).toEqual([["Tea"], ["Ka\u0308se"]]);
    });

    it("refuses one nobody can see", async () => {
        const { ada, vote, reload } = await setup();

        await expect(vote(ada, ["\u200b"], "\u200b")).rejects.toThrow(ValidationError);
        expect((await reload()).answers).toHaveLength(0);
    });

    it("refuses it where the question doesn't allow it", async () => {
        for (const overrides of [
            { options: ["A", "B"] },
            { allowNewOptions: false },
            { questionType: QuestionType.Users },
            { questionType: QuestionType.Text, allowNewOptions: true },
        ]) {
            const { ada, vote, reload, points } = await setup(overrides);
            await expect(vote(ada, ["Juice"], "Juice")).rejects.toThrow(ValidationError);
            expect((await reload()).answers).toHaveLength(0);
            expect(await points()).toEqual([0, 0, 0]);
        }
    });

    it("refuses it when it is not part of the vote", async () => {
        const { ada, vote, reload } = await setup();

        await expect(vote(ada, ["Tea"], "Juice")).rejects.toThrow(ValidationError);
        expect((await reload()).options).toHaveLength(3);
    });

    it("adds nothing for someone who already voted", async () => {
        const { ada, vote, reload } = await setup();
        await vote(ada, ["Tea"]);

        await expect(vote(ada, ["Juice"], "Juice")).resolves.toEqual({ alreadyVoted: true });
        expect((await reload()).options).toHaveLength(3);
    });

    it("copes with old options that are not strings", async () => {
        const options = [{ name: "Tea" }, null, 3, "Water"];
        const { ada, vote, reload } = await setup({ options });

        await vote(ada, ["Tea"], "Tea");

        expect((await reload()).options).toEqual([...options, "Tea"]);
    });

    it("adds the same option only once when two people send it together", async () => {
        const { ada, bo, vote, reload } = await setup();

        await Promise.all([vote(ada, ["Juice"], "Juice"), vote(bo, ["juice"], "juice")]);

        const q = await reload();
        expect(q.options).toHaveLength(4);
        expect(q.addedOptions).toHaveLength(1);
        expect(responses(q)).toEqual([[q.options?.[3]], [q.options?.[3]]]);
    });

    it("keeps different options sent together", async () => {
        const { ada, bo, cy, vote, reload } = await setup();

        await Promise.all([
            vote(ada, ["Juice"], "Juice"),
            vote(bo, ["Beer"], "Beer"),
            vote(cy, ["Wine"], "Wine"),
        ]);

        const q = await reload();
        expect(q.answers).toHaveLength(3);
        expect([...(q.options as string[])].sort()).toEqual(
            ["Beer", "Juice", "Milk ", "Tea", "Water", "Wine"].sort()
        );
    });

    it("saves one vote and gives points once when the same person sends two together", async () => {
        const { ada, vote, reload, points } = await setup();

        const results = await Promise.all([vote(ada, ["Tea"]), vote(ada, ["Juice"], "Juice")]);

        expect(results.filter(({ alreadyVoted }) => alreadyVoted)).toHaveLength(1);
        expect((await reload()).answers).toHaveLength(1);
        expect(await points()).toEqual([VOTED_QUESTION_POINTS, 0, 0]);
    });
});

describe("rateQuestion", () => {
    it("adds a new rating", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await makeQuestion({ groupId: group._id });

        const result = await rateQuestion(
            group._id.toString(),
            q._id.toString(),
            user._id.toString(),
            "good"
        );

        expect(result.previousRating).toBeNull();
        expect(result.newRating).toBe("good");

        const reloaded = await Question.findById(q._id);
        expect(reloaded?.rating.good).toHaveLength(1);
    });

    it("changes rating from good to ok", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await makeQuestion({ groupId: group._id });
        q.rating.good.push(user._id);
        await q.save();

        const result = await rateQuestion(
            group._id.toString(),
            q._id.toString(),
            user._id.toString(),
            "ok"
        );

        expect(result.previousRating).toBe("good");
        expect(result.newRating).toBe("ok");

        const reloaded = await Question.findById(q._id);
        expect(reloaded?.rating.good).toHaveLength(0);
        expect(reloaded?.rating.ok).toHaveLength(1);
    });

    it("handles re-submitting the same rating", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await makeQuestion({ groupId: group._id });
        q.rating.ok.push(user._id);
        await q.save();

        const result = await rateQuestion(
            group._id.toString(),
            q._id.toString(),
            user._id.toString(),
            "ok"
        );

        expect(result.previousRating).toBe("ok");
        expect(result.newRating).toBe("ok");

        const reloaded = await Question.findById(q._id);
        expect(reloaded?.rating.ok).toHaveLength(1);
    });

    it("throws ValidationError for invalid rating", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await makeQuestion({ groupId: group._id });

        await expect(
            rateQuestion(group._id.toString(), q._id.toString(), user._id.toString(), "excellent")
        ).rejects.toThrow(ValidationError);
    });

    it("throws NotFoundError when question not found", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });

        await expect(
            rateQuestion(
                group._id.toString(),
                new Types.ObjectId().toString(),
                user._id.toString(),
                "good"
            )
        ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when question belongs to another group", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const otherGroup = await makeGroup({ admin: user._id });
        const q = await makeQuestion({ groupId: otherGroup._id });

        await expect(
            rateQuestion(group._id.toString(), q._id.toString(), user._id.toString(), "good")
        ).rejects.toThrow(NotFoundError);
    });
});

describe("getQuestionResults", () => {
    it("returns aggregated results sorted by count", async () => {
        const alice = await makeUser({ username: "Alice" });
        const bob = await makeUser({ username: "Bob" });
        const charlie = await makeUser({ username: "Charlie" });
        const group = await makeGroup({
            admin: alice._id,
            members: [
                { user: alice._id, name: "Alice" },
                { user: bob._id, name: "Bob" },
                { user: charlie._id, name: "Charlie" },
            ],
        });
        const q = await makeQuestion({
            groupId: group._id,
            questionType: QuestionType.Custom,
            multiSelect: false,
            options: ["A", "B"],
        });
        q.answers.push(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            { user: alice._id, response: "A", time: new Date() } as any,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            { user: bob._id, response: "A", time: new Date() } as any,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            { user: charlie._id, response: "B", time: new Date() } as any
        );
        await q.save();

        const result = await getQuestionResults(group._id.toString(), q._id.toString());

        expect(result.totalVotes).toBe(3);
        expect(result.totalUsers).toBe(3);
        expect(result.results[0].option).toBe("A");
        expect(result.results[0].count).toBe(2);
        expect(result.results[0].users.map((u) => u.username).sort()).toEqual(["Alice", "Bob"]);
        expect(result.results[0].users.map((u) => u.userId).sort()).toEqual(
            [alice._id.toString(), bob._id.toString()].sort()
        );
        expect(result.results[1].option).toBe("B");
        expect(result.results[1].count).toBe(1);
    });

    it("throws NotFoundError when question not found", async () => {
        await expect(
            getQuestionResults(new Types.ObjectId().toString(), new Types.ObjectId().toString())
        ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when question belongs to another group", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const otherGroup = await makeGroup({ admin: user._id });
        const q = await makeQuestion({ groupId: otherGroup._id });

        await expect(getQuestionResults(group._id.toString(), q._id.toString())).rejects.toThrow(
            NotFoundError
        );
    });

    it("handles array responses (multi-select)", async () => {
        const user = await makeUser({ username: "Alice" });
        const group = await makeGroup({
            admin: user._id,
            members: [{ user: user._id, name: "Alice" }],
        });
        const q = await makeQuestion({
            groupId: group._id,
            multiSelect: true,
            options: ["A", "B"],
        });
        q.answers.push(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            { user: user._id, response: ["A", "B"], time: new Date() } as any
        );
        await q.save();

        const result = await getQuestionResults(group._id.toString(), q._id.toString());

        expect(result.totalVotes).toBe(1);
        expect(result.results).toHaveLength(2);
    });

    // These exist on every plain object, so counting in one breaks on them.
    const WORDS = ["constructor", "__proto__", "toString"];

    it("counts words that every object already has", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await makeQuestion({ groupId: group._id, questionType: QuestionType.Text });
        q.answers.push(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ...WORDS.map((word) => ({ user: user._id, response: [word], time: new Date() }) as any)
        );
        await q.save();

        const { results } = await getQuestionResults(group._id.toString(), q._id.toString());

        expect(results.map(({ option, count }) => [option, count])).toEqual(
            WORDS.map((word) => [word, 1])
        );
        expect(Object.prototype).not.toHaveProperty("count");
    });

    it("counts words that every object already has in a pairing", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q = await Question.create({
            groupId: group._id,
            questionType: QuestionType.Pairing,
            question: "Match",
            active: true,
            pairing: {
                keySource: PairingKeySource.Custom,
                mode: PairingMode.Open,
                keys: WORDS,
                values: WORDS,
            },
        });
        // As it arrives: a literal { __proto__: … } would set the prototype instead.
        const response = JSON.parse(
            '{"constructor":"toString","__proto__":"constructor","toString":"__proto__"}'
        );
        const ids = [group._id, q._id].map(String) as [string, string];
        await voteOnQuestion(...ids, user._id.toString(), response);

        const { pairingResults } = await getQuestionResults(...ids);

        expect(pairingResults?.map(({ key, topValue }) => [key, topValue])).toEqual([
            ["constructor", "toString"],
            ["__proto__", "constructor"],
            ["toString", "__proto__"],
        ]);
        expect(Object.prototype).not.toHaveProperty("count");
    });

    it("returns pairing results for pairing questions", async () => {
        const u1 = await makeUser({ username: "User1" });
        const u2 = await makeUser({ username: "User2" });
        const group = await makeGroup({
            admin: u1._id,
            members: [
                { user: u1._id, name: "User1" },
                { user: u2._id, name: "User2" },
            ],
        });
        const q = await makeQuestion({
            groupId: group._id,
            questionType: QuestionType.Pairing,
        });
        q.pairing = {
            keySource: PairingKeySource.Custom,
            mode: PairingMode.Exclusive,
            keys: ["Alice", "Bob"],
            values: ["Funny", "Smart"],
        };
        q.answers.push(
            {
                user: u1._id,
                response: { Alice: "Funny", Bob: "Smart" },
                time: new Date(),
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any,
            {
                user: u2._id,
                response: { Alice: "Smart", Bob: "Funny" },
                time: new Date(),
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any
        );
        await q.save();

        const result = await getQuestionResults(group._id.toString(), q._id.toString());

        expect(result.pairingResults).toBeDefined();
        expect(result.pairingResults).toHaveLength(2);
        expect(result.results).toEqual([]);

        const aliceResult = result.pairingResults!.find((r) => r.key === "Alice")!;
        expect(aliceResult.valueCounts).toHaveLength(2);
        expect(aliceResult.valueCounts[0].count).toBe(1);
        expect(
            aliceResult.valueCounts.flatMap((vc) => vc.users.map((u) => u.userId)).sort()
        ).toEqual([u1._id.toString(), u2._id.toString()].sort());
    });
});

describe("activateSmartQuestions", () => {
    it("deactivates currently active questions first", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const active = await makeQuestion({ groupId: group._id, active: true, used: true });

        await activateSmartQuestions(group._id);

        const reloaded = await Question.findById(active._id);
        expect(reloaded?.active).toBe(false);
    });

    /** A group with questions waiting: "own 1" and "pack 1" are the oldest of their kind. */
    async function waiting(own: number, fromPacks: number, questionCount?: number) {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        if (questionCount) {
            group.features.questions.settings.questionCount = questionCount;
            await group.save();
        }
        const make = (kind: string, count: number, submittedBy?: Types.ObjectId) =>
            // The newest is saved first, so the order can only come from the date.
            Promise.all(
                Array.from({ length: count }, (_, i) => count - i).map((n) =>
                    makeQuestion({
                        groupId: group._id,
                        question: `${kind} ${n}`,
                        submittedBy,
                        createdAt: new Date(2026, 0, n),
                    })
                )
            );
        await make("pack", fromPacks);
        await make("own", own, user._id);
        return group._id;
    }

    const texts = (questions: { question: string }[]) => questions.map((q) => q.question);

    it("opens one question a day unless the group wants more", async () => {
        const groupId = await waiting(2, 2);

        expect(texts(await activateSmartQuestions(groupId))).toEqual(["own 1"]);

        const active = await Question.find({ groupId, active: true });
        expect(texts(active)).toEqual(["own 1"]);
        expect(active[0].used).toBe(true);
    });

    it("goes on with the next one each day, and to the packs after the last own one", async () => {
        const groupId = await waiting(2, 2);

        const days = [];
        for (let day = 0; day < 5; day++) days.push(texts(await activateSmartQuestions(groupId)));

        expect(days).toEqual([["own 1"], ["own 2"], ["pack 1"], ["pack 2"], []]);
    });

    it.each<[count: number, own: number, fromPacks: number, expected: string[]]>([
        [2, 3, 3, ["own 1", "own 2"]],
        [2, 1, 3, ["own 1", "pack 1"]],
        [3, 1, 3, ["own 1", "pack 1", "pack 2"]],
        [3, 0, 3, ["pack 1", "pack 2", "pack 3"]],
        [3, 1, 1, ["own 1", "pack 1"]],
        [3, 1, 0, ["own 1"]],
    ])(
        "%i a day, with %i own and %i from packs waiting",
        async (questionCount, own, fromPacks, expected) => {
            const groupId = await waiting(own, fromPacks, questionCount);

            expect(texts(await activateSmartQuestions(groupId))).toEqual(expected);
        }
    );

    it("returns empty array when no questions available", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });

        const result = await activateSmartQuestions(group._id);

        expect(result).toHaveLength(0);
    });
});

describe("deactivateCurrentQuestions", () => {
    it("sets active=false on all active questions for group", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });
        const q1 = await makeQuestion({ groupId: group._id, active: true });
        const q2 = await makeQuestion({ groupId: group._id, active: true });

        await deactivateCurrentQuestions(group._id);

        const r1 = await Question.findById(q1._id);
        const r2 = await Question.findById(q2._id);
        expect(r1?.active).toBe(false);
        expect(r2?.active).toBe(false);
    });

    it("does nothing when no active questions", async () => {
        const user = await makeUser();
        const group = await makeGroup({ admin: user._id });

        await expect(deactivateCurrentQuestions(group._id)).resolves.toBeUndefined();
    });
});

describe("parseVoteResponse", () => {
    it("accepts a string", () => {
        expect(parseVoteResponse("hello")).toEqual(["hello"]);
    });

    it("accepts an array of strings", () => {
        expect(parseVoteResponse(["a", "b"])).toEqual(["a", "b"]);
    });

    it("trims values and drops empty strings", () => {
        expect(parseVoteResponse(["  a  ", " ", "\n", "b"])).toEqual(["a", "b"]);
    });

    it("throws ValidationError when response is not a string or string[]", () => {
        expect(() => parseVoteResponse({})).toThrow(ValidationError);
        expect(() => parseVoteResponse([1 as unknown as string])).toThrow(ValidationError);
    });

    it("throws ValidationError when response is empty", () => {
        expect(() => parseVoteResponse([])).toThrow(ValidationError);
        expect(() => parseVoteResponse(["  "])).toThrow(ValidationError);
    });

    it("accepts pairing Record for pairing question type", () => {
        const result = parseVoteResponse({ Alice: "Funny", Bob: "Smart" }, QuestionType.Pairing);
        expect(result).toEqual({ Alice: "Funny", Bob: "Smart" });
    });

    it("throws ValidationError for pairing with non-object response", () => {
        expect(() => parseVoteResponse("hello", QuestionType.Pairing)).toThrow(ValidationError);
    });

    it("throws ValidationError for pairing with empty object", () => {
        expect(() => parseVoteResponse({}, QuestionType.Pairing)).toThrow(ValidationError);
    });
});
