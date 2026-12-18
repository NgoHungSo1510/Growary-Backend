import { QuizEvent, QuizTopic, QuizQuestion } from '../models';

interface MongoIndexDescriptor {
    name?: string;
    unique?: boolean;
    partialFilterExpression?: Record<string, unknown>;
}

const LEGACY_WEEKLY_INDEX_NAME = 'isWeekly_1_weekStart_1';

/**
 * Ensures Quiz v3.2 database indexes are up to date, upgrading any legacy
 * non-unique `isWeekly_1_weekStart_1` index before syncing model indexes.
 * Non-blocking: logs errors cleanly instead of crashing server startup.
 *
 * @returns Resolves when index inspection and sync finish
 */
export async function ensureQuizV32Indexes(): Promise<void> {
    if (
        !QuizEvent?.collection ||
        typeof QuizEvent.collection.indexes !== 'function' ||
        typeof QuizEvent.collection.dropIndex !== 'function' ||
        typeof QuizEvent.syncIndexes !== 'function' ||
        typeof QuizTopic?.syncIndexes !== 'function' ||
        typeof QuizQuestion?.syncIndexes !== 'function'
    ) {
        return;
    }

    try {
        let indexes: MongoIndexDescriptor[] = [];
        try {
            indexes = (await QuizEvent.collection.indexes()) as MongoIndexDescriptor[];
        } catch (inspectErr: unknown) {
            const mongoCode = (inspectErr as { code?: number })?.code;
            if (mongoCode !== 26) {
                throw inspectErr;
            }
        }

        const existingWeeklyIdx = indexes.find((idx) => idx.name === LEGACY_WEEKLY_INDEX_NAME);
        if (
            existingWeeklyIdx &&
            (existingWeeklyIdx.unique !== true || !existingWeeklyIdx.partialFilterExpression)
        ) {
            await QuizEvent.collection.dropIndex(LEGACY_WEEKLY_INDEX_NAME);
            console.log(`🧹 [QuizIndexes] Dropped legacy index ${LEGACY_WEEKLY_INDEX_NAME}`);
        }

        await Promise.all([
            QuizEvent.syncIndexes(),
            QuizTopic.syncIndexes(),
            QuizQuestion.syncIndexes(),
        ]);
    } catch (error) {
        console.error('⚠️ [QuizIndexes] Non-blocking quiz index sync failed:', error);
    }
}
