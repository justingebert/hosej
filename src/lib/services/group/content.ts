import type { Types } from "mongoose";
import Chat from "@/db/models/Chat";
import Jukebox from "@/db/models/Jukebox";
import Photobooth from "@/db/models/Photobooth";
import Question from "@/db/models/Question";
import Rally from "@/db/models/Rally";

/**
 * Delete everything a group owns. Call it wherever a group is deleted.
 * Note that Chat stores the group in `group`, the others in `groupId`.
 */
export async function deleteGroupContent(groupId: string | Types.ObjectId): Promise<void> {
    await Promise.all([
        Chat.deleteMany({ group: groupId }),
        Jukebox.deleteMany({ groupId }),
        Photobooth.deleteMany({ groupId }),
        Question.deleteMany({ groupId }),
        Rally.deleteMany({ groupId }),
    ]);
}
