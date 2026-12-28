/** One line in a group's history. */
export type HistoryEntry = {
    type: "question" | "rally";
    _id: string;
    /** The question, or the Rally's task. */
    title: string;
    /** The day the question was asked, or the Rally ended. */
    date: Date;
    /** A Rally's photo with the most votes. */
    photo?: { _id: string; url: string };
};
