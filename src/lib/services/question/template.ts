import QuestionTemplate from "@/db/models/QuestionTemplate";
import Pack from "@/db/models/Pack";
import RallyTemplate from "@/db/models/RallyTemplate";
import JukeboxTemplate from "@/db/models/JukeboxTemplate";
import Group from "@/db/models/Group";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errorHandling";
import type { QuestionType } from "@/types/models/question";
import { PackType, PackStatus, type IPack } from "@/types/models/pack";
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

// ─── Kinds of packs ─────────────────────────────────────────────────────────

/** Where a group keeps its packs. */
const FEATURE = {
    [PackType.Question]: "questions",
    [PackType.Rally]: "rallies",
    [PackType.Jukebox]: "jukebox",
} as const;

const packsField = (type: PackType) => `features.${FEATURE[type]}.settings.packs`;

const deleteTemplates = {
    [PackType.Question]: (packId: string) => QuestionTemplate.deleteMany({ packId }),
    [PackType.Rally]: (packId: string) => RallyTemplate.deleteMany({ packId }),
    [PackType.Jukebox]: (packId: string) => JukeboxTemplate.deleteMany({ packId }),
};

// ─── Template CRUD ──────────────────────────────────────────────────────────

type PackMeta = { name?: string; description?: string; category?: string; tags?: string[] };

async function assertNewPackId(packId: string): Promise<void> {
    if (!packId || packId.trim() === "") {
        throw new ValidationError("packId is required and cannot be empty");
    }
    const taken =
        (await QuestionTemplate.exists({ packId })) ||
        (await RallyTemplate.exists({ packId })) ||
        (await JukeboxTemplate.exists({ packId }));
    if (taken) {
        throw new ConflictError(`Pack "${packId}" already exists, upload the next version instead`);
    }
}

/** Call it after all templates are in, so that a pack is never offered half empty. */
async function savePack(packId: string, type: PackType, count: number, meta?: PackMeta) {
    await Pack.findOneAndUpdate(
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
            $setOnInsert: { status: PackStatus.Active },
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

export async function createJukeboxPack(
    packId: string,
    themes: { theme: string }[],
    packMeta?: PackMeta
): Promise<{ loaded: number }> {
    if (themes.length === 0) throw new ValidationError("A pack needs at least one theme");
    await assertNewPackId(packId);

    const inserted = await JukeboxTemplate.insertMany(
        themes.map(({ theme }) => ({ packId, theme: theme.trim() }))
    );
    await savePack(packId, PackType.Jukebox, inserted.length, packMeta);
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

export async function addTemplatePackToGroup(
    groupId: string | Types.ObjectId,
    packId: string
): Promise<void> {
    const pack = await Pack.findOne({ packId });
    if (!pack) {
        throw new NotFoundError(`Pack "${packId}" not found`);
    }
    if (pack.status !== PackStatus.Active) {
        throw new ValidationError(`Pack "${packId}" is not active and cannot be added`);
    }

    // Check if pack is already added to this group
    const group = await Group.findById(groupId);
    if (!group) {
        throw new NotFoundError("Group not found");
    }

    const existingPacks = group.features[FEATURE[pack.type]].settings.packs || [];
    if (existingPacks.some((id) => withoutVersion(id) === withoutVersion(packId))) {
        throw new ConflictError(`Pack "${packId}" is already added to this group`);
    }

    // Nothing waits for a Jukebox: its next theme is picked when it starts.
    const themes =
        pack.type === PackType.Jukebox ? await JukeboxTemplate.countDocuments({ packId }) : 0;
    const templates =
        pack.type === PackType.Question ? await QuestionTemplate.find({ packId }) : [];
    const tasks = pack.type === PackType.Rally ? await RallyTemplate.find({ packId }) : [];

    if (templates.length + tasks.length + themes === 0) {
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

export async function getAvailablePacks(): Promise<IPack[]> {
    return Pack.find({ status: PackStatus.Active }).sort({ name: 1 }).lean();
}

export async function getAllPacks(): Promise<IPack[]> {
    return Pack.find().sort({ name: 1 }).lean();
}

export async function getGroupPacks(
    groupId: string,
    type = PackType.Question
): Promise<(IPack & { added: boolean })[]> {
    const group = await Group.findById(groupId);
    if (!group) {
        throw new NotFoundError("Group not found");
    }

    const addedPacks = group.features[FEATURE[type]].settings.packs || [];
    const otherLanguages = GROUP_LANGUAGES.filter((l) => l !== group.language);

    // Active packs that aren't tagged with another language, plus any packs the
    // group already has (even if deprecated/archived or cross-language).
    const visiblePacks = await Pack.find({
        // Question packs from before Rally packs have no type.
        type: type === PackType.Question ? { $in: [PackType.Question, null] } : type,
        $or: [
            {
                status: PackStatus.Active,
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

export async function updatePackStatus(packId: string, status: PackStatus): Promise<IPack> {
    if (!Object.values(PackStatus).includes(status)) {
        throw new ValidationError(`Invalid pack status: ${status}`);
    }

    const updated = await Pack.findOneAndUpdate(
        { packId },
        { $set: { status } },
        { returnDocument: "after" }
    ).lean();

    if (!updated) {
        throw new NotFoundError(`Pack "${packId}" not found`);
    }

    return updated;
}

export async function updatePack(
    packId: string,
    updates: { status?: PackStatus; tags?: string[] }
): Promise<IPack> {
    const set: Record<string, unknown> = {};
    if (updates.status !== undefined) {
        if (!Object.values(PackStatus).includes(updates.status)) {
            throw new ValidationError(`Invalid pack status: ${updates.status}`);
        }
        set.status = updates.status;
    }
    if (updates.tags !== undefined) {
        set.tags = Array.from(new Set(updates.tags.map((t) => t.trim()).filter(Boolean)));
    }

    const updated = await Pack.findOneAndUpdate(
        { packId },
        { $set: set },
        { returnDocument: "after" }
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
    const pack = await Pack.findOne({ packId });
    if (!pack) {
        throw new NotFoundError(`Pack "${packId}" not found`);
    }

    const templateResult = await deleteTemplates[pack.type](packId);

    const field = packsField(pack.type);
    const groupResult = await Group.updateMany({ [field]: packId }, { $pull: { [field]: packId } });

    await Pack.deleteOne({ packId });

    return {
        templatesDeleted: templateResult.deletedCount ?? 0,
        groupsUpdated: groupResult.modifiedCount ?? 0,
    };
}
