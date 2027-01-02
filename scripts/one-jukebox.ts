/**
 * From several Jukeboxes with names and days of the month to one per group, with a theme and a rhythm.
 * Only shows what it would do, until you add --write. Groups that have a rhythm already are left alone.
 *
 * 1. Back up: npm run db:backup
 * 2. npx tsx --env-file=.env.local scripts/one-jukebox.ts [--write]
 *    Right before the new server goes live: the old one ignores the new settings, and the new one
 *    would save its defaults instead.
 * 3. npx tsx --env-file=.env.local scripts/one-jukebox.ts --packs [--write]
 *    After it is live: the old one would offer the themes as questions.
 * For another database, put its MONGODB_URI in front of the command.
 */
import { readFileSync } from "node:fs";
import mongoose from "mongoose";
import dbConnect from "@/db/dbConnect";
import Group from "@/db/models/Group";
import Jukebox from "@/db/models/Jukebox";
import Pack from "@/db/models/Pack";
import { clearActivityForEntities } from "@/lib/services/activity";
import { createJukeboxPack } from "@/lib/services/question/template";
import { GROUP_LANGUAGES } from "@/types/models/group";

const write = process.argv.includes("--write");

const RECOMMENDED = "Recommended";
const isRecommended = (name?: string) => name?.trim().toLowerCase() === "recommended";

/** The days of the month become a rhythm. Without a day, none ever started by itself. */
function rhythmOf(days: number[]): number | null {
    if (days.length === 0) return null;
    return days.length === 1 ? 30 : 14;
}

/** Of several names, "recommended" stays, otherwise the first. "Jukebox" says nothing. */
function themeOf(names: string[]): string {
    if (names.some(isRecommended)) return RECOMMENDED;
    const name = names[0]?.trim();
    return !name || /^jukebox( \d)?$/i.test(name) ? RECOMMENDED : name;
}

async function moveGroups() {
    // As they are stored, without the defaults of the model.
    const groups = await Group.collection.find().sort({ createdAt: 1 }).toArray();
    for (const { _id, name, features } of groups) {
        const settings = features?.jukebox?.settings ?? {};
        if (settings.everyDays !== undefined) {
            console.warn(`${name}: done before`);
            continue;
        }
        const everyDays = rhythmOf(settings.activationDays ?? [1]);
        const theme = themeOf(settings.concurrent ?? []);

        const running = await Jukebox.find({ groupId: _id, active: true }).sort({ createdAt: -1 });
        const stays =
            running.find(({ title }) => isRecommended(title)) ??
            running.find(({ title }) => title === theme) ??
            running[0];
        const ending = running.filter((jukebox) => jukebox !== stays);

        const rhythm = everyDays === null ? "by hand" : `every ${everyDays} days`;
        console.warn(`${name}: ${rhythm}, "${theme}", goes on: ${stays?.title ?? "none"}`);
        for (const { title, songs } of ending) {
            console.warn(`    ends: ${title}, ${songs.length} songs`);
        }
        if (!write) continue;

        await Jukebox.updateMany(
            { _id: { $in: ending.map((jukebox) => jukebox._id) } },
            { active: false }
        );
        await clearActivityForEntities(ending.map((jukebox) => jukebox._id));
        await Group.collection.updateOne(
            { _id },
            {
                $set: {
                    "features.jukebox.settings.everyDays": everyDays,
                    "features.jukebox.settings.theme": theme,
                    "features.jukebox.settings.packs": [],
                },
            }
        );
    }
    // Only possible when no group has two running. The server would do it at its next start.
    if (write) await Jukebox.createIndexes();
}

async function addPacks() {
    for (const language of GROUP_LANGUAGES) {
        const packId = `jukebox-mixtape-v1-${language}`;
        if (await Pack.exists({ packId })) {
            console.warn(`${packId}: done before`);
            continue;
        }
        const themes = JSON.parse(readFileSync(`data/${language}/jukebox-mixtape.json`, "utf8"));
        console.warn(`${packId}: ${themes.length} themes`);
        if (write) await createJukeboxPack(packId, themes, { name: "Mixtape", tags: [language] });
    }
}

async function main() {
    // Otherwise the dry run would already build the new index.
    mongoose.set("autoIndex", false);
    await dbConnect();
    console.warn(`Database: ${mongoose.connection.host}/${mongoose.connection.name}`);
    await (process.argv.includes("--packs") ? addPacks() : moveGroups());
    console.warn(write ? "Saved" : "Nothing saved");
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
