import Question from "@/db/models/Question";
import Group from "@/db/models/Group";
import User from "@/db/models/User";
import { Types } from "mongoose";
import { NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import { generateSignedUrl } from "@/lib/integrations/storage";
import { cleanText } from "@/lib/utils/cleanText";
import { assertImageKeyInFolder } from "@/lib/utils/imageKey";
import { resolveAvatarUrl } from "@/lib/services/user/user";
import { CREATED_QUESTION_POINTS, VOTED_QUESTION_POINTS } from "@/lib/utils/POINT_CONFIG";
import { createChatForEntity } from "@/lib/services/chat";
import { addPointsToMember } from "@/lib/services/group";
import { clearActivityForEntities, recordActivity } from "@/lib/services/activity";
import { ActivityFeature, ActivityType } from "@/types/models/activityEvent";
import { EntityModel } from "@/types/models/chat";
import type {
    IAnswer,
    IPairingConfig,
    IPairingResult,
    IQuestion,
    IResult,
    QuestionDocument,
    UserRating,
} from "@/types/models/question";
import { PairingKeySource, PairingMode, QuestionType } from "@/types/models/question";
import type { IUser } from "@/types/models/user";

const MAX_TEXT_ANSWER_LENGTH = 5000;

// ─── Helpers (not exported) ─────────────────────────────────────────────────

async function populateFromMembers(question: QuestionDocument): Promise<QuestionDocument> {
    const isUsers = question.questionType === QuestionType.Users;
    const isPairingMembers =
        question.questionType === QuestionType.Pairing &&
        question.pairing?.keySource === PairingKeySource.Members;

    if (!isUsers && !isPairingMembers) {
        return question;
    }

    const group = await Group.findById(question.groupId).orFail();
    const memberNames = group.members.map((member) => member.name);

    if (isUsers) {
        question.options = memberNames;
    }
    if (isPairingMembers && question.pairing) {
        question.pairing.keys = memberNames;
    }

    return question;
}

async function activateQuestion(question: QuestionDocument): Promise<void> {
    await populateFromMembers(question);
    question.active = true;
    question.used = true;
    question.usedAt = new Date();
    await question.save();
}

async function resolveSignedImageOptions(options: unknown[]): Promise<unknown[]> {
    return Promise.all(
        options.map(async (option: unknown) => {
            if (typeof option !== "object" || option === null || !("key" in option)) {
                throw new ValidationError("Option is missing a key");
            }

            const { key } = option as { key: unknown };
            if (typeof key !== "string" || key.length === 0) {
                throw new ValidationError("Option key is empty");
            }

            return await generateSignedUrl(key, 60);
        })
    );
}

function assertImageOptionsInGroup(options: unknown[], groupId: string): void {
    for (const option of options) {
        assertImageKeyInFolder((option as { key?: unknown } | null)?.key, groupId);
    }
}

function getUserRating(rating: IQuestion["rating"], userId: string): UserRating {
    if (rating.good.some((id) => id.toString() === userId)) return "good";
    if (rating.ok.some((id) => id.toString() === userId)) return "ok";
    if (rating.bad.some((id) => id.toString() === userId)) return "bad";
    return null;
}

function canAddOptions(
    question: Pick<IQuestion, "questionType" | "active" | "allowNewOptions" | "options">
): boolean {
    return (
        question.questionType === QuestionType.Custom &&
        question.active &&
        (question.allowNewOptions ?? (question.options?.length ?? 0) > 2)
    );
}

/** What a vote for each option looks like: its text without outer spaces, or a picture's key. */
function optionValues(options: unknown[] = []): unknown[] {
    return options.map((option) =>
        typeof option === "string" ? option.trim() : (option as { key?: unknown } | null)?.key
    );
}

/** The option that looks the same, whatever the case. Old ones may not be strings. */
function findSameOption(options: unknown[] = [], wanted: string): string | undefined {
    return options
        .filter((option) => typeof option === "string")
        .map((option) => option.trim())
        .find((option) => cleanText(option).toLowerCase() === wanted.toLowerCase());
}

const cleanOptions = (options: string[]) => options.map(cleanText).filter(Boolean);

// ─── Public API ─────────────────────────────────────────────────────────────

export async function createQuestion(
    groupId: string,
    userId: string,
    data: {
        category: string;
        questionType: QuestionType;
        question: string;
        multiSelect?: boolean;
        image?: string;
        options?: unknown[];
        allowNewOptions?: boolean;
        pairing?: IPairingConfig;
    }
): Promise<IQuestion> {
    const { category, questionType, question, multiSelect, image, options, allowNewOptions } = data;
    let { pairing } = data;
    if (!category || !questionType || !question) {
        throw new ValidationError("Missing required fields");
    }

    let finalOptions = options || [];
    // The app always shows these, and only options can be voted for.
    if (questionType === QuestionType.Rating) {
        finalOptions = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
    }

    if (image) assertImageKeyInFolder(image, groupId);
    if (questionType === QuestionType.Image) {
        assertImageOptionsInGroup(finalOptions, groupId);
    } else if (!finalOptions.every((option) => typeof option === "string")) {
        throw new ValidationError("Options must be text");
    }
    if (questionType === QuestionType.Custom) finalOptions = cleanOptions(finalOptions as string[]);

    if (questionType === QuestionType.Pairing) {
        if (!pairing) {
            throw new ValidationError("Pairing questions require a pairing config");
        }
        // Names of members stay as they are: votes are stored by name.
        const ownKeys = pairing.keySource === PairingKeySource.Custom && pairing.keys;
        pairing = {
            ...pairing,
            values: cleanOptions(pairing.values),
            ...(ownKeys && { keys: cleanOptions(ownKeys) }),
        };
        if (pairing.values.length < 2) {
            throw new ValidationError("Pairing questions require at least 2 values");
        }
        if (pairing.keySource === PairingKeySource.Custom) {
            if (!pairing.keys || pairing.keys.length < 2) {
                throw new ValidationError("Custom pairing keys require at least 2 entries");
            }
        }
        if (
            pairing.mode === PairingMode.Exclusive &&
            pairing.keys &&
            pairing.values.length < pairing.keys.length
        ) {
            throw new ValidationError("Exclusive pairing requires at least as many values as keys");
        }
    }

    const newQuestion = new Question({
        groupId,
        category,
        questionType,
        question,
        multiSelect: multiSelect ?? false,
        image: image || "",
        options: finalOptions,
        allowNewOptions: questionType === QuestionType.Custom ? allowNewOptions : undefined,
        pairing,
        submittedBy: userId,
    });
    await newQuestion.save();

    const newChat = await createChatForEntity(groupId, newQuestion._id, EntityModel.Question);
    newQuestion.chat = newChat._id;
    await newQuestion.save();

    const group = await Group.findById(groupId).orFail();
    await addPointsToMember(group, userId, CREATED_QUESTION_POINTS);

    return newQuestion;
}

/**
 * Used internally by addTemplatePackToGroup — no points, no auth, allows templateId.
 */
export async function createQuestionFromTemplate(
    groupId: string | Types.ObjectId,
    category: string,
    questionType: QuestionType,
    question: string,
    image: string,
    options: unknown[] | null | undefined,
    templateId?: Types.ObjectId,
    extra?: {
        multiSelect?: boolean;
        pairing?: IPairingConfig;
    }
): Promise<IQuestion> {
    let finalOptions = options || [];
    if (questionType === QuestionType.Rating && finalOptions.length === 0) {
        finalOptions = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
    }

    const newQuestion = new Question({
        groupId,
        category,
        questionType,
        question,
        multiSelect: extra?.multiSelect ?? false,
        image,
        options: finalOptions,
        submittedBy: null,
        templateId,
        pairing: extra?.pairing,
    });
    await newQuestion.save();

    const newChat = await createChatForEntity(groupId, newQuestion._id, EntityModel.Question);
    newQuestion.chat = newChat._id;
    await newQuestion.save();

    return newQuestion;
}

export async function getActiveQuestions(
    groupId: string,
    userId: string
): Promise<{ questions: Record<string, unknown>[]; completionPercentage: number }> {
    const questions = await Question.find({
        groupId,
        used: true,
        active: true,
    })
        .sort({ createdAt: 1 })
        .lean();
    // The members' own first, as they were picked.
    questions.sort((a, b) => Number(!!b.submittedBy) - Number(!!a.submittedBy));

    if (!questions || questions.length === 0) {
        return { questions: [], completionPercentage: 0 };
    }

    const group = await Group.findById(groupId).orFail();
    const userCount = group.members.length;
    const totalVotes = questions.reduce((acc, q) => acc + (q.answers?.length || 0), 0);
    const completionPercentage = Math.round((totalVotes / (questions.length * userCount)) * 100);

    const questionsWithState = questions.map((q) => ({
        ...q,
        userHasVoted: q.answers?.some((a) => a.user.toString() === userId) ?? false,
        userRating: getUserRating(q.rating, userId),
        canAddOptions: canAddOptions(q),
    }));

    const questionsWithImages = await Promise.all(
        questionsWithState.map(async (question) => {
            if (question.image) {
                const { url } = await generateSignedUrl(question.image);
                question.imageUrl = url;
            }
            if (question.questionType === QuestionType.Image && Array.isArray(question.options)) {
                (question as Record<string, unknown>).options = await resolveSignedImageOptions(
                    question.options as unknown[]
                );
            }
            return question;
        })
    );

    return {
        questions: questionsWithImages,
        completionPercentage,
    };
}

export async function getQuestionById(groupId: string, questionId: string): Promise<IQuestion> {
    const question = await Question.findOne({ groupId, _id: questionId });
    if (!question) throw new NotFoundError("Question not found");

    const questionJson = question.toObject();

    if (questionJson.image) {
        const { url } = await generateSignedUrl(questionJson.image);
        questionJson.imageUrl = url;
    }

    if (questionJson.questionType === QuestionType.Image && Array.isArray(questionJson.options)) {
        questionJson.options = await resolveSignedImageOptions(questionJson.options);
    }

    return questionJson;
}

export async function voteOnQuestion(
    groupId: string,
    questionId: string,
    userId: string,
    rawResponse: unknown,
    newOption?: string
): Promise<{ alreadyVoted: boolean }> {
    // Scoped to the group so a member of one group can't vote on another
    // group's question through their own group's URL.
    const question = await Question.findOne({ _id: questionId, groupId });
    if (!question) throw new NotFoundError("Question not found");
    if (!question.active) throw new ValidationError("Question is no longer active");

    let response = parseVoteResponse(rawResponse, question.questionType);

    const user = await User.findById(userId);
    if (!user) throw new NotFoundError("User not found");

    const hasVoted = question.answers.some((answer) => answer.user.equals(user._id));
    if (hasVoted) {
        return { alreadyVoted: true };
    }

    if (question.questionType === QuestionType.Pairing) {
        const pairingResponse = response as Record<string, string>;
        const validKeys = question.pairing?.keys || [];
        const validValues = question.pairing?.values || [];

        for (const [key, value] of Object.entries(pairingResponse)) {
            if (!validKeys.includes(key)) {
                throw new ValidationError(`Invalid pairing key: ${key}`);
            }
            if (!validValues.includes(value)) {
                throw new ValidationError(`Invalid pairing value: ${value}`);
            }
        }

        if (question.pairing?.mode === PairingMode.Exclusive) {
            const usedValues = Object.values(pairingResponse);
            if (new Set(usedValues).size !== usedValues.length) {
                throw new ValidationError("In exclusive mode, each value can only be used once");
            }
        }
    }

    if (question.questionType !== QuestionType.Pairing) {
        const picked = response as string[];
        if (picked.length > 1 && !question.multiSelect) {
            throw new ValidationError("Only one answer is allowed");
        }
        if (question.questionType === QuestionType.Text) {
            if (picked[0].length > MAX_TEXT_ANSWER_LENGTH) {
                throw new ValidationError("Your answer is too long");
            }
        } else {
            // Results also sign every voted key as a photo URL, so only real options may be stored.
            const values = optionValues(question.options);
            if (!picked.every((answer) => values.includes(answer) || answer === newOption)) {
                throw new ValidationError("Vote must be one of the options");
            }
        }
    }

    let addedOption: string | undefined;
    if (newOption !== undefined) {
        if (!canAddOptions(question)) {
            throw new ValidationError("This question doesn't allow new answers");
        }
        const picked = response as string[];
        if (!picked.includes(newOption)) {
            throw new ValidationError("The new answer must be part of the vote");
        }
        const clean = cleanText(newOption);
        if (!clean) throw new ValidationError("The new answer is empty");
        // Someone was faster: a vote for theirs, in its spelling.
        const same = findSameOption(question.options, clean);
        response = [...new Set(picked.map((r) => (r === newOption ? (same ?? clean) : r)))];
        if (same === undefined) addedOption = clean;
    }

    // Everything in one update, which only matches while what was checked above is
    // still true. So nobody votes twice, and no option is added twice.
    const saved = await Question.findOneAndUpdate(
        {
            _id: questionId,
            groupId,
            active: true,
            "answers.user": { $ne: user._id },
            // Without $eq, Mongoose turns an array into $in.
            ...(addedOption && { options: { $eq: question.options } }),
        },
        {
            $push: {
                answers: { user: user._id, response, time: Date.now() },
                ...(addedOption && {
                    options: addedOption,
                    addedOptions: { user: user._id, option: addedOption },
                }),
            },
        },
        { runValidators: true }
    );
    // Something changed in between: look again, it finds out what.
    if (!saved) return voteOnQuestion(groupId, questionId, userId, rawResponse, newOption);

    const group = await Group.findById(groupId);
    if (!group) throw new NotFoundError("Group not found");
    await addPointsToMember(group, user._id, VOTED_QUESTION_POINTS);

    recordActivity({
        groupId,
        actorUser: userId,
        type: ActivityType.QuestionVoted,
        feature: ActivityFeature.Question,
        entityId: questionId,
    }).catch((err) => console.error("Activity log failed", err));

    return { alreadyVoted: false };
}

export async function rateQuestion(
    groupId: string,
    questionId: string,
    userId: string,
    rating: string
): Promise<{ previousRating: UserRating; newRating: "good" | "ok" | "bad" }> {
    if (!["good", "ok", "bad"].includes(rating)) {
        throw new ValidationError("rating must be one of good | ok | bad");
    }

    const question = await Question.findOne({ _id: questionId, groupId });
    if (!question) throw new NotFoundError("Question not found");

    const userObjectId = new Types.ObjectId(userId);
    const ratingKey = rating as "good" | "ok" | "bad";

    // Find and remove existing rating if any
    const categories = ["good", "ok", "bad"] as const;
    let previousRating: UserRating = null;
    for (const cat of categories) {
        const idx = question.rating[cat].findIndex((id) => id.equals(userObjectId));
        if (idx !== -1) {
            previousRating = cat;
            question.rating[cat].splice(idx, 1);
            break;
        }
    }

    // Add to new category
    question.rating[ratingKey].push(userObjectId);
    await question.save();

    return { previousRating, newRating: ratingKey };
}

export async function getQuestionResults(
    groupId: string,
    questionId: string
): Promise<{
    results: IResult[];
    pairingResults?: IPairingResult[];
    totalVotes: number;
    totalUsers: number;
    questionType: QuestionType;
    multiSelect: boolean;
}> {
    type PopulatedAnswer = Omit<IAnswer, "user"> & {
        user: Pick<IUser, "_id" | "username" | "avatar"> | null;
    };

    const question = await Question.findOne({ _id: questionId, groupId }).populate<{
        answers: PopulatedAnswer[];
    }>({
        path: "answers.user",
        model: User,
        select: "username avatar",
    });

    if (!question) throw new NotFoundError("Question not found");

    const group = await Group.findById(question.groupId).orFail();
    const totalUsers = group.members.length;
    const totalVotes = question.answers.length || 0;

    // Resolve every voting user's avatar once and reuse.
    const avatarUrlByUserId = new Map<string, string | undefined>();
    await Promise.all(
        question.answers.map(async (answer) => {
            const userId = answer.user?._id.toString() ?? "unknown";
            if (avatarUrlByUserId.has(userId)) return;
            const avatarUrl = (await resolveAvatarUrl(answer.user?.avatar)) ?? undefined;
            avatarUrlByUserId.set(userId, avatarUrl);
        })
    );

    const makeResultUser = (user: { userId: string; username: string }) => ({
        userId: user.userId,
        username: user.username,
        avatarUrl: avatarUrlByUserId.get(user.userId),
    });

    // Pairing results
    if (question.questionType === QuestionType.Pairing) {
        const pairingKeys = question.pairing?.keys || [];
        const keyAggregation: Record<
            string,
            Record<string, { count: number; users: { userId: string; username: string }[] }>
        > = Object.create(null);

        for (const key of pairingKeys) {
            keyAggregation[key] = Object.create(null);
        }

        for (const answer of question.answers) {
            const user = {
                userId: answer.user?._id.toString() ?? "unknown",
                username: answer.user?.username ?? "Unknown",
            };
            const response = answer.response as Record<string, string>;

            for (const [key, value] of Object.entries(response)) {
                if (!keyAggregation[key]) continue;
                if (!keyAggregation[key][value]) {
                    keyAggregation[key][value] = { count: 0, users: [] };
                }
                keyAggregation[key][value].count += 1;
                keyAggregation[key][value].users.push(user);
            }
        }

        const pairingResults: IPairingResult[] = pairingKeys.map((key) => {
            const valueCounts = Object.entries(keyAggregation[key] || {})
                .map(([value, detail]) => ({
                    value,
                    count: detail.count,
                    percentage:
                        totalVotes === 0 ? 0 : Math.round((detail.count / totalVotes) * 100),
                    users: detail.users.map(makeResultUser),
                }))
                .sort((a, b) => b.count - a.count);

            return {
                key,
                valueCounts,
                topValue: valueCounts.length > 0 ? valueCounts[0].value : "",
            };
        });

        return {
            results: [],
            pairingResults,
            totalVotes,
            totalUsers,
            questionType: question.questionType,
            multiSelect: question.multiSelect,
        };
    }

    // Standard results
    type VoteDetail = { count: number; users: { userId: string; username: string }[] };
    // No plain {}: answers like "constructor" already exist on it.
    const voteDetails: Record<string, VoteDetail> = Object.create(null);

    for (const answer of question.answers) {
        const user = {
            userId: answer.user?._id.toString() ?? "unknown",
            username: answer.user?.username ?? "Unknown",
        };
        const rawResponses = Array.isArray(answer.response) ? answer.response : [answer.response];

        for (const response of rawResponses) {
            if (typeof response !== "string" || response.length === 0) continue;
            voteDetails[response] = voteDetails[response] || { count: 0, users: [] };
            voteDetails[response].count += 1;
            voteDetails[response].users.push(user);
        }
    }

    const results = await Promise.all(
        Object.entries(voteDetails).map(async ([option, detail]) => {
            const percentage = totalVotes === 0 ? 0 : Math.round((detail.count / totalVotes) * 100);
            let signedOption = option;

            if (question.questionType === QuestionType.Image) {
                const { url } = await generateSignedUrl(option);
                signedOption = url;
            }

            return {
                option: signedOption,
                count: detail.count,
                percentage,
                users: detail.users.map(makeResultUser),
            };
        })
    );

    results.sort((a, b) => b.count - a.count);

    return {
        results,
        totalVotes,
        totalUsers,
        questionType: question.questionType,
        multiSelect: question.multiSelect,
    };
}

// ─── Activation (cron) ──────────────────────────────────────────────────────

export async function deactivateCurrentQuestions(groupId: Types.ObjectId): Promise<void> {
    const currentQuestions = await Question.find({ groupId, active: true });
    for (const question of currentQuestions) {
        question.active = false;
        await question.save();
    }
    if (currentQuestions.length > 0) {
        clearActivityForEntities(currentQuestions.map((q) => q._id)).catch((err) =>
            console.error("Activity cleanup failed", err)
        );
    }
}

/**
 * Ends the day's questions and opens the next ones, as many as the group wants.
 * The members' own questions come first, the oldest first, and packs fill the
 * spots that are left.
 */
export async function activateSmartQuestions(groupId: Types.ObjectId): Promise<IQuestion[]> {
    await deactivateCurrentQuestions(groupId);
    return openNextQuestions(groupId);
}

/** For a member of a group without an open question. Returns how many are open now. */
export async function startQuestions(groupId: string): Promise<number> {
    const open = await Question.countDocuments({ groupId, used: true, active: true });
    return open || (await openNextQuestions(new Types.ObjectId(groupId))).length;
}

async function openNextQuestions(groupId: Types.ObjectId): Promise<IQuestion[]> {
    const group = await Group.findById(groupId).orFail();
    const { questionCount } = group.features.questions.settings;

    const waiting = (submittedBy: null | { $ne: null }) =>
        Question.find({ groupId, submittedBy, used: false, active: false })
            .sort({ createdAt: 1 })
            .limit(questionCount);
    const own = await waiting({ $ne: null });
    const fromPacks = await waiting(null);
    const activatedQuestions = [...own, ...fromPacks].slice(0, questionCount);

    for (const question of activatedQuestions) await activateQuestion(question);

    for (const q of activatedQuestions) {
        recordActivity({
            groupId: groupId.toString(),
            type: ActivityType.QuestionActivated,
            feature: ActivityFeature.Question,
            entityId: q._id.toString(),
        }).catch((err) => console.error("Activity log failed", err));
    }

    return activatedQuestions;
}

// ─── Vote parsing ───────────────────────────────────────────────────────────

export function parseVoteResponse(
    response: unknown,
    questionType?: QuestionType
): string[] | Record<string, string> {
    // Pairing: expect Record<string, string>
    if (questionType === QuestionType.Pairing) {
        if (typeof response !== "object" || response === null || Array.isArray(response)) {
            throw new ValidationError("Pairing response must be an object mapping keys to values");
        }
        const record = response as Record<string, unknown>;
        for (const [key, value] of Object.entries(record)) {
            if (typeof value !== "string" || value.trim().length === 0) {
                throw new ValidationError(`Invalid pairing value for key "${key}"`);
            }
        }
        if (Object.keys(record).length === 0) {
            throw new ValidationError("response is required");
        }
        return record as Record<string, string>;
    }

    // Standard: string | string[]
    const rawResponses =
        typeof response === "string"
            ? [response]
            : Array.isArray(response) && response.every((r) => typeof r === "string")
              ? response
              : null;

    if (!rawResponses) {
        throw new ValidationError("response must be a string or an array of strings");
    }

    const normalized = [...new Set(rawResponses.map((r) => r.trim()))].filter((r) => r.length > 0);
    if (normalized.length === 0) {
        throw new ValidationError("response is required");
    }

    return normalized;
}
