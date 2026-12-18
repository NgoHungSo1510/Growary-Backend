import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import * as seasonPassHooks from '../services/seasonPassHooks';
import * as quizService from '../services/quizService';
import { getActiveQuizEvent, toQuizEventDTO } from '../services/quizEventLifecycleService';
import { getQuizLeaderboard } from '../services/quizLeaderboardService';
import { getOfflineQuizPackForUser } from '../services/quizOfflineService';


/**
 * GET /api/quiz/active
 * Returns active quiz event or null
 */
export const getActiveQuiz = async (
    _req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const event = await getActiveQuizEvent();
        res.json({ event: event ? toQuizEventDTO(event) : null });
    } catch (error) {
        next(error);
    }
};

/**
 * GET /api/quiz/offline-pack
 * Returns offline quiz pack with hashed answers for local play
 */
export const getOfflineQuizPack = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        if (!req.userId) throw new AppError(401, 'Unauthorized');
        const pack = await getOfflineQuizPackForUser(req.userId);
        res.json(pack);
    } catch (error) {
        next(error);
    }
};

/**
 * GET /api/quiz/status
 * Returns user quiz status including attempts left and any in-progress attempt
 */
export const getQuizStatus = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        if (!req.userId) throw new AppError(401, 'Unauthorized');
        const status = await quizService.getUserQuizStatus(req.userId);
        res.json(status);
    } catch (error) {
        next(error);
    }
};

/**
 * POST /api/quiz/start
 * Starts a new quiz attempt or resumes an in-progress attempt
 */
export const startQuiz = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        if (!req.userId) throw new AppError(401, 'Unauthorized');
        const session = await quizService.startOrResumeQuizAttempt(req.userId);
        res.json(session);
    } catch (error) {
        next(error);
    }
};

/**
 * POST /api/quiz/submit
 * Submits an answer for the current question
 */
export const submitAnswer = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        if (!req.userId) throw new AppError(401, 'Unauthorized');
        const result = await quizService.submitQuestionAnswer(req.userId, req.body);
        res.json(result);
    } catch (error) {
        next(error);
    }
};

/**
 * POST /api/quiz/complete
 * Finalizes the quiz attempt and distributes rewards
 */
export const completeQuiz = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        if (!req.userId) throw new AppError(401, 'Unauthorized');
        const result = await quizService.finalizeQuizAttempt(
            req.userId,
            req.body.attemptId,
            'finished'
        );
        if (!result.alreadyCompleted) {
            await seasonPassHooks.onQuizCompleted(req.userId, result.coinsEarned, result.xpEarned);
        }
        res.json(result);
    } catch (error) {
        next(error);
    }
};

/**
 * GET /api/quiz/history
 * Returns user's past 20 completed quiz attempts
 */
export const getQuizHistory = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        if (!req.userId) throw new AppError(401, 'Unauthorized');
        const attempts = await quizService.getUserQuizHistory(req.userId);
        res.json({ attempts });
    } catch (error) {
        next(error);
    }
};

/**
 * GET /api/quiz/leaderboard
 * Returns event leaderboard with competition rankings
 */
export const getLeaderboard = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        if (!req.userId) throw new AppError(401, 'Unauthorized');
        const eventId = (req.query.eventId as string) || null;
        const leaderboard = await getQuizLeaderboard(eventId, req.userId);
        res.json(leaderboard);
    } catch (error) {
        next(error);
    }
};

