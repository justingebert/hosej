import type { HydratedDocument, Types } from "mongoose";
import type { ToDTO } from "../common";

export interface IFeatureSeenAt {
    question: Date | null;
    rally: Date | null;
    jukebox: Date | null;
    photobooth: Date | null;
}

export interface IGroupMember {
    user: Types.ObjectId;
    name: string;
    points: number;
    streak: number;
    lastPointDate: Date | null;
    joinedAt: Date;
    lastSeenAt: IFeatureSeenAt;
}

export const GROUP_LANGUAGES = ["de", "en"] as const;
export type GroupLanguage = (typeof GROUP_LANGUAGES)[number];

export interface IGroupJukeboxSettings {
    /** Days from one start to the next. `null`: only by hand. */
    everyDays: number | null;
    /** What a Jukebox is about when the packs have no new theme. */
    theme: string;
    packs: string[];
    /** Do nothing anymore. Older versions of the app still show and send them. */
    concurrent: string[];
    activationDays: number[];
}

// Every group runs every feature — these carry settings only, no on/off flag.
export interface IGroupFeatures {
    questions: {
        settings: {
            /** How many questions open each day. */
            questionCount: number;
            lastQuestionDate: Date | null;
            packs: string[];
        };
    };
    rallies: {
        settings: {
            /** Days from one start to the next. `null`: only by hand. */
            everyDays: number | null;
            packs: string[];
            /** Do nothing anymore. Older versions of the app still show and send them. */
            rallyCount: number;
            rallyGapDays: number;
        };
    };
    jukebox: {
        settings: IGroupJukeboxSettings;
    };
    photobooth: {
        settings: {
            /** From 0, off, to 7, daily. */
            perWeek: number;
        };
    };
}

/**
 * Plain data interface for Group documents.
 * Does NOT include Mongoose methods like save().
 */
export interface IGroup {
    _id: Types.ObjectId;
    name: string;
    admin: Types.ObjectId;
    // Optional: legacy groups generate one lazily on first share.
    inviteCode?: string;
    language: GroupLanguage;
    members: IGroupMember[];
    features: IGroupFeatures;
    /** Secret, and only there when asked for with `select`. `null`: none picked yet. */
    nextPhotoboothAt?: Date | null;
    /** When each part of the daily job last ran. Only there when asked for with `select`. */
    lastDailyRun?: { questions?: Date; jukebox?: Date; rallies?: Date };
    createdAt: Date;
}

/**
 * Instance methods defined on Group documents.
 */
export interface IGroupMethods {
    addPoints(userId: string, points: number): Promise<void>;
}

export type GroupDocument = HydratedDocument<IGroup, IGroupMethods>;

export interface UpdateGroupFeatures {
    questions?: {
        settings?: Partial<IGroupFeatures["questions"]["settings"]>;
    };
    rallies?: {
        settings?: Partial<IGroupFeatures["rallies"]["settings"]>;
    };
    jukebox?: {
        settings?: Partial<IGroupJukeboxSettings>;
    };
    photobooth?: {
        settings?: Partial<IGroupFeatures["photobooth"]["settings"]>;
    };
}

export interface UpdateGroupData {
    name?: string;
    features?: UpdateGroupFeatures;
}

export type GroupMemberDTO = ToDTO<IGroupMember> & {
    avatarUrl?: string;
    lastOnline?: string;
};
export type GroupDTO = Omit<ToDTO<IGroup>, "members"> & { members: GroupMemberDTO[] };

/** API response type for GET /groups/[groupId] — includes computed field */
export type GroupWithAdminDTO = GroupDTO & { userIsAdmin: boolean };

export interface GroupStatsDTO {
    group: IGroup;
    questionsUsedCount: number;
    questionsLeftCount: number;
    questionsByType: { _id: string; count: number }[];
    questionsByUser: { username: string; count: number }[];
    selfCreatedUsedCount: number;
    selfCreatedLeftCount: number;
    packQuestionsUsedCount: number;
    packQuestionsLeftCount: number;
    packs: {
        packId: string;
        name: string;
        total: number;
        used: number;
        left: number;
    }[];
    ralliesCompletedCount: number;
    ralliesCreatedCount: number;
    rallyWins: { username: string; wins: number }[];
    jukeboxSongsCount: number;
    jukeboxAvgRating: number;
    messagesCount: number;
}
