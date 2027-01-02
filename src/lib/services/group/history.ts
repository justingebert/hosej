import { Types, type PipelineStage } from "mongoose";
import Jukebox from "@/db/models/Jukebox";
import Photobooth from "@/db/models/Photobooth";
import Question from "@/db/models/Question";
import Rally from "@/db/models/Rally";
import { generateSignedUrl } from "@/lib/integrations/storage";
import type { HistoryEntry } from "@/types/models/history";
import type { QuestionType } from "@/types/models/question";
import { RallyStatus } from "@/types/models/rally";
import { isUserInGroup } from "./group";

const SIGNED_URL_TTL_SECONDS = 60 * 60;
const PHOTOBOOTH_TITLE = "Photobooth";

export type HistoryKind = QuestionType | "rally" | "photobooth" | "jukebox";

type Row = Pick<HistoryEntry, "type" | "title" | "date"> & {
    _id: Types.ObjectId;
    submissions?: { _id: Types.ObjectId; imageKey: string; votes: number }[];
    photos?: { _id: Types.ObjectId; backKey: string }[];
};

/** Past questions, finished Rallies, Photobooths and Jukeboxes in one list, newest first. */
export async function getHistoryEntries(
    userId: string,
    groupId: string,
    {
        limit,
        offset,
        search,
        kinds = [],
        writtenBy = [],
        photobooth = false,
        jukebox = false,
    }: {
        limit: number;
        offset: number;
        search?: string;
        /** Empty: all of them. */
        kinds?: HistoryKind[];
        /** Only questions: nobody sees who wrote a Rally, and for many it isn't known. */
        writtenBy?: string[];
        /** Whether the app can show Photobooths. */
        photobooth?: boolean;
        /** Whether it can show an old Jukebox. */
        jukebox?: boolean;
    },
    now = new Date()
): Promise<HistoryEntry[]> {
    await isUserInGroup(userId, groupId);

    const group = new Types.ObjectId(groupId);
    const text = search && {
        $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        $options: "i",
    };
    const questionTypes = kinds.filter(
        (kind) => kind !== "rally" && kind !== "photobooth" && kind !== "jukebox"
    );
    const withQuestions = kinds.length === 0 || questionTypes.length > 0;
    const withRallies = (kinds.length === 0 || kinds.includes("rally")) && writtenBy.length === 0;
    const withPhotobooths =
        photobooth &&
        (kinds.length === 0 || kinds.includes("photobooth")) &&
        writtenBy.length === 0 &&
        (!search || PHOTOBOOTH_TITLE.toLowerCase().includes(search.toLowerCase()));

    const withJukeboxes =
        jukebox && (kinds.length === 0 || kinds.includes("jukebox")) && writtenBy.length === 0;

    const questions: PipelineStage.Match["$match"] = {
        groupId: group,
        used: true,
        active: false,
        ...(text && { question: text }),
        ...(questionTypes.length > 0 && { questionType: { $in: questionTypes } }),
        ...(writtenBy.length > 0 && {
            submittedBy: { $in: writtenBy.map((id) => new Types.ObjectId(id)) },
        }),
    };
    const rallies: PipelineStage.Match["$match"] = {
        groupId: group,
        status: RallyStatus.Completed,
        // Without photos there is nothing to look back at.
        "submissions.0": { $exists: true },
        ...(text && { task: text }),
    };
    const photobooths: PipelineStage.Match["$match"] = {
        groupId: group,
        closesAt: { $lte: now },
        "photos.0": { $exists: true },
    };

    const jukeboxes: PipelineStage.Match["$match"] = {
        groupId: group,
        active: false,
        "songs.0": { $exists: true },
        ...(text && { title: text }),
    };

    const rows = await Question.aggregate<Row>([
        { $match: withQuestions ? questions : { _id: null } },
        {
            $project: {
                type: "question",
                title: "$question",
                date: { $ifNull: ["$usedAt", "$createdAt"] },
            },
        },
        ...(withRallies
            ? [
                  {
                      $unionWith: {
                          coll: Rally.collection.name,
                          pipeline: [
                              { $match: rallies },
                              {
                                  $project: {
                                      type: "rally",
                                      title: "$task",
                                      date: "$votingEnd",
                                      submissions: {
                                          $map: {
                                              input: "$submissions",
                                              in: {
                                                  _id: "$$this._id",
                                                  imageKey: "$$this.imageKey",
                                                  votes: { $size: "$$this.votes" },
                                              },
                                          },
                                      },
                                  },
                              },
                          ],
                      },
                  },
              ]
            : []),
        ...(withPhotobooths
            ? [
                  {
                      $unionWith: {
                          coll: Photobooth.collection.name,
                          pipeline: [
                              { $match: photobooths },
                              {
                                  $project: {
                                      type: "photobooth",
                                      title: PHOTOBOOTH_TITLE,
                                      date: "$startedAt",
                                      photos: { $slice: ["$photos", 3] },
                                  },
                              },
                          ],
                      },
                  },
              ]
            : []),
        ...(withJukeboxes
            ? [
                  {
                      $unionWith: {
                          coll: Jukebox.collection.name,
                          pipeline: [
                              { $match: jukeboxes },
                              {
                                  $project: {
                                      type: "jukebox",
                                      title: { $ifNull: ["$title", "Jukebox"] },
                                      date: "$createdAt",
                                  },
                              },
                          ],
                      },
                  },
              ]
            : []),
        // The id keeps the order the same from page to page.
        { $sort: { date: -1, _id: -1 } },
        { $skip: offset },
        { $limit: limit },
    ]);

    return Promise.all(
        rows.map(async ({ _id, submissions, photos, ...row }) => {
            const entry = { ...row, _id: _id.toString() };
            if (photos) {
                return {
                    ...entry,
                    photos: await Promise.all(photos.map((p) => withUrl(p._id, p.backKey))),
                };
            }
            if (!submissions) return entry;

            const best = submissions.reduce((a, b) => (b.votes > a.votes ? b : a));
            return { ...entry, photo: await withUrl(best._id, best.imageKey) };
        })
    );
}

async function withUrl(_id: Types.ObjectId, key: string) {
    const { url } = await generateSignedUrl(key, SIGNED_URL_TTL_SECONDS);
    return { _id: _id.toString(), url };
}
