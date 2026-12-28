import QuestionTemplate from "@/db/models/QuestionTemplate";
import QuestionPack from "@/db/models/QuestionPack";
import RallyTemplate from "@/db/models/RallyTemplate";
import Group from "@/db/models/Group";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import type { QuestionType } from "@/types/models/question";
import { PackType, QuestionPackStatus, type IQuestionPack } from "@/types/models/questionPack";
import { GROUP_LANGUAGES } from "@/types/models/group";
import { createRally } from "@/lib/services/rally";
import { createQuestionFromTemplate } from "./question";
import { validateTemplates } from "./validateTemplateQuestions";
import type { Types } from "mongoose";

// ─── Re-exports ─────────────────────────────────────────────────────────────

export { validateTemplates, formatValidationErrors } from "./validateTemplateQuestions";
export type { TemplateInput, ValidationResult } from "./validateTemplateQuestions";

// ─── Pack versions ──────────────────────────────────────────────────────────
// A pack never changes once it's uploaded. An improved pack is uploaded as the
// next version under the same name: "travel-v1-de" → "travel-v2-de". Groups get
// the latest version when they add a pack, and stay on it.

const VERSION = /-v(\d+)(?=-|$)/;
const withoutVersion = (packId: string) => packId.replace(VERSION, "");
const versionOf = (packId: string) => Number(packId.match(VERSION)?.[1] ?? 0);

function latestVersions<T extends { packId: string }>(packs: T[]): T[] {
    const latest = new Map<string, T>();
    for (const pack of packs) {
        const key = withoutVersion(pack.packId);
        const current = latest.get(key);
        if (!current || versionOf(pack.packId) > versionOf(current.packId)) latest.set(key, pack);
    }
    return [...latest.values()];
}

/** Takes the id of any version of a pack and returns the id of the latest active one. */
export async function getLatestPackId(packId: string): Promise<string> {
    const active = await getAvailablePacks();
    const latest = latestVersions(active).find(
        (pack) => withoutVersion(pack.packId) === withoutVersion(packId)
    );
    if (!latest) throw new NotFoundError(`No active version of pack "${packId}" found`);
    return latest.packId;
}

// ─── Template CRUD ──────────────────────────────────────────────────────────

type PackMeta = { name?: string; description?: string; category?: string; tags?: string[] };

async function assertNewPackId(packId: string): Promise<void> {
    if (!packId || packId.trim() === "") {
        throw new ValidationError("packId is required and cannot be empty");
    }
    const taken =
        (await QuestionTemplate.exists({ packId })) || (await RallyTemplate.exists({ packId }));
    if (taken) {
        throw new ConflictError(`Pack "${packId}" already exists, upload the next version instead`);
    }
}

/** Call it after all templates are in, so that a pack is never offered half empty. */
async function savePack(packId: string, type: PackType, count: number, meta?: PackMeta) {
    await QuestionPack.findOneAndUpdate(
        { packId },
        {
            $set: {
                packId,
                type,
                name: meta?.name || packId,
                description: meta?.description || "",
                category: meta?.category || "",
                tags: meta?.tags ?? [],
                questionCount: count,
            },
            $setOnInsert: { status: QuestionPackStatus.Active },
        },
        { upsert: true }
    );
}

export async function createRallyPack(
    packId: string,
    tasks: { task: string; lengthInDays: number }[],
    packMeta?: PackMeta
): Promise<{ loaded: number }> {
    if (tasks.length === 0) throw new ValidationError("A pack needs at least one task");
    await assertNewPackId(packId);

    const inserted = await RallyTemplate.insertMany(
        tasks.map(({ task, lengthInDays }) => ({ packId, task: task.trim(), lengthInDays }))
    );
    await savePack(packId, PackType.Rally, inserted.length, packMeta);
    return { loaded: inserted.length };
}

export async function createTemplatesFromArray(
    packId: string,
    templates: {
        category: string;
        questionType: string;
        question: string;
        multiSelect?: boolean;
        options?: unknown[];
        pairing?: {
            keySource: string;
            mode: string;
            keys?: string[];
            values: string[];
        };
    }[],
    packMeta?: PackMeta
): Promise<{
    loaded: number;
    errors: { index: number; field: string; message: string }[];
}> {
    if (!packId || packId.trim() === "") {
        throw new ValidationError("packId is required and cannot be empty");
    }

    const validationResult = validateTemplates(templates);

    if (!validationResult.valid) {
        return {
            loaded: 0,
            errors: validationResult.errors,
        };
    }

    await assertNewPackId(packId);

    // Build all documents upfront, then insert atomically
    const docs = templates.map((t) => ({
        packId,
        category: t.category.trim(),
        questionType: t.questionType as QuestionType,
        question: t.question.trim(),
        multiSelect: t.multiSelect ?? false,
        options: t.options || [],
        ...(t.pairing && { pairing: t.pairing }),
    }));

    const inserted = await QuestionTemplate.insertMany(docs);

    await savePack(packId, PackType.Question, inserted.length, packMeta);

    return { loaded: inserted.length, errors: [] };
}

const packsField = (type: PackType) =>
    `features.${type === PackType.Rally ? "rallies" : "questions"}.settings.packs`;

export async function addTemplatePackToGroup(
    groupId: string | Types.ObjectId,
    packId: string
): Promise<void> {
    const pack = await QuestionPack.findOne({ packId });
    if (!pack) {
        throw new NotFoundError(`Pack "${packId}" not found`);
    }
    if (pack.status !== QuestionPackStatus.Active) {
        throw new ValidationError(`Pack "${packId}" is not active and cannot be added`);
    }

    // Check if pack is already added to this group
    const group = await Group.findById(groupId);
    if (!group) {
        throw new NotFoundError("Group not found");
    }

    const isRally = pack.type === PackType.Rally;
    const { questions, rallies } = group.features;
    const existingPacks = (isRally ? rallies : questions).settings.packs || [];
    if (existingPacks.some((id) => withoutVersion(id) === withoutVersion(packId))) {
        throw new ConflictError(`Pack "${packId}" is already added to this group`);
    }

    const templates = isRally ? [] : await QuestionTemplate.find({ packId });
    const tasks = isRally ? await RallyTemplate.find({ packId }) : [];

    if (templates.length + tasks.length === 0) {
        throw new NotFoundError(`No templates found for pack "${packId}"`);
    }

    // Mark the pack *before* creating its questions, not after. There's no
    // transaction here (nothing in this codebase uses one, and the test suite
    // runs on a standalone mongodb-memory-server, where they'd throw), so a
    // throw mid-loop has to fail in the recoverable direction: this way the
    // retry is refused by the already-added check above and the pool is merely
    // short, instead of the loop running twice and permanently duplicating
    // every question in the pack — which nothing can undo, as there is no
    // remove-pack endpoint.
    await Group.findByIdAndUpdate(groupId, {
        $push: { [packsField(pack.type)]: packId },
    });

    for (const { _id, task, lengthInDays } of tasks) {
        await createRally(groupId, { task, lengthInDays, templateId: _id });
    }

    for (const template of templates) {
        await createQuestionFromTemplate(
            groupId,
            template.category,
            template.questionType,
            template.question,
            "",
            template.options,
            template._id,
            {
                multiSelect: template.multiSelect,
                pairing: template.pairing,
            }
        );
    }
}

// ─── Pack queries ───────────────────────────────────────────────────────────

export async function getAvailablePacks(): Promise<IQuestionPack[]> {
    return QuestionPack.find({ status: QuestionPackStatus.Active }).sort({ name: 1 }).lean();
}

export async function getAllPacks(): Promise<IQuestionPack[]> {
    return QuestionPack.find().sort({ name: 1 }).lean();
}

export async function getGroupPacks(
    groupId: string,
    type = PackType.Question
): Promise<(IQuestionPack & { added: boolean })[]> {
    const group = await Group.findById(groupId);
    if (!group) {
        throw new NotFoundError("Group not found");
    }

    const { questions, rallies } = group.features;
    const isRally = type === PackType.Rally;
    const addedPacks = (isRally ? rallies : questions).settings.packs || [];
    const otherLanguages = GROUP_LANGUAGES.filter((l) => l !== group.language);

    // Active packs that aren't tagged with another language, plus any packs the
    // group already has (even if deprecated/archived or cross-language).
    const visiblePacks = await QuestionPack.find({
        type: isRally ? PackType.Rally : { $ne: PackType.Rally },
        $or: [
            {
                status: QuestionPackStatus.Active,
                tags: { $nin: otherLanguages },
            },
            { packId: { $in: addedPacks } },
        ],
    })
        .sort({ name: 1 })
        .lean();

    const added = visiblePacks.filter((pack) => addedPacks.includes(pack.packId));
    const addedNames = new Set(addedPacks.map(withoutVersion));
    const addable = latestVersions(
        visiblePacks.filter((pack) => !addedNames.has(withoutVersion(pack.packId)))
    );

    return visiblePacks
        .filter((pack) => added.includes(pack) || addable.includes(pack))
        .map((pack) => ({ ...pack, added: added.includes(pack) }));
}

// ─── Pack lifecycle ─────────────────────────────────────────────────────────

export async function updatePackStatus(
    packId: string,
    status: QuestionPackStatus
): Promise<IQuestionPack> {
    if (!Object.values(QuestionPackStatus).includes(status)) {
        throw new ValidationError(`Invalid pack status: ${status}`);
    }

    const updated = await QuestionPack.findOneAndUpdate(
        { packId },
        { $set: { status } },
        { new: true }
    ).lean();

    if (!updated) {
        throw new NotFoundError(`Pack "${packId}" not found`);
    }

    return updated;
}

export async function updatePack(
    packId: string,
    updates: { status?: QuestionPackStatus; tags?: string[] }
): Promise<IQuestionPack> {
    const set: Record<string, unknown> = {};
    if (updates.status !== undefined) {
        if (!Object.values(QuestionPackStatus).includes(updates.status)) {
            throw new ValidationError(`Invalid pack status: ${updates.status}`);
        }
        set.status = updates.status;
    }
    if (updates.tags !== undefined) {
        set.tags = Array.from(new Set(updates.tags.map((t) => t.trim()).filter(Boolean)));
    }

    const updated = await QuestionPack.findOneAndUpdate(
        { packId },
        { $set: set },
        { new: true }
    ).lean();

    if (!updated) {
        throw new NotFoundError(`Pack "${packId}" not found`);
    }

    return updated;
}

/**
 * Hard-delete a pack and its templates, and remove the pack reference from all groups.
 * Waiting Rallies from the pack stay too.
 * Historical Question.templateId values are left dangling by design — they stay as
 * metadata on past questions but no longer resolve to a template.
 */
export async function deletePack(packId: string): Promise<{
    templatesDeleted: number;
    groupsUpdated: number;
}> {
    const pack = await QuestionPack.findOne({ packId });
    if (!pack) {
        throw new NotFoundError(`Pack "${packId}" not found`);
    }

    const templates = { packId };
    const templateResult =
        pack.type === PackType.Rally
            ? await RallyTemplate.deleteMany(templates)
            : await QuestionTemplate.deleteMany(templates);

    const field = packsField(pack.type);
    const groupResult = await Group.updateMany({ [field]: packId }, { $pull: { [field]: packId } });

    await QuestionPack.deleteOne({ packId });

    return {
        templatesDeleted: templateResult.deletedCount ?? 0,
        groupsUpdated: groupResult.modifiedCount ?? 0,
    };
}
