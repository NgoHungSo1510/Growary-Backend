import mongoose from 'mongoose';
import type { QuizContestProfileDTO } from '../shared/weeklyRewardPool';
import { QuizQuestion, QuizTopic } from '../models';

/** Candidate question counts per attempt when rolling a diverse weekly quiz profile. */
export const QUIZ_QUESTION_COUNT_CHOICES = [5, 6, 8, 10, 12] as const;

/** Candidate coin rewards per correct answer when rolling a diverse weekly quiz profile. */
export const QUIZ_REWARD_PER_CORRECT_CHOICES = [40, 50, 60, 70, 80, 90, 100] as const;

/** Candidate topic count modes (1 single-topic deep dive or mixed 3/5/7/9 topics). */
export const QUIZ_TOPIC_COUNT_MODES = [1, 3, 5, 7, 9] as const;

/** Optional explicit overrides passed to `rollQuizContestProfile`. */
export interface QuizContestProfileOverrides {
    questionsPerAttempt?: number;
    rewardPerCorrect?: number;
    topicIds?: string[];
}

interface ActiveTopicSummary {
    _id: mongoose.Types.ObjectId | string;
    name: string;
}

const pickRandomItem = <T>(items: ReadonlyArray<T>, rng: () => number): T => {
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
    return items[Math.floor(clamped * items.length)];
};

const shuffleItems = <T>(items: ReadonlyArray<T>, rng: () => number): T[] => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
        const raw = rng();
        const clamped = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
        const j = Math.floor(clamped * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
};

/**
 * Resolves a lookup map of topicId -> topic name in a single batched query.
 * @param topicIds - List of topic IDs (strings or ObjectIds)
 * @returns Map from stringified topicId to topic name
 */
export async function resolveQuizTopicNameMap(
    topicIds: ReadonlyArray<string | mongoose.Types.ObjectId>
): Promise<Map<string, string>> {
    const uniqueIds = Array.from(new Set(topicIds.map((id) => String(id).trim()).filter(Boolean)));
    const nameMap = new Map<string, string>();
    if (uniqueIds.length === 0 || !QuizTopic || typeof QuizTopic.find !== 'function') {
        return nameMap;
    }

    const queryIds = uniqueIds.map((id) =>
        mongoose.Types.ObjectId.isValid(id) ? new mongoose.Types.ObjectId(id) : id
    );
    const docs = await QuizTopic.find({ _id: { $in: queryIds } });
    if (Array.isArray(docs)) {
        for (const doc of docs) {
            nameMap.set(String(doc._id), doc.name);
        }
    }
    return nameMap;
}

/**
 * Rolls a diverse weekly Quiz contest profile: randomized `questionsPerAttempt` (`[5,6,8,10,12]`
 * feasible against active topic question counts), randomized `rewardPerCorrect` (`[40..100]`),
 * and randomized `topicIds` count (`[1,3,5,7,9]` clamped/deduped to eligible active topics).
 * Explicit overrides (`questionsPerAttempt`, `rewardPerCorrect`, non-empty `topicIds`) always win.
 *
 * @param overrides - Optional explicit contest parameter overrides
 * @param rng - Optional deterministic PRNG returning `[0, 1)`
 * @returns Rolled QuizContestProfileDTO with `topicIds` and resolved `topicNames`
 */
export async function rollQuizContestProfile(
    overrides?: Partial<QuizContestProfileOverrides>,
    rng: () => number = Math.random
): Promise<QuizContestProfileDTO> {
    const rawTopics =
        QuizTopic && typeof QuizTopic.find === 'function'
            ? await QuizTopic.find({ isActive: true })
            : [];
    const activeTopics: ActiveTopicSummary[] = Array.isArray(rawTopics) ? rawTopics : [];

    const rawCounts =
        QuizQuestion && typeof QuizQuestion.aggregate === 'function'
            ? await QuizQuestion.aggregate([{ $group: { _id: '$topic', count: { $sum: 1 } } }])
            : [];
    const countRows = Array.isArray(rawCounts)
        ? (rawCounts as Array<{ _id: mongoose.Types.ObjectId | string; count: number }>)
        : [];
    const countMap = new Map<string, number>(countRows.map((row) => [String(row._id), row.count]));

    const maxActiveTopicQuestions = activeTopics.reduce(
        (max, topic) => Math.max(max, countMap.get(String(topic._id)) ?? 0),
        0
    );

    let questionsPerAttempt: number;
    if (
        typeof overrides?.questionsPerAttempt === 'number' &&
        Number.isFinite(overrides.questionsPerAttempt)
    ) {
        questionsPerAttempt = Math.min(20, Math.max(1, Math.round(overrides.questionsPerAttempt)));
    } else {
        const feasibleCounts = QUIZ_QUESTION_COUNT_CHOICES.filter(
            (val) => maxActiveTopicQuestions >= val
        );
        if (feasibleCounts.length > 0) {
            questionsPerAttempt = pickRandomItem(feasibleCounts, rng);
        } else {
            questionsPerAttempt =
                maxActiveTopicQuestions > 0 ? Math.min(20, maxActiveTopicQuestions) : 5;
        }
    }

    const rewardPerCorrect =
        typeof overrides?.rewardPerCorrect === 'number' && Number.isFinite(overrides.rewardPerCorrect)
            ? Math.min(1000, Math.max(1, Math.round(overrides.rewardPerCorrect)))
            : pickRandomItem(QUIZ_REWARD_PER_CORRECT_CHOICES, rng);

    const explicitTopicIds = Array.isArray(overrides?.topicIds)
        ? Array.from(new Set(overrides.topicIds.map((id) => String(id).trim()).filter(Boolean)))
        : [];

    if (explicitTopicIds.length > 0) {
        const activeNameMap = new Map<string, string>(
            activeTopics.map((topic) => [String(topic._id), topic.name])
        );
        const missingIds = explicitTopicIds.filter((id) => !activeNameMap.has(id));
        if (missingIds.length > 0) {
            const extraNames = await resolveQuizTopicNameMap(missingIds);
            for (const [id, name] of extraNames.entries()) activeNameMap.set(id, name);
        }
        return {
            questionsPerAttempt,
            rewardPerCorrect,
            topicIds: explicitTopicIds,
            topicNames: explicitTopicIds.map((id) => activeNameMap.get(id) ?? id),
        };
    }

    const eligibleTopics = activeTopics.filter(
        (topic) => (countMap.get(String(topic._id)) ?? 0) >= questionsPerAttempt
    );
    if (eligibleTopics.length === 0) {
        return {
            questionsPerAttempt,
            rewardPerCorrect,
            topicIds: [],
            topicNames: [],
        };
    }

    const clampedModes = Array.from(
        new Set(
            QUIZ_TOPIC_COUNT_MODES.map((mode) => Math.min(mode, eligibleTopics.length)).filter(
                (mode) => mode > 0
            )
        )
    );
    const chosenTopicCount = pickRandomItem(clampedModes, rng);
    const selectedTopics = shuffleItems(eligibleTopics, rng).slice(0, chosenTopicCount);

    return {
        questionsPerAttempt,
        rewardPerCorrect,
        topicIds: selectedTopics.map((topic) => String(topic._id)),
        topicNames: selectedTopics.map((topic) => topic.name),
    };
}
