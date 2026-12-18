import mongoose from 'mongoose';
import { z } from 'zod';
import { QuizDifficulty, QuizEventStatus, QuizTopicAdminDTO } from '@shared';
import { escapeRegex } from '../constants';
import {
    QuizEvent,
    IQuizEvent,
    QuizTopic,
    IQuizTopic,
    QuizQuestion,
    IQuizQuestion,
    QuizAttempt,
} from '../models';
import { AppError } from '../middleware/errorHandler';
import {
    createQuizEventSchema,
    updateQuizEventSchema,
    createQuizTopicSchema,
    updateQuizTopicSchema,
    createQuizQuestionSchema,
    updateQuizQuestionSchema,
} from '../validators/quizValidator';
import {
    ensureNoOtherActiveQuizEvent,
    setQuizEventStatus,
    syncQuizEventStatuses,
} from './quizEventLifecycleService';
import {
    distributeWeeklyQuizRewards,
    DistributeWeeklyQuizResult,
} from './quizWeeklyService';

export interface QuizEventStatsDTO {
    totalPlayers: number;
    totalAttempts: number;
    avgCorrect: string;
    totalCoinsDistributed: number;
}

export interface ListQuizQuestionsFilter {
    topicId?: string;
    difficulty?: QuizDifficulty;
    grade?: number;
    search?: string;
    page?: number;
    limit?: number;
}

export interface PaginatedQuizQuestionsResult {
    questions: IQuizQuestion[];
    total: number;
    page: number;
    totalPages: number;
}

/**
 * Lists all quiz events sorted by creation date descending.
 *
 * @returns Array of all QuizEvent documents
 */
export async function listQuizEvents(): Promise<IQuizEvent[]> {
    await syncQuizEventStatuses();
    return QuizEvent.find().sort({ createdAt: -1 });
}

/**
 * Creates a new quiz event, guarding against activating a second concurrent active event.
 *
 * @param input - Validated quiz event creation data
 * @returns Created QuizEvent document
 */
export async function createQuizEvent(
    input: z.infer<typeof createQuizEventSchema>
): Promise<IQuizEvent> {
    if (input.status === 'active') {
        await ensureNoOtherActiveQuizEvent();
    }
    return QuizEvent.create(input);
}

/**
 * Updates an existing quiz event by ID, enforcing the single-active guard on status changes.
 *
 * @param id - Quiz event ID
 * @param input - Validated update fields
 * @param adminUserId - Optional admin user ID performing the update
 * @returns Updated QuizEvent document
 */
export async function updateQuizEvent(
    id: string,
    input: z.infer<typeof updateQuizEventSchema>,
    adminUserId?: string
): Promise<IQuizEvent> {
    if (input.status === 'active') {
        await ensureNoOtherActiveQuizEvent(id);
    }

    const { weeklyRewards, ...rest } = input;
    const setPayload: Record<string, unknown> = { ...rest };
    if (input.status === 'paused') {
        setPayload.pausedAt = new Date();
        setPayload.pausedBy = adminUserId ? new mongoose.Types.ObjectId(adminUserId) : null;
    } else if (input.status !== undefined) {
        setPayload.pausedAt = null;
        setPayload.pausedBy = null;
    }

    const updateQuery: Record<string, unknown> = {};
    if (weeklyRewards === null) {
        updateQuery.$unset = { weeklyRewards: 1 };
    } else if (weeklyRewards !== undefined) {
        setPayload.weeklyRewards = weeklyRewards;
    }
    if (Object.keys(setPayload).length > 0) {
        updateQuery.$set = setPayload;
    }

    const event = await QuizEvent.findByIdAndUpdate(id, updateQuery, { new: true });
    if (!event) {
        throw new AppError(404, 'Không tìm thấy sự kiện', 'QUIZ_NOT_FOUND');
    }
    return event;
}

/**
 * Transitions a quiz event's status with pause metadata and single-active conflict check.
 *
 * @param id - Quiz event ID
 * @param status - Target lifecycle status
 * @param adminUserId - Optional admin user ID performing the transition
 * @returns Updated QuizEvent document
 */
export async function updateQuizEventStatus(
    id: string,
    status: QuizEventStatus,
    adminUserId?: string
): Promise<IQuizEvent> {
    return setQuizEventStatus(id, status, adminUserId);
}

/**
 * Deletes a quiz event by ID.
 *
 * @param id - Quiz event ID
 * @returns Resolves when deletion succeeds
 */
export async function deleteQuizEvent(id: string): Promise<void> {
    const event = await QuizEvent.findByIdAndDelete(id);
    if (!event) {
        throw new AppError(404, 'Không tìm thấy sự kiện', 'QUIZ_NOT_FOUND');
    }
}

/**
 * Lists all quiz topics with their corresponding question count using a single aggregation.
 *
 * @returns Array of topics with question counts
 */
export async function listQuizTopicsWithCounts(): Promise<QuizTopicAdminDTO[]> {
    const topics = await QuizTopic.find().sort({ name: 1 });
    const countAgg = (await QuizQuestion.aggregate([
        {
            $group: {
                _id: '$topic',
                questionCount: { $sum: 1 },
            },
        },
    ])) as Array<{ _id: { toString(): string }; questionCount: number }>;

    const countMap = new Map<string, number>();
    for (const item of countAgg) {
        countMap.set(item._id.toString(), item.questionCount);
    }

    return topics.map((t) => {
        const raw = t.toObject ? t.toObject() : t;
        return {
            _id: t._id.toString(),
            name: raw.name,
            description: raw.description,
            colorAccent: raw.colorAccent,
            iconName: raw.iconName,
            isActive: raw.isActive,
            subject: raw.subject,
            minGrade: raw.minGrade,
            questionCount: countMap.get(t._id.toString()) ?? 0,
        };
    });
}

/**
 * Creates a new quiz topic.
 *
 * @param input - Validated topic creation data
 * @returns Created QuizTopic document
 */
export async function createQuizTopic(
    input: z.infer<typeof createQuizTopicSchema>
): Promise<IQuizTopic> {
    return QuizTopic.create(input);
}

/**
 * Updates an existing quiz topic by ID.
 *
 * @param id - Quiz topic ID
 * @param input - Validated update fields
 * @returns Updated QuizTopic document
 */
export async function updateQuizTopic(
    id: string,
    input: z.infer<typeof updateQuizTopicSchema>
): Promise<IQuizTopic> {
    const topic = await QuizTopic.findByIdAndUpdate(id, input, { new: true });
    if (!topic) {
        throw new AppError(404, 'Không tìm thấy chủ đề', 'QUIZ_NOT_FOUND');
    }
    return topic;
}

/**
 * Lists quiz questions with optional filtering (topic, difficulty, grade, search) and pagination.
 *
 * @param params - Optional topicId string (legacy) or structured filter/pagination options
 * @returns Paginated questions payload with total, page, and totalPages
 */
export async function listQuizQuestions(
    params?: string | ListQuizQuestionsFilter
): Promise<PaginatedQuizQuestionsResult> {
    const options: ListQuizQuestionsFilter =
        typeof params === 'string' ? { topicId: params } : (params ?? {});

    const filter: Record<string, unknown> = {};
    if (options.topicId) {
        filter.topic = options.topicId;
    }
    if (options.difficulty) {
        filter.difficulty = options.difficulty;
    }
    if (options.grade !== undefined) {
        filter.grade = options.grade;
    }
    if (options.search?.trim()) {
        filter.question = {
            $regex: escapeRegex(options.search.trim()),
            $options: 'i',
        };
    }

    const page = Math.max(1, Math.floor(options.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 25)));
    const skip = (page - 1) * limit;

    const [questions, total] = await Promise.all([
        QuizQuestion.find(filter)
            .populate('topic', 'name colorAccent')
            .sort({ createdAt: -1, _id: -1 })
            .skip(skip)
            .limit(limit),
        QuizQuestion.countDocuments(filter),
    ]);

    return {
        questions,
        total,
        page,
        totalPages: Math.max(1, Math.ceil(total / limit)),
    };
}

/**
 * Creates a new quiz question.
 *
 * @param input - Validated question creation data
 * @returns Created QuizQuestion document
 */
export async function createQuizQuestion(
    input: z.infer<typeof createQuizQuestionSchema>
): Promise<IQuizQuestion> {
    return QuizQuestion.create(input);
}

/**
 * Updates an existing quiz question by ID.
 *
 * @param id - Quiz question ID
 * @param input - Validated update fields
 * @returns Updated QuizQuestion document
 */
export async function updateQuizQuestion(
    id: string,
    input: z.infer<typeof updateQuizQuestionSchema>
): Promise<IQuizQuestion> {
    const question = await QuizQuestion.findByIdAndUpdate(id, input, { new: true });
    if (!question) {
        throw new AppError(404, 'Không tìm thấy câu hỏi', 'QUIZ_NOT_FOUND');
    }
    return question;
}

/**
 * Deletes a quiz question by ID.
 *
 * @param id - Quiz question ID
 * @returns Resolves when deletion succeeds
 */
export async function deleteQuizQuestion(id: string): Promise<void> {
    const question = await QuizQuestion.findByIdAndDelete(id);
    if (!question) {
        throw new AppError(404, 'Không tìm thấy câu hỏi', 'QUIZ_NOT_FOUND');
    }
}

/**
 * Computes aggregated statistics for a quiz event.
 *
 * @param eventId - Quiz event ID
 * @returns Aggregated player, attempt, accuracy, and coin totals
 */
export async function getQuizEventStats(eventId: string): Promise<QuizEventStatsDTO> {
    const attempts = await QuizAttempt.find({ quizEvent: eventId, status: 'completed' });
    const totalPlayers = new Set(attempts.map((a) => a.user.toString())).size;
    const avgCorrect = attempts.length
        ? attempts.reduce((s, a) => s + a.totalCorrect, 0) / attempts.length
        : 0;
    const totalCoinsDistributed = attempts.reduce((s, a) => s + a.coinsEarned, 0);

    return {
        totalPlayers,
        totalAttempts: attempts.length,
        avgCorrect: avgCorrect.toFixed(1),
        totalCoinsDistributed,
    };
}

/**
 * Triggers idempotent Top 1–2–3 reward distribution for a quiz event from Admin.
 *
 * @param eventId - Target QuizEvent ID
 * @returns Distribution summary and alreadyDistributed flag
 */
export async function distributeQuizEventRewards(
    eventId: string
): Promise<{ alreadyDistributed: boolean; result: DistributeWeeklyQuizResult }> {
    const existing = await QuizEvent.findById(eventId);
    if (!existing) {
        throw new AppError(404, 'Không tìm thấy sự kiện', 'QUIZ_NOT_FOUND');
    }

    const result = await distributeWeeklyQuizRewards(eventId);
    if (!result) {
        return {
            alreadyDistributed: true,
            result: { eventId, distributedCount: 0, winners: [] },
        };
    }

    return { alreadyDistributed: false, result };
}
