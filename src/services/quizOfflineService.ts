import crypto from 'crypto';
import mongoose from 'mongoose';
import { QuizEvent, QuizTopic, QuizQuestion, QuizAttempt, User } from '../models';
import {
    OfflineQuizPackResponse,
    OfflineQuizTopicBundle,
    OfflineQuizQuestionItem,
    OfflineQuizAttemptSyncPayload,
    QuizTopicDTO,
} from '../shared/quiz';
import { QUIZ_QUESTION_TIME_SEC } from '../constants';
import { scoreAnswer, summarizeAttempt, ScoredAnswer } from '../utils/quizScoring';
import { processLevelUp } from './levelService';
import * as seasonPassHooks from './seasonPassHooks';
import { getActiveQuizEvent, toQuizEventDTO } from './quizEventLifecycleService';
import { getQuizStreakRewardConfig } from './quizStreakConfigService';

export interface QuizCompleteResult {
    attemptId: string;
    score: number;
    totalCorrect: number;
    totalQuestions: number;
    coinsEarned: number;
    xpEarned: number;
    ticketsEarned: number;
    isPerfect: boolean;
    streakMax: number;
}

interface SampledQuestionDoc {
    _id: mongoose.Types.ObjectId;
    question: string;
    options: string[];
    correctIndex: number;
}

interface OfflineTopicDoc {
    _id: mongoose.Types.ObjectId;
    name: string;
    description: string;
    colorAccent: string;
    iconName: string;
    isActive: boolean;
}

async function sampleOfflineBundleForTopic(
    topic: OfflineTopicDoc,
    sampleSize: number
): Promise<OfflineQuizTopicBundle> {
    const questions = (await QuizQuestion.aggregate([
        { $match: { topic: topic._id } },
        { $sample: { size: sampleSize } },
    ])) as SampledQuestionDoc[];
    const mappedQuestions: OfflineQuizQuestionItem[] = questions.map((q) => ({
        _id: q._id.toString(),
        content: q.question,
        imageUrl: null,
        options: q.options as [string, string, string, string],
        answerHash: crypto.createHash('sha256').update(`${q._id}:${q.correctIndex}:growary_v265`).digest('hex'),
    }));
    return {
        topic: {
            _id: topic._id.toString(), name: topic.name, description: topic.description,
            colorAccent: topic.colorAccent, iconName: topic.iconName, isActive: topic.isActive,
        } as QuizTopicDTO,
        questions: mappedQuestions,
    };
}

/**
 * Generates an offline quiz bundle with SHA-256 hashed answers for local validation.
 * Uses MongoDB $sample to pick random questions per topic and respects paused/expired events.
 *
 * @param _userId - Requesting user ID
 * @param now - Reference timestamp for active event validation
 * @returns OfflineQuizPackResponse payload
 */
export async function getOfflineQuizPackForUser(
    _userId: string,
    now: Date = new Date()
): Promise<OfflineQuizPackResponse> {
    const [activeEvent, streakRewardConfig] = await Promise.all([
        getActiveQuizEvent(now),
        getQuizStreakRewardConfig(),
    ]);

    if (!activeEvent) {
        return {
            hasActiveEvent: false,
            event: null,
            questionTimeSec: QUIZ_QUESTION_TIME_SEC,
            bundles: [],
            generatedAt: now.toISOString(),
            streakRewardConfig,
        };
    }

    const sampleSize = activeEvent.questionsPerAttempt || 5;
    const configuredTopicIds = activeEvent.topicIds?.length ? activeEvent.topicIds : null;
    const bundles: OfflineQuizTopicBundle[] = [];

    if (configuredTopicIds) {
        const configuredTopics = (await QuizTopic.find({
            isActive: true,
            _id: { $in: configuredTopicIds },
        })) as OfflineTopicDoc[];
        for (const topic of configuredTopics) {
            const bundle = await sampleOfflineBundleForTopic(topic, sampleSize);
            if (bundle.questions.length >= sampleSize) {
                bundles.push(bundle);
                if (bundles.length >= 3) break;
            }
        }
        if (bundles.length === 0) {
            const activeTopics = (await QuizTopic.find({ isActive: true })) as OfflineTopicDoc[];
            const fallbackPartial: OfflineQuizTopicBundle[] = [];
            for (const topic of activeTopics) {
                const bundle = await sampleOfflineBundleForTopic(topic, sampleSize);
                if (fallbackPartial.length < 3) fallbackPartial.push(bundle);
                if (bundle.questions.length >= sampleSize) {
                    bundles.push(bundle);
                    if (bundles.length >= 3) break;
                }
            }
            if (bundles.length === 0) bundles.push(...fallbackPartial);
        }
    } else {
        const topics = (await QuizTopic.find({ isActive: true }).limit(3)) as OfflineTopicDoc[];
        for (const topic of topics) {
            bundles.push(await sampleOfflineBundleForTopic(topic, sampleSize));
        }
    }

    return {
        hasActiveEvent: true,
        event: toQuizEventDTO(activeEvent),
        questionTimeSec: QUIZ_QUESTION_TIME_SEC,
        bundles,
        generatedAt: now.toISOString(),
        streakRewardConfig,
    };
}

/**
 * Rescores and settles an offline quiz attempt against canonical DB questions,
 * creating a schema-compliant QuizAttempt document and crediting rewards.
 *
 * @param userId - Requesting user ID
 * @param payload - Synced offline quiz attempt payload
 * @param now - Reference timestamp for settlement
 * @returns Settled attempt summary
 */
export async function settleOfflineQuizAttempt(
    userId: string,
    payload: OfflineQuizAttemptSyncPayload,
    now: Date = new Date()
): Promise<QuizCompleteResult> {
    const [user, event, streakConfig] = await Promise.all([
        User.findById(userId),
        QuizEvent.findById(payload.eventId),
        getQuizStreakRewardConfig(),
    ]);
    const rewardPerCorrect = event?.rewardPerCorrect ?? 50;

    const questionIds = payload.answers.map((a) => a.questionId);
    const dbQuestions = await QuizQuestion.find({ _id: { $in: questionIds } });
    const questionMap = new Map(dbQuestions.map((q) => [q._id.toString(), q]));

    const completedAtDate = new Date(payload.completedAt);
    let currentStreak = 0;
    let maxStreak = 0;
    const scoredAnswers: ScoredAnswer[] = [];
    const attemptAnswers: Array<{
        questionId: string;
        selectedIndex: number;
        isCorrect: boolean;
        timeSpent: number;
        answeredAt: Date;
        speedBonusCoins: number;
        streakBonusCoins: number;
        isSpeedAnswer: boolean;
    }> = [];

    for (const ans of payload.answers) {
        const q = questionMap.get(ans.questionId);
        const isCorrect = q ? q.correctIndex === ans.selectedIndex : false;
        const scored = scoreAnswer({
            isCorrect,
            effectiveTimeSec: ans.timeSpent,
            previousStreak: currentStreak,
            rewardPerCorrect,
            speedBonusAllowed: true,
            streakConfig,
        });
        currentStreak = scored.streakCount;
        if (currentStreak > maxStreak) {
            maxStreak = currentStreak;
        }
        scoredAnswers.push({
            isCorrect,
            answeredAt: completedAtDate,
            speedBonusCoins: scored.speedBonusCoins,
            streakBonusCoins: scored.streakBonusCoins,
            isSpeedAnswer: scored.isSpeedAnswer,
        });
        attemptAnswers.push({
            questionId: ans.questionId,
            selectedIndex: ans.selectedIndex,
            isCorrect,
            timeSpent: ans.timeSpent,
            answeredAt: completedAtDate,
            speedBonusCoins: scored.speedBonusCoins,
            streakBonusCoins: scored.streakBonusCoins,
            isSpeedAnswer: scored.isSpeedAnswer,
        });
    }

    const summary = summarizeAttempt({
        answers: scoredAnswers,
        rewardPerCorrect,
        questionsPerAttempt: event?.questionsPerAttempt ?? payload.answers.length,
        maxStreak,
        endReason: 'finished',
        streakConfig,
    });

    const existingAttemptsCount = await QuizAttempt.countDocuments({
        user: userId,
        quizEvent: payload.eventId,
    });

    const attempt = await QuizAttempt.create({
        user: userId,
        quizEvent: payload.eventId,
        topic: payload.topicId,
        attemptNumber: existingAttemptsCount + 1,
        startedAt: new Date(payload.startedAt),
        completedAt: completedAtDate,
        status: 'completed',
        endReason: 'finished',
        answers: attemptAnswers,
        answeredCount: payload.answers.length,
        currentStreak,
        maxStreak,
        totalCorrect: summary.totalCorrect,
        baseCoins: summary.baseCoins,
        speedBonusCoins: summary.speedBonusCoins,
        streakBonusCoins: summary.streakBonusCoins,
        coinsEarned: summary.coinsEarned,
        xpEarned: summary.xpEarned,
        ticketsEarned: summary.ticketsEarned,
        score: summary.score,
        speedAnswerCount: summary.speedAnswerCount,
    });

    if (user) {
        user.coins = (user.coins || 0) + summary.coinsEarned;
        user.gachaTickets = (user.gachaTickets || 0) + summary.ticketsEarned;
        if (summary.xpEarned > 0) {
            await processLevelUp(user, summary.xpEarned);
        }
        await user.save();
    }

    await seasonPassHooks.onQuizCompleted(
        userId,
        summary.coinsEarned,
        summary.xpEarned,
        now
    );

    return {
        attemptId: attempt._id.toString(),
        score: summary.score,
        totalCorrect: summary.totalCorrect,
        totalQuestions: summary.totalQuestions,
        coinsEarned: summary.coinsEarned,
        xpEarned: summary.xpEarned,
        ticketsEarned: summary.ticketsEarned,
        isPerfect: summary.isPerfect,
        streakMax: maxStreak,
    };
}
