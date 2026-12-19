import mongoose from 'mongoose';
import {
    QuizDifficulty,
    QuizSubject,
    QuizQuestionPublic,
    QuizSessionDTO,
    QuizAnswerResult,
    QuizCompleteResult,
    QuizAttemptEndReason,
} from '@shared';
import {
    QuizTopic,
    QuizQuestion,
    QuizAttempt,
    User,
    IQuizTopic,
    IQuizQuestion,
    IQuizEvent,
    IQuizAttempt,
} from '../models';
import type { IAnswer } from '../models/QuizAttempt';
import { AppError } from '../middleware/errorHandler';
import {
    QUIZ_ATTEMPT_TTL_SEC_PER_QUESTION,
    QUIZ_QUESTION_TIME_SEC,
} from '../constants';
import { summarizeAttempt } from '../utils/quizScoring';
import { processLevelUp } from './levelService';
import { notifyRewardReceived } from './rewardNotificationService';

export interface QuizQuestionSessionSource {
    _id: mongoose.Types.ObjectId | string;
    question: string;
    options: string[];
    difficulty: QuizDifficulty;
    grade?: number;
    subject?: QuizSubject;
}

export interface QuizTopicSessionSource {
    _id?: mongoose.Types.ObjectId | string;
    name?: string;
    description?: string;
    colorAccent?: string;
    iconName?: string;
    isActive?: boolean;
}

/**
 * Builds QuizSessionDTO from attempt and event documents.
 * Ensures question list never leaks server-only `correctIndex`.
 *
 * @param attempt - Quiz attempt document
 * @param event - Quiz event document
 * @param resumed - Whether the attempt was resumed
 * @param preloadedQuestions - Optional preloaded questions array
 * @param topicOverride - Optional populated topic override
 * @returns Public quiz session payload
 */
export async function buildSessionDTO(
    attempt: IQuizAttempt,
    event: IQuizEvent,
    resumed: boolean,
    preloadedQuestions?: QuizQuestionSessionSource[],
    topicOverride?: QuizTopicSessionSource | null
): Promise<QuizSessionDTO> {
    let questionDocs: QuizQuestionSessionSource[] = [];
    if (preloadedQuestions) {
        questionDocs = preloadedQuestions;
    } else {
        const qIds = attempt.answers.map((a) => a.questionId);
        const docs = await QuizQuestion.find({ _id: { $in: qIds } });
        const docMap = new Map<string, QuizQuestionSessionSource>();
        for (const doc of docs) {
            docMap.set(doc._id.toString(), doc);
        }
        for (const id of qIds) {
            const found = docMap.get(id.toString());
            if (found) {
                questionDocs.push(found);
            }
        }
    }

    // Never expose correctIndex or explanation in pre-answer session payload
    const publicQuestions: QuizQuestionPublic[] = questionDocs.map((q) => ({
        _id: q._id.toString(),
        question: q.question,
        options: q.options,
        difficulty: q.difficulty,
        ...(q.grade !== undefined ? { grade: q.grade } : {}),
        ...(q.subject !== undefined ? { subject: q.subject } : {}),
    }));

    const topicObj = (topicOverride ?? attempt.topic) as QuizTopicSessionSource | undefined;
    const ttlMs = event.questionsPerAttempt * QUIZ_ATTEMPT_TTL_SEC_PER_QUESTION * 1000;
    const expiresAt = new Date(attempt.startedAt.getTime() + ttlMs).toISOString();

    return {
        attemptId: attempt._id.toString(),
        topic: {
            _id: topicObj?._id ? topicObj._id.toString() : String(attempt.topic),
            name: topicObj?.name ?? '',
            description: topicObj?.description ?? '',
            colorAccent: topicObj?.colorAccent ?? '#2563EB',
            iconName: topicObj?.iconName ?? 'quiz',
            isActive: topicObj?.isActive ?? true,
        },
        questions: publicQuestions,
        currentIndex: attempt.answeredCount,
        streakCount: attempt.currentStreak,
        questionTimeSec: QUIZ_QUESTION_TIME_SEC,
        resumed,
        expiresAt,
    };
}

/**
 * Formats a QuizCompleteResult from attempt data and calculated summary.
 *
 * @param attempt - Quiz attempt document
 * @param summary - Calculated summary from summarizeAttempt
 * @param levelUps - Array of level numbers gained
 * @param alreadyCompleted - Whether the attempt was already finalized previously
 * @returns Complete quiz response payload
 */
export function buildCompleteResult(
    attempt: IQuizAttempt,
    summary: ReturnType<typeof summarizeAttempt>,
    levelUps: number[],
    alreadyCompleted: boolean
): QuizCompleteResult {
    return {
        totalCorrect: summary.totalCorrect,
        totalQuestions: attempt.answers.length,
        baseCoins: summary.baseCoins,
        speedBonusCoins: summary.speedBonusCoins,
        streakBonusCoins: summary.streakBonusCoins,
        coinsEarned: summary.coinsEarned,
        xpEarned: summary.xpEarned,
        maxStreak: attempt.maxStreak,
        speedAnswerCount: summary.speedAnswerCount,
        score: summary.score,
        perfectBonus:
            summary.ticketsEarned > 0
                ? {
                      tickets: summary.ticketsEarned,
                      message: `HOÀN HẢO! Nhận thêm ${summary.ticketsEarned} Vé Gacha!`,
                  }
                : null,
        levelUps,
        endReason: (attempt.endReason as QuizAttemptEndReason) ?? 'finished',
        alreadyCompleted,
    };
}

/**
 * Selects an eligible active topic and shuffles questions for a new quiz attempt.
 *
 * @param userId - Requesting user ID
 * @param event - Active quiz event
 * @returns Selected topic and shuffled questions array
 */
export async function pickTopicAndQuestionsForAttempt(
    userId: string,
    event: IQuizEvent
): Promise<{ topic: IQuizTopic; selectedQuestions: IQuizQuestion[] }> {
    const counts = (await QuizQuestion.aggregate([
        { $group: { _id: '$topic', count: { $sum: 1 } } },
    ])) as Array<{ _id: mongoose.Types.ObjectId; count: number }>;
    const countMap = new Map<string, number>(counts.map((c) => [c._id.toString(), c.count]));

    const allTopics = await QuizTopic.find({ isActive: true });
    const allEligibleTopics = allTopics.filter(
        (t) => (countMap.get(t._id.toString()) ?? 0) >= event.questionsPerAttempt
    );
    const configuredIds = event.topicIds?.length
        ? new Set(event.topicIds.map((id) => id.toString()))
        : null;
    const restrictedTopics = configuredIds
        ? allEligibleTopics.filter((t) => configuredIds.has(t._id.toString()))
        : [];
    const eligibleTopics = restrictedTopics.length > 0 ? restrictedTopics : allEligibleTopics;

    if (eligibleTopics.length === 0) {
        throw new AppError(
            409,
            'Sự kiện chưa đủ câu hỏi, vui lòng quay lại sau',
            'QUIZ_NOT_ENOUGH_QUESTIONS'
        );
    }

    const usedTopics = (await QuizAttempt.distinct('topic', {
        user: userId,
        quizEvent: event._id,
    })) as mongoose.Types.ObjectId[];
    let candidateTopics = eligibleTopics.filter(
        (t) => !usedTopics.some((u) => u.toString() === t._id.toString())
    );
    if (candidateTopics.length === 0) {
        candidateTopics = eligibleTopics;
    }

    const topic = candidateTopics[Math.floor(Math.random() * candidateTopics.length)];
    const rawSeenIds = (await QuizAttempt.distinct('answers.questionId', {
        user: userId,
        quizEvent: event._id,
    })) as Array<mongoose.Types.ObjectId | string>;
    const seenQuestionIds = (rawSeenIds ?? []).map((id) =>
        typeof id === 'string' ? new mongoose.Types.ObjectId(id) : id
    );

    const primarySample = (await QuizQuestion.aggregate([
        { $match: { topic: topic._id, _id: { $nin: seenQuestionIds } } },
        { $sample: { size: event.questionsPerAttempt } },
    ])) as IQuizQuestion[];

    let selectedQuestions = primarySample;
    if (selectedQuestions.length < event.questionsPerAttempt) {
        const pickedIds = selectedQuestions.map((q) =>
            typeof q._id === 'string' ? new mongoose.Types.ObjectId(q._id) : q._id
        );
        const remaining = event.questionsPerAttempt - selectedQuestions.length;
        const fallbackMatch: Record<string, unknown> =
            pickedIds.length > 0
                ? { topic: topic._id, _id: { $nin: pickedIds } }
                : { topic: topic._id };
        const fallbackSample = (await QuizQuestion.aggregate([
            { $match: fallbackMatch },
            { $sample: { size: remaining } },
        ])) as IQuizQuestion[];
        selectedQuestions = [...selectedQuestions, ...fallbackSample];
    }

    return {
        topic,
        selectedQuestions,
    };
}

/**
 * Formats an idempotent response when an answer has already been recorded.
 *
 * @param answer - Stored answer subdocument
 * @param correctIndex - Canonical correct option index
 * @param currentStreak - Current streak count on the attempt
 * @param explanation - Optional question explanation revealed post-answer
 * @returns Idempotent QuizAnswerResult
 */
export function buildAlreadyAnsweredResult(
    answer: IAnswer,
    correctIndex: number,
    currentStreak: number,
    explanation?: string
): QuizAnswerResult {
    return {
        isCorrect: answer.isCorrect,
        correctIndex,
        isTimeout: answer.selectedIndex === -1,
        streakCount: currentStreak,
        speedBonusCoins: answer.speedBonusCoins ?? 0,
        streakBonusCoins: answer.streakBonusCoins ?? 0,
        alreadyAnswered: true,
        ...(explanation ? { explanation } : {}),
    };
}

/**
 * Formats an idempotent completion response for an already-completed attempt.
 *
 * @param attempt - Completed QuizAttempt document
 * @param questionsPerAttempt - Configured questions per attempt on the event
 * @returns Idempotent QuizCompleteResult
 */
export function buildAlreadyCompletedResult(
    attempt: IQuizAttempt,
    questionsPerAttempt: number
): QuizCompleteResult {
    const isPerfect =
        attempt.endReason === 'finished' &&
        attempt.totalCorrect === attempt.answers.length &&
        attempt.answers.length >= questionsPerAttempt;
    const ticketsEarned = attempt.ticketsEarned ?? (isPerfect ? 1 : 0);

    return {
        totalCorrect: attempt.totalCorrect,
        totalQuestions: attempt.answers.length,
        baseCoins: attempt.baseCoins,
        speedBonusCoins: attempt.speedBonusCoins,
        streakBonusCoins: attempt.streakBonusCoins,
        coinsEarned: attempt.coinsEarned,
        xpEarned: attempt.xpEarned,
        maxStreak: attempt.maxStreak,
        speedAnswerCount: attempt.speedAnswerCount,
        score: attempt.score,
        perfectBonus:
            ticketsEarned > 0
                ? {
                      tickets: ticketsEarned,
                      message: `HOÀN HẢO! Nhận thêm ${ticketsEarned} Vé Gacha!`,
                  }
                : null,
        levelUps: [],
        endReason: (attempt.endReason as QuizAttemptEndReason) ?? 'finished',
        alreadyCompleted: true,
    };
}

/**
 * Credits earned coins, gacha tickets, XP, and level-up rewards to the user account.
 *
 * @param userId - Target user ID
 * @param attemptId - Finalized attempt ID for notification reference
 * @param totalQuestions - Total question count in the attempt
 * @param summary - Attempt reward summary
 * @returns Array of newly reached levels
 */
export async function grantAttemptRewards(
    userId: string,
    attemptId: string,
    totalQuestions: number,
    summary: ReturnType<typeof summarizeAttempt>
): Promise<number[]> {
    let levelUps: number[] = [];
    const user = await User.findById(userId);
    if (!user) {
        return levelUps;
    }

    if (summary.coinsEarned > 0) user.coins += summary.coinsEarned;
    if (summary.ticketsEarned > 0) user.gachaTickets += summary.ticketsEarned;
    if (summary.xpEarned > 0) {
        const levelRewards = await processLevelUp(user, summary.xpEarned);
        levelUps = levelRewards.levelUps;
    }
    await user.save();

    if (summary.coinsEarned > 0 || summary.xpEarned > 0 || summary.ticketsEarned > 0) {
        await notifyRewardReceived({
            userId,
            title:
                summary.ticketsEarned > 0
                    ? `🏆 Hoàn hảo Quiz! +${summary.ticketsEarned} Vé Gacha`
                    : '🧠 Hoàn thành Quiz',
            message: `Đạt ${summary.totalCorrect}/${totalQuestions} câu: +${summary.coinsEarned} Xu, +${summary.xpEarned} XP${summary.ticketsEarned > 0 ? `, +${summary.ticketsEarned} Vé Gacha` : ''}.`,
            relatedId: attemptId,
        });
    }

    return levelUps;
}

/**
 * Computes remaining attempt allowance and next recharge timestamp for a user in an event.
 *
 * @param userId - Requesting user ID
 * @param event - Active QuizEvent document
 * @param now - Current reference timestamp
 * @returns Attempts remaining and ISO recharge timestamp if exhausted
 */
export async function computeAttemptAllowance(
    userId: string,
    event: IQuizEvent,
    now: Date
): Promise<{ attemptsLeft: number; nextRechargeAt: string | null }> {
    const cooldownMs = event.attemptCooldownHours * 60 * 60 * 1000;
    const since = new Date(now.getTime() - cooldownMs);
    const recentAttempts = await QuizAttempt.find({
        user: userId,
        quizEvent: event._id,
        startedAt: { $gte: since },
        status: { $in: ['in_progress', 'completed'] },
    }).sort({ startedAt: 1 });

    const attemptsLeft = Math.max(0, event.maxAttemptsPerUser - recentAttempts.length);
    const nextRechargeAt =
        attemptsLeft === 0 && recentAttempts.length > 0
            ? new Date(recentAttempts[0].startedAt.getTime() + cooldownMs).toISOString()
            : null;

    return { attemptsLeft, nextRechargeAt };
}

/**
 * Creates a new in-progress QuizAttempt document, falling back to an existing raced
 * attempt if the partial unique index triggers E11000.
 *
 * @param params - Attempt creation parameters
 * @returns Newly created or raced QuizSessionDTO
 */
export async function createAttemptSessionWithRaceGuard(params: {
    userId: string;
    event: IQuizEvent;
    topic: IQuizTopic;
    selectedQuestions: IQuizQuestion[];
    attemptNumber: number;
    now: Date;
}): Promise<QuizSessionDTO> {
    const { userId, event, topic, selectedQuestions, attemptNumber, now } = params;
    try {
        const attempt = await QuizAttempt.create({
            user: userId,
            quizEvent: event._id,
            topic: topic._id,
            attemptNumber,
            startedAt: now,
            lastAnsweredAt: null,
            speedBonusDisabledIndex: null,
            answers: selectedQuestions.map((q) => ({
                questionId: q._id,
                selectedIndex: -1,
                isCorrect: false,
                timeSpent: 0,
                answeredAt: null,
                speedBonusCoins: 0,
                streakBonusCoins: 0,
                isSpeedAnswer: false,
            })),
            status: 'in_progress',
        });
        return buildSessionDTO(attempt, event, false, selectedQuestions, topic);
    } catch (err: unknown) {
        const mongoErr = err as { code?: number };
        if (mongoErr && mongoErr.code === 11000) {
            const raced = await QuizAttempt.findOne({
                user: userId,
                quizEvent: event._id,
                status: 'in_progress',
            }).populate('topic');
            if (raced) {
                return buildSessionDTO(raced, event, true);
            }
        }
        throw err;
    }
}
