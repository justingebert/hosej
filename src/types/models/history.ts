/** One line in a group's history. */
export type HistoryEntry = {
    type: "question" | "rally" | "photobooth" | "jukebox";
    _id: string;
    /** The question, the Rally's task, the Jukebox's theme, or "Photobooth". */
    title: string;
    /** The day the question was asked, the Rally ended, or the Photobooth or the Jukebox started. */
    date: Date;
    /** A Rally's photo with the most votes. */
    photo?: { _id: string; url: string };
    /** A Photobooth's first photos. */
    photos?: { _id: string; url: string }[];
};
