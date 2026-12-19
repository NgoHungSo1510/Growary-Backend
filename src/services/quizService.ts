import {
    QuizAttemptEndReason,
    QuizStatusResponse,
    QuizAnswerPayload,
    QuizAnswerResult,
    QuizCompleteResult,
    QuizSessionDTO,
} from '@shared';
import {
    QuizEvent,
    QuizTopic,
    QuizQuestion,
    QuizAttempt,
} from '../models';
import { AppError } from '../middleware/errorHandler';
import { QUIZ_ATTEMPT_TTL_SEC_PER_QUESTION } from '../constants';
import {
    resolveAnswerTiming,
    scoreAnswer,
    summarizeAttempt,
    ScoredAnswer,
} from '../utils/quizScoring';
import {
    buildSessionDTO,
    buildCompleteResult,
    pickTopicAndQuestionsForAttempt,
    buildAlreadyAnsweredResult,
    buildAlreadyCompletedResult,
    grantAttemptRewards,
    computeAttemptAllowance,
    createAttemptSessionWithRaceGuard,
} from './quizSessionHelper';
import { getActiveQuizEvent, toQuizEventDTO } from './quizEventLifecycleService';
import { getQuizStreakRewardConfig } from './quizStreakConfigService';

export { getActiveQuizEvent } from './quizEventLifecycleService';
export { getUserQuizHistory } from './quizHistoryService';

/**
 * Gets status for the current user including attempts left, cooldown, and any active session.
 *
 * @param userId - Requesting user ID
 * @param now - Current reference timestamp
 * @returns Status response for client
 */
export async function getUserQuizStatus(
    userId: string,
    now: Date = new Date()
): Promise<QuizStatusResponse> {
    const [event, streakRewardConfig] = await Promise.all([
        getActiveQuizEvent(now),
        getQuizStreakRewardConfig(),
    ]);
    if (!event) {
        return {
            hasActiveEvent: false,
            event: null,
            attemptsLeft: 0,
            nextRechargeAt: null,
            inProgressAttempt: null,
            streakRewardConfig,
        };
    }

    let inProgress = await QuizAttempt.findOne({
        user: userId,
        quizEvent: event._id,
        status: 'in_progress',
    }).populate('topic');

    const ttlMs = event.questionsPerAttempt * QUIZ_ATTEMPT_TTL_SEC_PER_QUESTION * 1000;
    if (inProgress && now.getTime() - inProgress.startedAt.getTime() > ttlMs) {
        await finalizeQuizAttempt(userId, inProgress._id.toString(), 'expired', now);
        inProgress = null;
    }

    const [{ attemptsLeft, nextRechargeAt }, inProgressDTO, topicDocs] = await Promise.all([
        computeAttemptAllowance(userId, event, now),
        inProgress ? buildSessionDTO(inProgress, event, true) : Promise.resolve(null),
        event.topicIds && event.topicIds.length > 0
            ? QuizTopic.find({ _id: { $in: event.topicIds } }).select('name')
            : Promise.resolve([]),
    ]);
    const topicNameById = new Map(topicDocs.map((t) => [t._id.toString(), t.name]));
    const topicNames = event.topicIds?.length
        ? event.topicIds
              .map((id) => topicNameById.get(id.toString()))
              .filter((name): name is string => Boolean(name))
        : undefined;

    return {
        hasActiveEvent: true,
        event: toQuizEventDTO(event, topicNames),
        attemptsLeft,
        nextRechargeAt,
        inProgressAttempt: inProgressDTO,
        streakRewardConfig,
    };
}

/**
 * Starts a new quiz attempt or resumes an existing in-progress attempt.
 *
 * @param userId - Requesting user ID
 * @param now - Current reference timestamp
 * @returns Quiz session payload
 */
export async function startOrResumeQuizAttempt(
    userId: string,
    now: Date = new Date()
): Promise<QuizSessionDTO> {
    const event = await getActiveQuizEvent(now);
    if (!event) {
        throw new AppError(404, 'Không có sự kiện quiz đang diễn ra', 'QUIZ_NO_ACTIVE_EVENT');
    }

    const ttlMs = event.questionsPerAttempt * QUIZ_ATTEMPT_TTL_SEC_PER_QUESTION * 1000;
    const existing = await QuizAttempt.findOne({
        user: userId,
        quizEvent: event._id,
        status: 'in_progress',
    }).populate('topic');

    if (existing) {
        if (now.getTime() - existing.startedAt.getTime() > ttlMs) {
            await finalizeQuizAttempt(userId, existing._id.toString(), 'expired', now);
        } else {
            existing.lastAnsweredAt = now;
            existing.speedBonusDisabledIndex = existing.answeredCount;
            await existing.save();
            return buildSessionDTO(existing, event, true);
        }
    }

    const cooldownMs = event.attemptCooldownHours * 60 * 60 * 1000;
    const since = new Date(now.getTime() - cooldownMs);
    const recentCount = await QuizAttempt.countDocuments({
        user: userId,
        quizEvent: event._id,
        startedAt: { $gte: since },
        status: { $in: ['in_progress', 'completed'] },
    });

    if (recentCount >= event.maxAttemptsPerUser) {
        throw new AppError(400, 'Hết lượt chơi. Vui lòng chờ hồi lượt.', 'QUIZ_OUT_OF_ATTEMPTS');
    }

    const { topic, selectedQuestions } = await pickTopicAndQuestionsForAttempt(userId, event);
    const totalAttempts = await QuizAttempt.countDocuments({ user: userId, quizEvent: event._id });

    return createAttemptSessionWithRaceGuard({
        userId,
        event,
        topic,
        selectedQuestions,
        attemptNumber: totalAttempts + 1,
        now,
    });
}

/**
 * Submits an answer for the current question in an attempt atomically.
 *
 * @param userId - Requesting user ID
 * @param payload - Answer submission parameters
 * @param now - Current reference timestamp
 * @returns Result evaluation for client
 */
export async function submitQuestionAnswer(
    userId: string,
    payload: QuizAnswerPayload,
    now: Date = new Date()
): Promise<QuizAnswerResult> {
    const attempt = await QuizAttempt.findOne({ _id: payload.attemptId, user: userId });
    if (!attempt) {
        throw new AppError(404, 'Không tìm thấy lượt chơi', 'QUIZ_ATTEMPT_NOT_FOUND');
    }

    if (attempt.status === 'completed') {
        throw new AppError(409, 'Lượt chơi đã kết thúc', 'QUIZ_ATTEMPT_CLOSED');
    }

    const idx = attempt.answers.findIndex((a) => a.questionId.toString() === payload.questionId);
    if (idx === -1) {
        throw new AppError(400, 'Câu hỏi không thuộc lượt này', 'QUIZ_QUESTION_NOT_IN_ATTEMPT');
    }

    const existingAnswer = attempt.answers[idx];
    if (existingAnswer.answeredAt !== null && existingAnswer.answeredAt !== undefined) {
        const qDoc = await QuizQuestion.findById(payload.questionId);
        return buildAlreadyAnsweredResult(
            existingAnswer,
            qDoc?.correctIndex ?? -1,
            attempt.currentStreak,
            qDoc?.explanation
        );
    }

    if (idx !== attempt.answeredCount) {
        throw new AppError(409, 'Câu hỏi không theo thứ tự', 'QUIZ_OUT_OF_ORDER');
    }

    const question = await QuizQuestion.findById(payload.questionId);
    if (!question) {
        throw new AppError(404, 'Câu hỏi không tồn tại', 'QUIZ_QUESTION_NOT_FOUND');
    }

    const anchor = attempt.lastAnsweredAt ?? attempt.startedAt;
    const { effectiveTimeSec, isTimeout } = resolveAnswerTiming({
        clientTimeSpentSec: payload.timeSpent,
        anchor,
        now,
        selectedIndex: payload.selectedIndex,
    });

    const selectedIndex = isTimeout ? -1 : payload.selectedIndex;
    const isCorrect = !isTimeout && selectedIndex === question.correctIndex;
    const speedBonusAllowed = idx !== attempt.speedBonusDisabledIndex;

    const [event, streakConfig] = await Promise.all([
        QuizEvent.findById(attempt.quizEvent),
        getQuizStreakRewardConfig(),
    ]);
    const scored = scoreAnswer({
        isCorrect,
        effectiveTimeSec,
        previousStreak: attempt.currentStreak,
        rewardPerCorrect: event?.rewardPerCorrect ?? 50,
        speedBonusAllowed,
        streakConfig,
    });

    const updated = await QuizAttempt.findOneAndUpdate(
        {
            _id: attempt._id,
            user: userId,
            status: 'in_progress',
            answeredCount: attempt.answeredCount,
            [`answers.${idx}.answeredAt`]: null,
        },
        {
            $set: {
                [`answers.${idx}.selectedIndex`]: selectedIndex,
                [`answers.${idx}.isCorrect`]: isCorrect,
                [`answers.${idx}.timeSpent`]: effectiveTimeSec,
                [`answers.${idx}.answeredAt`]: now,
                [`answers.${idx}.speedBonusCoins`]: scored.speedBonusCoins,
                [`answers.${idx}.streakBonusCoins`]: scored.streakBonusCoins,
                [`answers.${idx}.isSpeedAnswer`]: scored.isSpeedAnswer,
                currentStreak: scored.streakCount,
                maxStreak: Math.max(attempt.maxStreak, scored.streakCount),
                lastAnsweredAt: now,
            },
            $inc: { answeredCount: 1 },
        },
        { new: true }
    );

    if (!updated) {
        const recheck = await QuizAttempt.findById(attempt._id);
        const recheckAnswer = recheck?.answers[idx];
        if (recheck && recheckAnswer?.answeredAt) {
            return buildAlreadyAnsweredResult(
                recheckAnswer,
                question.correctIndex,
                recheck.currentStreak,
                question.explanation
            );
        }
        throw new AppError(409, 'Xảy ra xung đột khi ghi nhận câu trả lời', 'QUIZ_CONCURRENT_UPDATE');
    }

    return {
        isCorrect,
        correctIndex: question.correctIndex,
        isTimeout,
        streakCount: scored.streakCount,
        speedBonusCoins: scored.speedBonusCoins,
        streakBonusCoins: scored.streakBonusCoins,
        alreadyAnswered: false,
        ...(question.explanation ? { explanation: question.explanation } : {}),
    };
}

/**
 * Finalizes an attempt and atomically distributes rewards to the user account.
 *
 * @param userId - Requesting user ID
 * @param attemptId - Target attempt ID
 * @param endReason - 'finished' or 'expired'
 * @param now - Current reference timestamp
 * @returns Full completion result
 */
export async function finalizeQuizAttempt(
    userId: string,
    attemptId: string,
    endReason: QuizAttemptEndReason,
    now: Date = new Date()
): Promise<QuizCompleteResult> {
    const attempt = await QuizAttempt.findOne({ _id: attemptId, user: userId });
    if (!attempt) {
        throw new AppError(404, 'Không tìm thấy lượt chơi', 'QUIZ_ATTEMPT_NOT_FOUND');
    }

    const event = await QuizEvent.findById(attempt.quizEvent);
    const rewardPerCorrect = event?.rewardPerCorrect ?? 50;
    const questionsPerAttempt = event?.questionsPerAttempt ?? 5;

    if (attempt.status === 'completed') {
        return buildAlreadyCompletedResult(attempt, questionsPerAttempt);
    }

    if (endReason === 'finished' && attempt.answeredCount < attempt.answers.length) {
        throw new AppError(409, 'Chưa hoàn thành tất cả câu hỏi', 'QUIZ_NOT_FINISHED');
    }

    const scoredAnswers: ScoredAnswer[] = attempt.answers.map((a) => ({
        isCorrect: a.isCorrect,
        answeredAt: a.answeredAt ?? null,
        speedBonusCoins: a.speedBonusCoins ?? 0,
        streakBonusCoins: a.streakBonusCoins ?? 0,
        isSpeedAnswer: a.isSpeedAnswer ?? false,
    }));

    const streakConfig = await getQuizStreakRewardConfig();
    const summary = summarizeAttempt({
        answers: scoredAnswers,
        rewardPerCorrect,
        questionsPerAttempt,
        maxStreak: attempt.maxStreak,
        endReason,
        streakConfig,
    });

    const updated = await QuizAttempt.findOneAndUpdate(
        { _id: attempt._id, user: userId, status: 'in_progress' },
        {
            $set: {
                status: 'completed',
                completedAt: now,
                endReason,
                totalCorrect: summary.totalCorrect,
                baseCoins: summary.baseCoins,
                speedBonusCoins: summary.speedBonusCoins,
                streakBonusCoins: summary.streakBonusCoins,
                coinsEarned: summary.coinsEarned,
                xpEarned: summary.xpEarned,
                ticketsEarned: summary.ticketsEarned,
                score: summary.score,
                speedAnswerCount: summary.speedAnswerCount,
            },
        },
        { new: true }
    );

    if (!updated) {
        const recheck = await QuizAttempt.findById(attempt._id);
        return buildCompleteResult(recheck ?? attempt, summary, [], true);
    }

    const levelUps = await grantAttemptRewards(
        userId,
        attempt._id.toString(),
        attempt.answers.length,
        summary
    );

    return buildCompleteResult(updated, summary, levelUps, false);
}
