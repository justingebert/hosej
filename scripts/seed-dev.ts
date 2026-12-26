/**
 * Loads the starter packs into an empty local database. Creating a group needs them.
 * Usage: npm run db:seed
 */
import { readFileSync } from "node:fs";
import mongoose from "mongoose";
import dbConnect from "@/db/dbConnect";
import QuestionPack from "@/db/models/QuestionPack";
import { createTemplatesFromArray } from "@/lib/services/question/template";
import { GROUP_LANGUAGES } from "@/types/models/group";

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
        });
        if (errors.length > 0) throw new Error(`${packId}: ${JSON.stringify(errors)}`);
        console.warn(`${packId}: ${loaded} questions`);
    }
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
