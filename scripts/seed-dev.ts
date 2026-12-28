/**
 * Loads the starter packs, which creating a group needs, and the Rally packs into an
 * empty local database.
 * Usage: npm run db:seed
 */
import { readFileSync } from "node:fs";
import mongoose from "mongoose";
import dbConnect from "@/db/dbConnect";
import QuestionPack from "@/db/models/QuestionPack";
import { createRallyPack, createTemplatesFromArray } from "@/lib/services/question/template";
import { GROUP_LANGUAGES } from "@/types/models/group";

const RALLY_PACKS = {
    "camera-roll": { de: "Aus der Galerie", en: "Camera Roll" },
    "photo-evidence": { de: "Beweisfoto", en: "Photo Evidence" },
};

async function main() {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1)[:/]/.test(process.env.MONGODB_URI ?? "")) {
        throw new Error("MONGODB_URI is not a local database");
    }
    await dbConnect();
    for (const language of GROUP_LANGUAGES) {
        const packId = `starterpack-v3-${language}`;
        if (await QuestionPack.exists({ packId })) {
            console.warn(`${packId} is already there`);
            continue;
        }
        const templates = JSON.parse(readFileSync(`data/${language}/starterpack-v3.json`, "utf8"));
        const { loaded, errors } = await createTemplatesFromArray(packId, templates, {
            name: "Starter Pack",
            tags: [language],
        });
        if (errors.length > 0) throw new Error(`${packId}: ${JSON.stringify(errors)}`);
        console.warn(`${packId}: ${loaded} questions`);
    }
    for (const [pack, names] of Object.entries(RALLY_PACKS)) {
        for (const language of GROUP_LANGUAGES) {
            const packId = `rally-${pack}-v1-${language}`;
            if (await QuestionPack.exists({ packId })) {
                console.warn(`${packId} is already there`);
                continue;
            }
            const tasks = JSON.parse(readFileSync(`data/${language}/rally-${pack}.json`, "utf8"));
            const { loaded } = await createRallyPack(packId, tasks, {
                name: names[language],
                tags: [language],
            });
            console.warn(`${packId}: ${loaded} tasks`);
        }
    }
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
