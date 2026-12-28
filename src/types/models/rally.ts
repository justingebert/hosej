import type { HydratedDocument, Types } from "mongoose";
import type { ToDTO } from "../common";

export const RallyStatus = {
    /** Waiting for its turn, or for its day. */
    Created: "created",
    /** Waiting too. Only Rallies from before 2027 have it. */
    Scheduled: "scheduled",
    Submission: "submission",
    Voting: "voting",
    /** Finished. Stays on the page until the next one starts. */
    Results: "results",
    Completed: "completed",
} as const;

export type RallyStatus = (typeof RallyStatus)[keyof typeof RallyStatus];

export interface IPictureSubmission {
    _id: Types.ObjectId;
    userId: Types.ObjectId;
    username: string;
    imageKey: string;
    votes: {
        user: Types.ObjectId;
        time: Date;
    }[];
}

/**
 * Plain data interface for Rally documents.
 * Does NOT include Mongoose methods like save().
 */
export interface IRally {
    _id: Types.ObjectId;
    groupId: Types.ObjectId;
    task: string;
    status: RallyStatus;
    submissions: IPictureSubmission[];
    startTime: Date | null;
    submissionEnd: Date | null;
    votingEnd: Date | null;
    /** Days for photos. */
    lengthInDays: number;
    /** Starts on this day, whatever else is running. Without it, it waits for its turn. */
    startOn: Date | null;
    /** Empty when nobody wrote it: it comes from a pack or is the group's first. */
    createdBy?: Types.ObjectId;
    /** The task of a pack it was made from. */
    templateId?: Types.ObjectId;
    chat: Types.ObjectId;
    createdAt: Date;
    updatedAt: Date;
}

export type RallyDocument = HydratedDocument<IRally>;

export type RallyDTO = ToDTO<IRally>;
export type PictureSubmissionDTO = ToDTO<IPictureSubmission>;

/** Submission as returned by GET /submissions (imageKey replaced with signed imageUrl) */
export type PictureSubmissionWithUrlDTO = Omit<PictureSubmissionDTO, "imageKey"> & {
    imageUrl: string;
    avatarUrl?: string;
};

/**
 * GET /rally. `next` is what comes after the finished one: `null` while one is
 * running or when nothing is waiting, `startsAt: null` when the group starts by hand.
 */
export type NextRally = { startsAt: Date | null } | null;
