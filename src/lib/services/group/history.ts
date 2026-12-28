import { Types, type PipelineStage } from "mongoose";
import Question from "@/db/models/Question";
import Rally from "@/db/models/Rally";
import { generateSignedUrl } from "@/lib/integrations/storage";
import type { HistoryEntry } from "@/types/models/history";
import type { QuestionType } from "@/types/models/question";
import { RallyStatus } from "@/types/models/rally";
import { isUserInGroup } from "./group";

const SIGNED_URL_TTL_SECONDS = 60 * 60;

export type HistoryKind = QuestionType | "rally";

type Row = Pick<HistoryEntry, "type" | "title" | "date"> & {
    _id: Types.ObjectId;
    submissions?: { _id: Types.ObjectId; imageKey: string; votes: number }[];
};

/** Past questions and finished Rallies in one list, newest first. */
export async function getHistoryEntries(
    userId: string,
    groupId: string,
    {
        limit,
        offset,
        search,
        kinds = [],
        writtenBy = [],
    }: {
        limit: number;
        offset: number;
        search?: string;
        /** Empty: all of them. */
        kinds?: HistoryKind[];
        /** Only questions: nobody sees who wrote a Rally, and for many it isn't known. */
        writtenBy?: string[];
    }
): Promise<HistoryEntry[]> {
    await isUserInGroup(userId, groupId);

    const group = new Types.ObjectId(groupId);
    const text = search && {
        $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        $options: "i",
    };
    const questionTypes = kinds.filter((kind) => kind !== "rally");
    const withQuestions = kinds.length === 0 || questionTypes.length > 0;
    const withRallies = (kinds.length === 0 || kinds.includes("rally")) && writtenBy.length === 0;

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
        // The id keeps the order the same from page to page.
        { $sort: { date: -1, _id: -1 } },
        { $skip: offset },
        { $limit: limit },
    ]);

    return Promise.all(
        rows.map(async ({ _id, submissions, ...row }) => {
            const entry = { ...row, _id: _id.toString() };
            if (!submissions) return entry;

            const best = submissions.reduce((a, b) => (b.votes > a.votes ? b : a));
            const { url } = await generateSignedUrl(best.imageKey, SIGNED_URL_TTL_SECONDS);
            return { ...entry, photo: { _id: best._id.toString(), url } };
        })
    );
}
