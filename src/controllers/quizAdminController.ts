import { Response, NextFunction } from 'express';
import { QuizDifficulty } from '@shared';
import { AuthRequest } from '../middleware/auth';
import * as quizAdminService from '../services/quizAdminService';
import * as quizWeeklyService from '../services/quizWeeklyService';
import * as quizRewardQueueService from '../services/quizRewardQueueService';
import * as quizStreakConfigService from '../services/quizStreakConfigService';

/**
 * GET /admin/quiz/events
 * Lists all quiz events
 */
export const getEvents = async (
    _req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const events = await quizAdminService.listQuizEvents();
        res.json({ events });
    } catch (error) {
        next(error);
    }
};

/**
 * POST /admin/quiz/events
 * Creates a new quiz event
 */
export const createEvent = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const event = await quizAdminService.createQuizEvent(req.body);
        res.status(201).json({ event });
    } catch (error) {
        next(error);
    }
};

/**
 * PUT /admin/quiz/events/:id
 * Updates an existing quiz event
 */
export const updateEvent = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const event = await quizAdminService.updateQuizEvent(req.params.id, req.body, req.userId);
        res.json({ event });
    } catch (error) {
        next(error);
    }
};

/**
 * PATCH /admin/quiz/events/:id/status
 * Transitions a quiz event status (active <-> paused <-> completed)
 */
export const updateEventStatus = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const event = await quizAdminService.updateQuizEventStatus(
            req.params.id,
            req.body.status,
            req.userId
        );
        res.json({ event });
    } catch (error) {
        next(error);
    }
};

/**
 * DELETE /admin/quiz/events/:id
 * Deletes a quiz event
 */
export const deleteEvent = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        await quizAdminService.deleteQuizEvent(req.params.id);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
};

/**
 * GET /admin/quiz/topics
 * Lists quiz topics with question counts
 */
export const getTopics = async (
    _req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const topics = await quizAdminService.listQuizTopicsWithCounts();
        res.json({ topics });
    } catch (error) {
        next(error);
    }
};

/**
 * POST /admin/quiz/topics
 * Creates a new quiz topic
 */
export const createTopic = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const topic = await quizAdminService.createQuizTopic(req.body);
        res.status(201).json({ topic });
    } catch (error) {
        next(error);
    }
};

/**
 * PUT /admin/quiz/topics/:id
 * Updates a quiz topic
 */
export const updateTopic = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const topic = await quizAdminService.updateQuizTopic(req.params.id, req.body);
        res.json({ topic });
    } catch (error) {
        next(error);
    }
};

/**
 * GET /admin/quiz/questions?page=1&limit=25&topicId=...&difficulty=...&grade=...&search=...
 * Lists quiz questions with filtering and pagination
 */
export const getQuestions = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const topicId =
            typeof req.query.topicId === 'string' && req.query.topicId
                ? req.query.topicId
                : undefined;
        const difficulty =
            typeof req.query.difficulty === 'string' && req.query.difficulty
                ? (req.query.difficulty as QuizDifficulty)
                : undefined;
        const rawGrade = req.query.grade;
        const grade =
            rawGrade !== undefined && rawGrade !== '' && !Number.isNaN(Number(rawGrade))
                ? Number(rawGrade)
                : undefined;
        const search =
            typeof req.query.search === 'string' && req.query.search.trim()
                ? req.query.search.trim()
                : undefined;
        const rawPage = Number(req.query.page);
        const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
        const rawLimit = Number(req.query.limit);
        const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? rawLimit : 25;

        const result = await quizAdminService.listQuizQuestions({
            topicId,
            difficulty,
            grade,
            search,
            page,
            limit,
        });
        res.json(result);
    } catch (error) {
        next(error);
    }
};

/**
 * POST /admin/quiz/questions
 * Creates a new quiz question
 */
export const createQuestion = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const question = await quizAdminService.createQuizQuestion(req.body);
        res.status(201).json({ question });
    } catch (error) {
        next(error);
    }
};

/**
 * PUT /admin/quiz/questions/:id
 * Updates a quiz question
 */
export const updateQuestion = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const question = await quizAdminService.updateQuizQuestion(req.params.id, req.body);
        res.json({ question });
    } catch (error) {
        next(error);
    }
};

/**
 * DELETE /admin/quiz/questions/:id
 * Deletes a quiz question
 */
export const deleteQuestion = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        await quizAdminService.deleteQuizQuestion(req.params.id);
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
};

/**
 * GET /admin/quiz/events/:id/stats
 * Computes event statistics
 */
export const getEventStats = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const stats = await quizAdminService.getQuizEventStats(req.params.id);
        res.json(stats);
    } catch (error) {
        next(error);
    }
};

/**
 * GET /admin/quiz/weekly-config
 * Reads the weekly quiz auto-rotation configuration
 */
export const getWeeklyConfig = async (
    _req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const config = await quizWeeklyService.getQuizWeeklyAutoConfig();
        res.json({ config });
    } catch (error) {
        next(error);
    }
};

/**
 * PUT /admin/quiz/weekly-config
 * Updates the weekly quiz auto-rotation configuration
 */
export const updateWeeklyConfig = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const config = await quizWeeklyService.updateQuizWeeklyAutoConfig(req.body);
        res.json({ config });
    } catch (error) {
        next(error);
    }
};

/**
 * POST /admin/quiz/events/weekly (and /admin/quiz/events/create-weekly)
 * Initiates fast weekly quiz creation: consumes oldest queued reward slot (201)
 * or returns a pending_confirm preview slot when the queue is empty (202).
 */
export const createWeeklyEvent = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const result = await quizRewardQueueService.initiateAdminWeeklyQuizCreation(req.body);
        if (result.created) {
            res.status(201).json({
                message: 'Đã tạo cuộc thi Quiz tuần thành công.',
                event: result.event,
                ...(result.consumedSlotId ? { consumedSlotId: result.consumedSlotId } : {}),
            });
            return;
        }
        res.status(202).json({
            requiresConfirmation: true,
            message: result.message,
            pendingSlot: result.pendingSlot,
        });
    } catch (error) {
        next(error);
    }
};

/** Alias matching spec/brief naming for fast weekly quiz creation handler. */
export const createWeeklyQuizEvent = createWeeklyEvent;

/**
 * POST /admin/quiz/events/schedule-3-months
 * Schedules 12 consecutive weekly quiz contests (3 attempts/day) idempotently
 */
export const scheduleThreeMonths = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const result = await quizWeeklyService.scheduleThreeMonthQuizSeries(req.body);
        res.status(result.createdCount > 0 ? 201 : 200).json(result);
    } catch (error) {
        next(error);
    }
};

/**
 * POST /admin/quiz/events/:id/distribute-rewards
 * Manually triggers idempotent Top 1-2-3 reward distribution for a quiz event
 */
export const distributeWeeklyRewards = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const outcome = await quizAdminService.distributeQuizEventRewards(req.params.id);
        res.json(outcome);
    } catch (error) {
        next(error);
    }
};

/**
 * GET /admin/quiz/streak-config
 * Reads the quiz streak milestones and perfect/speed bonus configuration
 */
export const getStreakConfig = async (
    _req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const config = await quizStreakConfigService.getQuizStreakRewardConfig();
        res.json({ config });
    } catch (error) {
        next(error);
    }
};

/**
 * PUT /admin/quiz/streak-config
 * Updates the quiz streak milestones and perfect/speed bonus configuration
 */
export const updateStreakConfig = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const config = await quizStreakConfigService.updateQuizStreakRewardConfig(req.body);
        res.json({ message: 'Đã lưu cấu hình thưởng streak & hoàn hảo Quiz.', config });
    } catch (error) {
        next(error);
    }
};
