import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { QuizStreakRewardConfigDTO } from '@shared';
import { errorHandler } from '../../middleware/errorHandler';
import adminQuizRoutes from '../../routes/admin/quiz';
import {
    DEFAULT_QUIZ_STREAK_REWARD_CONFIG,
    getQuizStreakRewardConfig,
    updateQuizStreakRewardConfig,
} from '../../services/quizStreakConfigService';
import { scoreAnswer, summarizeAttempt, ScoredAnswer } from '../../utils/quizScoring';
import { buildCompleteResult, buildAlreadyCompletedResult } from '../../services/quizSessionHelper';
import { getUserQuizStatus, finalizeQuizAttempt } from '../../services/quizService';
import { getOfflineQuizPackForUser, settleOfflineQuizAttempt } from '../../services/quizOfflineService';
import {
    SystemConfig,
    QuizEvent,
    QuizTopic,
    QuizQuestion,
    QuizAttempt,
    User,
    IQuizAttempt,
} from '../../models';

const configStore = new Map<string, string>();

jest.mock('../../models', () => ({
    SystemConfig: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    QuizEvent: {
        updateMany: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    QuizTopic: {
        find: jest.fn(),
    },
    QuizQuestion: {
        find: jest.fn(),
        findById: jest.fn(),
        aggregate: jest.fn(),
    },
    QuizAttempt: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        countDocuments: jest.fn(),
        create: jest.fn(),
        findOneAndUpdate: jest.fn(),
        distinct: jest.fn(),
    },
    User: {
        findById: jest.fn(),
    },
}));

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn().mockResolvedValue({ levelUps: [], coins: 0, gachaTickets: 0, items: [] }),
}));

jest.mock('../../services/rewardNotificationService', () => ({
    notifyRewardReceived: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/seasonPassHooks', () => ({
    onQuizCompleted: jest.fn().mockResolvedValue(undefined),
}));

function buildAdminQuizTestApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminQuizRoutes);
    app.use(errorHandler);
    return app;
}

describe('Quiz Streak Milestone & Perfect Ticket Anti-Inflation Config', () => {
    const app = buildAdminQuizTestApp();

    beforeEach(() => {
        jest.clearAllMocks();
        configStore.clear();

        (SystemConfig.findOne as jest.Mock).mockImplementation(async (query: { key: string }) => {
            const value = configStore.get(query.key);
            return value !== undefined ? { key: query.key, value } : null;
        });

        (SystemConfig.findOneAndUpdate as jest.Mock).mockImplementation(
            async (query: { key: string }, update: { value?: string; $set?: { value?: string } }) => {
                const value = update.$set?.value ?? update.value ?? '';
                configStore.set(query.key, value);
                return { key: query.key, value };
            }
        );
    });

    describe('quizStreakConfigService', () => {
        it('returns default 3/5/10/15/20 milestones, perfectTickets=1, perfectXpBonus=100, speedBonusCoins=10 when absent', async () => {
            const cfg = await getQuizStreakRewardConfig();
            expect(cfg).toEqual({
                enabled: true,
                milestones: [
                    { streak: 3, bonusCoins: 30 },
                    { streak: 5, bonusCoins: 50 },
                    { streak: 10, bonusCoins: 100 },
                    { streak: 15, bonusCoins: 150 },
                    { streak: 20, bonusCoins: 200 },
                ],
                perfectTickets: 1,
                perfectXpBonus: 100,
                speedBonusCoins: 10,
            });
            expect(DEFAULT_QUIZ_STREAK_REWARD_CONFIG).toEqual(cfg);
        });

        it('falls back safely to defaults when SystemConfig contains malformed JSON', async () => {
            configStore.set('quiz_streak_reward_config', '{broken-json');
            const cfg = await getQuizStreakRewardConfig();
            expect(cfg).toEqual(DEFAULT_QUIZ_STREAK_REWARD_CONFIG);
        });

        it('normalizes milestones sorted ascending by streak and persists JSON in SystemConfig', async () => {
            const saved = await updateQuizStreakRewardConfig({
                enabled: true,
                milestones: [
                    { streak: 10, bonusCoins: 120 },
                    { streak: 3, bonusCoins: 25 },
                    { streak: 5, bonusCoins: 60 },
                ],
                perfectTickets: 0,
                perfectXpBonus: 150,
                speedBonusCoins: 15,
            });

            expect(saved.milestones).toEqual([
                { streak: 3, bonusCoins: 25 },
                { streak: 5, bonusCoins: 60 },
                { streak: 10, bonusCoins: 120 },
            ]);
            expect(saved.perfectTickets).toBe(0);
            expect(configStore.has('quiz_streak_reward_config')).toBe(true);

            const reloaded = await getQuizStreakRewardConfig();
            expect(reloaded).toEqual(saved);
        });
    });

    describe('scoreAnswer with streakConfig', () => {
        const config: QuizStreakRewardConfigDTO = {
            enabled: true,
            milestones: [
                { streak: 3, bonusCoins: 30 },
                { streak: 5, bonusCoins: 50 },
                { streak: 10, bonusCoins: 100 },
                { streak: 15, bonusCoins: 150 },
                { streak: 20, bonusCoins: 200 },
            ],
            perfectTickets: 1,
            perfectXpBonus: 100,
            speedBonusCoins: 15,
        };

        it('awards flat bonusCoins on exact milestone hits and 0 on non-milestone streaks', () => {
            const hit3 = scoreAnswer({
                isCorrect: true,
                effectiveTimeSec: 12,
                previousStreak: 2,
                rewardPerCorrect: 50,
                speedBonusAllowed: true,
                streakConfig: config,
            });
            expect(hit3.streakCount).toBe(3);
            expect(hit3.streakBonusCoins).toBe(30);
            expect(hit3.speedBonusCoins).toBe(0);

            const miss4 = scoreAnswer({
                isCorrect: true,
                effectiveTimeSec: 5,
                previousStreak: 3,
                rewardPerCorrect: 50,
                speedBonusAllowed: true,
                streakConfig: config,
            });
            expect(miss4.streakCount).toBe(4);
            expect(miss4.streakBonusCoins).toBe(0);
            expect(miss4.speedBonusCoins).toBe(15);

            const hit5 = scoreAnswer({
                isCorrect: true,
                effectiveTimeSec: 8,
                previousStreak: 4,
                rewardPerCorrect: 50,
                speedBonusAllowed: true,
                streakConfig: config,
            });
            expect(hit5.streakCount).toBe(5);
            expect(hit5.streakBonusCoins).toBe(50);
            expect(hit5.speedBonusCoins).toBe(15);

            const hit10 = scoreAnswer({
                isCorrect: true,
                effectiveTimeSec: 20,
                previousStreak: 9,
                rewardPerCorrect: 50,
                speedBonusAllowed: true,
                streakConfig: config,
            });
            expect(hit10.streakCount).toBe(10);
            expect(hit10.streakBonusCoins).toBe(100);
        });

        it('awards 0 streakBonusCoins when streakConfig.enabled is false', () => {
            const disabledConfig: QuizStreakRewardConfigDTO = {
                ...config,
                enabled: false,
            };
            const hit3Disabled = scoreAnswer({
                isCorrect: true,
                effectiveTimeSec: 4,
                previousStreak: 2,
                rewardPerCorrect: 50,
                speedBonusAllowed: true,
                streakConfig: disabledConfig,
            });
            expect(hit3Disabled.streakCount).toBe(3);
            expect(hit3Disabled.streakBonusCoins).toBe(0);
            expect(hit3Disabled.speedBonusCoins).toBe(15);
        });
    });

    describe('Review Focus #5: perfectTickets anti-inflation control', () => {
        const perfectAnswers: ScoredAnswer[] = Array.from({ length: 5 }, () => ({
            isCorrect: true,
            answeredAt: new Date(),
            speedBonusCoins: 10,
            streakBonusCoins: 0,
            isSpeedAnswer: true,
        }));

        const mockAttempt = {
            answers: perfectAnswers,
            maxStreak: 5,
            endReason: 'finished',
            totalCorrect: 5,
            baseCoins: 250,
            speedBonusCoins: 50,
            streakBonusCoins: 0,
            coinsEarned: 300,
            xpEarned: 150,
            speedAnswerCount: 5,
            score: 800,
            ticketsEarned: 0,
        } as unknown as IQuizAttempt;

        it('awards ticketsEarned=0 and perfectBonus=null when perfectTickets=0 even on 5/5 perfect run', () => {
            const zeroTicketConfig: QuizStreakRewardConfigDTO = {
                ...DEFAULT_QUIZ_STREAK_REWARD_CONFIG,
                perfectTickets: 0,
                perfectXpBonus: 120,
            };

            const summary = summarizeAttempt({
                answers: perfectAnswers,
                rewardPerCorrect: 50,
                questionsPerAttempt: 5,
                maxStreak: 5,
                endReason: 'finished',
                streakConfig: zeroTicketConfig,
            });

            expect(summary.isPerfect).toBe(true);
            expect(summary.ticketsEarned).toBe(0);
            expect(summary.xpEarned).toBe(5 * 10 + 120);

            const completeRes = buildCompleteResult(mockAttempt, summary, [], false);
            expect(completeRes.perfectBonus).toBeNull();

            const idempotentRes = buildAlreadyCompletedResult(mockAttempt, 5);
            expect(idempotentRes.perfectBonus).toBeNull();
        });

        it('awards 2 tickets and formats banner with "2 Vé Gacha" when perfectTickets=2', () => {
            const twoTicketConfig: QuizStreakRewardConfigDTO = {
                ...DEFAULT_QUIZ_STREAK_REWARD_CONFIG,
                perfectTickets: 2,
                perfectXpBonus: 100,
            };

            const summary = summarizeAttempt({
                answers: perfectAnswers,
                rewardPerCorrect: 50,
                questionsPerAttempt: 5,
                maxStreak: 5,
                endReason: 'finished',
                streakConfig: twoTicketConfig,
            });

            expect(summary.isPerfect).toBe(true);
            expect(summary.ticketsEarned).toBe(2);

            const completeRes = buildCompleteResult(mockAttempt, summary, [], false);
            expect(completeRes.perfectBonus).toEqual({
                tickets: 2,
                message: 'HOÀN HẢO! Nhận thêm 2 Vé Gacha!',
            });
        });
    });

    describe('Service wiring (status, offline pack, finalize)', () => {
        const userId = new mongoose.Types.ObjectId().toString();
        const eventId = new mongoose.Types.ObjectId().toString();
        const attemptId = new mongoose.Types.ObjectId().toString();
        const now = new Date('2026-12-19T10:00:00.000Z');

        it('includes streakRewardConfig in getUserQuizStatus and getOfflineQuizPackForUser', async () => {
            await updateQuizStreakRewardConfig({
                ...DEFAULT_QUIZ_STREAK_REWARD_CONFIG,
                perfectTickets: 0,
                speedBonusCoins: 20,
            });
            (QuizEvent.updateMany as jest.Mock).mockResolvedValue({ modifiedCount: 0 });
            (QuizEvent.findOne as jest.Mock).mockResolvedValue(null);

            const status = await getUserQuizStatus(userId, now);
            expect(status.streakRewardConfig?.perfectTickets).toBe(0);
            expect(status.streakRewardConfig?.speedBonusCoins).toBe(20);

            const pack = await getOfflineQuizPackForUser(userId, now);
            expect(pack.streakRewardConfig?.perfectTickets).toBe(0);
            expect(pack.streakRewardConfig?.speedBonusCoins).toBe(20);
        });

        it('finalizeQuizAttempt grants 0 tickets and returns perfectBonus: null when perfectTickets=0', async () => {
            await updateQuizStreakRewardConfig({
                ...DEFAULT_QUIZ_STREAK_REWARD_CONFIG,
                perfectTickets: 0,
                perfectXpBonus: 80,
            });

            const q1Id = new mongoose.Types.ObjectId();
            const q2Id = new mongoose.Types.ObjectId();
            const attempt = {
                _id: new mongoose.Types.ObjectId(attemptId),
                user: new mongoose.Types.ObjectId(userId),
                quizEvent: new mongoose.Types.ObjectId(eventId),
                status: 'in_progress',
                answeredCount: 2,
                maxStreak: 2,
                answers: [
                    { questionId: q1Id, isCorrect: true, speedBonusCoins: 10, streakBonusCoins: 0, isSpeedAnswer: true, answeredAt: now },
                    { questionId: q2Id, isCorrect: true, speedBonusCoins: 10, streakBonusCoins: 0, isSpeedAnswer: true, answeredAt: now },
                ],
            };
            const mockUser = {
                _id: new mongoose.Types.ObjectId(userId),
                coins: 0,
                gachaTickets: 5,
                save: jest.fn().mockResolvedValue(true),
            };

            (QuizAttempt.findOne as jest.Mock).mockResolvedValue(attempt);
            (QuizEvent.findById as jest.Mock).mockResolvedValue({
                _id: new mongoose.Types.ObjectId(eventId),
                rewardPerCorrect: 50,
                questionsPerAttempt: 2,
            });
            (QuizAttempt.findOneAndUpdate as jest.Mock).mockResolvedValue({
                ...attempt,
                status: 'completed',
                endReason: 'finished',
            });
            (User.findById as jest.Mock).mockResolvedValue(mockUser);

            const res = await finalizeQuizAttempt(userId, attemptId, 'finished', now);
            expect(res.perfectBonus).toBeNull();
            expect(res.xpEarned).toBe(2 * 10 + 80);
            expect(mockUser.gachaTickets).toBe(5);
        });

        it('settleOfflineQuizAttempt applies streakConfig milestones and perfectTickets=0', async () => {
            await updateQuizStreakRewardConfig({
                enabled: true,
                milestones: [{ streak: 3, bonusCoins: 45 }],
                perfectTickets: 0,
                perfectXpBonus: 90,
                speedBonusCoins: 15,
            });

            const topicId = new mongoose.Types.ObjectId();
            const qIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
            const mockUser = {
                _id: new mongoose.Types.ObjectId(userId),
                coins: 0,
                gachaTickets: 2,
                save: jest.fn().mockResolvedValue(true),
            };
            (User.findById as jest.Mock).mockResolvedValue(mockUser);
            (QuizEvent.findById as jest.Mock).mockResolvedValue({
                _id: new mongoose.Types.ObjectId(eventId),
                rewardPerCorrect: 50,
                questionsPerAttempt: 3,
            });
            (QuizQuestion.find as jest.Mock).mockResolvedValue(
                qIds.map((id) => ({ _id: id, correctIndex: 1 }))
            );
            (QuizAttempt.countDocuments as jest.Mock).mockResolvedValue(0);
            (QuizAttempt.create as jest.Mock).mockResolvedValue({
                _id: new mongoose.Types.ObjectId(attemptId),
            });

            const res = await settleOfflineQuizAttempt(
                userId,
                {
                    eventId,
                    topicId: topicId.toString(),
                    startedAt: new Date(now.getTime() - 20_000).toISOString(),
                    completedAt: now.toISOString(),
                    answers: qIds.map((id) => ({ questionId: id.toString(), selectedIndex: 1, timeSpent: 5 })),
                },
                now
            );

            // base: 3*50=150, speed: 3*15=45, streak milestone @3: 45 => total coins = 240
            expect(res.coinsEarned).toBe(240);
            expect(res.xpEarned).toBe(3 * 10 + 90);
            expect(res.ticketsEarned).toBe(0);
            expect(mockUser.gachaTickets).toBe(2);
        });
    });

    describe('Express Admin Routes: GET/PUT /api/admin/quiz/streak-config', () => {
        it('GET returns 200 with default streak config', async () => {
            const res = await request(app).get('/api/admin/quiz/streak-config');
            expect(res.status).toBe(200);
            expect(res.body.config).toEqual(DEFAULT_QUIZ_STREAK_REWARD_CONFIG);
        });

        it('PUT returns 200 on valid payload and persists sorted milestones', async () => {
            const payload: QuizStreakRewardConfigDTO = {
                enabled: true,
                milestones: [
                    { streak: 15, bonusCoins: 180 },
                    { streak: 3, bonusCoins: 35 },
                    { streak: 5, bonusCoins: 55 },
                ],
                perfectTickets: 0,
                perfectXpBonus: 200,
                speedBonusCoins: 25,
            };

            const putRes = await request(app)
                .put('/api/admin/quiz/streak-config')
                .send(payload);
            expect(putRes.status).toBe(200);
            expect(putRes.body.message).toBeTruthy();
            expect(putRes.body.config.milestones).toEqual([
                { streak: 3, bonusCoins: 35 },
                { streak: 5, bonusCoins: 55 },
                { streak: 15, bonusCoins: 180 },
            ]);
            expect(putRes.body.config.perfectTickets).toBe(0);

            const getRes = await request(app).get('/api/admin/quiz/streak-config');
            expect(getRes.status).toBe(200);
            expect(getRes.body.config).toEqual(putRes.body.config);
        });

        it('PUT returns 400 on duplicate streak milestones', async () => {
            const res = await request(app)
                .put('/api/admin/quiz/streak-config')
                .send({
                    enabled: true,
                    milestones: [
                        { streak: 3, bonusCoins: 30 },
                        { streak: 3, bonusCoins: 50 },
                    ],
                    perfectTickets: 1,
                    perfectXpBonus: 100,
                    speedBonusCoins: 10,
                });
            expect(res.status).toBe(400);
        });

        it('PUT returns 400 when perfectTickets is negative (-1)', async () => {
            const res = await request(app)
                .put('/api/admin/quiz/streak-config')
                .send({
                    enabled: true,
                    milestones: [{ streak: 3, bonusCoins: 30 }],
                    perfectTickets: -1,
                    perfectXpBonus: 100,
                    speedBonusCoins: 10,
                });
            expect(res.status).toBe(400);
        });
    });
});
