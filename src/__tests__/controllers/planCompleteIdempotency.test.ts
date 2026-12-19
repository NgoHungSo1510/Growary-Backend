import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import planRoutes from '../../routes/plans';
import { errorHandler } from '../../middleware/errorHandler';
import { getJwtSecret } from '../../constants';
import { DailyPlan, User, Journal, ProcessedAction } from '../../models';

interface StoredProcessedAction {
    idempotencyKey: string;
    userId: string;
    actionType: string;
    processedAt: Date;
}

const processedActionStore: StoredProcessedAction[] = [];

jest.mock('../../models', () => ({
    DailyPlan: {
        findOne: jest.fn(),
        findById: jest.fn(),
        create: jest.fn(),
    },
    User: {
        findById: jest.fn(),
        find: jest.fn(),
    },
    Journal: {
        findOneAndUpdate: jest.fn(),
    },
    ProcessedAction: {
        findOne: jest.fn(),
        create: jest.fn(),
        deleteOne: jest.fn(),
    },
    Notification: {
        insertMany: jest.fn(),
        create: jest.fn(),
    },
    SystemConfig: {
        findOne: jest.fn().mockResolvedValue(null),
    },
    PenaltyConfig: {
        findOne: jest.fn().mockResolvedValue(null),
    },
    Level: {
        find: jest.fn().mockReturnValue({
            sort: jest.fn().mockReturnValue({
                populate: jest.fn().mockResolvedValue([]),
            }),
        }),
    },
    MilestoneReward: {
        find: jest.fn().mockReturnValue({
            populate: jest.fn().mockResolvedValue([]),
        }),
    },
    BossEvent: {
        find: jest.fn().mockResolvedValue([]),
    },
    BossRecord: {
        findOne: jest.fn().mockResolvedValue(null),
    },
}));

jest.mock('../../services/seasonPassHooks', () => ({
    onTaskCompleted: jest.fn().mockResolvedValue(undefined),
    onDailyStreakAchieved: jest.fn().mockResolvedValue(undefined),
}));

const createTestApp = () => {
    const app = express();
    app.use(express.json());
    app.use('/api/plans', planRoutes);
    app.use(errorHandler);
    return app;
};

describe('Task 7: Shared ProcessedAction Idempotency (Online Complete <-> Offline Sync)', () => {
    const app = createTestApp();
    const secret = getJwtSecret();
    const userId = new mongoose.Types.ObjectId().toString();
    const planId = new mongoose.Types.ObjectId().toString();
    const userToken = jwt.sign({ userId, role: 'user' }, secret);

    let mockUser: {
        _id: string;
        username: string;
        role: string;
        coins: number;
        xp: number;
        level: number;
        currentPoints: number;
        totalPointsEarned: number;
        currentStreak: number;
        longestStreak: number;
        save: jest.Mock;
    };

    let mockPlan: {
        _id: string;
        user: string;
        date: Date;
        isDailyScoreCalculated: boolean;
        tasks: Array<{
            _id: mongoose.Types.ObjectId;
            title: string;
            pointsReward: number;
            coinReward: number;
            isCustomTask: boolean;
            adminApprovalStatus: 'approved' | 'pending' | 'rejected';
            isCompleted: boolean;
            completedAt?: Date;
            proofImageUrl?: string;
        }>;
        save: jest.Mock;
    };

    beforeEach(() => {
        jest.clearAllMocks();
        processedActionStore.length = 0;

        mockUser = {
            _id: userId,
            username: 'option_b_runner',
            role: 'user',
            coins: 100,
            xp: 50,
            level: 1,
            currentPoints: 200,
            totalPointsEarned: 200,
            currentStreak: 1,
            longestStreak: 3,
            save: jest.fn().mockResolvedValue(true),
        };

        mockPlan = {
            _id: planId,
            user: userId,
            date: new Date(),
            isDailyScoreCalculated: false,
            tasks: [
                {
                    _id: new mongoose.Types.ObjectId(),
                    title: 'Đọc sách 20 phút',
                    pointsReward: 30,
                    coinReward: 15,
                    isCustomTask: false,
                    adminApprovalStatus: 'approved',
                    isCompleted: false,
                },
            ],
            save: jest.fn().mockResolvedValue(true),
        };

        (User.findById as jest.Mock).mockReturnValue({
            ...mockUser,
            select: jest.fn().mockResolvedValue(mockUser),
            then: (resolve: (v: unknown) => void) => resolve(mockUser),
        });

        (DailyPlan.findOne as jest.Mock).mockResolvedValue(mockPlan);
        (Journal.findOneAndUpdate as jest.Mock).mockResolvedValue({});

        (ProcessedAction.findOne as jest.Mock).mockImplementation(
            async (query: { idempotencyKey?: string; userId?: string }) => {
                return (
                    processedActionStore.find(
                        (doc) =>
                            doc.idempotencyKey === query.idempotencyKey &&
                            (!query.userId || String(doc.userId) === String(query.userId))
                    ) ?? null
                );
            }
        );

        (ProcessedAction.create as jest.Mock).mockImplementation(
            async (payload: {
                idempotencyKey: string;
                userId: string;
                actionType: string;
                processedAt?: Date;
            }) => {
                const exists = processedActionStore.some(
                    (doc) => doc.idempotencyKey === payload.idempotencyKey
                );
                if (exists) {
                    const err = Object.assign(new Error('E11000 duplicate key error'), {
                        code: 11000,
                    });
                    throw err;
                }
                const record: StoredProcessedAction = {
                    idempotencyKey: payload.idempotencyKey,
                    userId: String(payload.userId),
                    actionType: payload.actionType,
                    processedAt: payload.processedAt ?? new Date(),
                };
                processedActionStore.push(record);
                return record;
            }
        );

        (ProcessedAction.deleteOne as jest.Mock).mockImplementation(
            async (query: { idempotencyKey?: string; userId?: string }) => {
                const idx = processedActionStore.findIndex(
                    (doc) =>
                        doc.idempotencyKey === query.idempotencyKey &&
                        (!query.userId || String(doc.userId) === String(query.userId))
                );
                if (idx >= 0) {
                    processedActionStore.splice(idx, 1);
                    return { deletedCount: 1 };
                }
                return { deletedCount: 0 };
            }
        );
    });

    it('records ProcessedAction on online PATCH complete and skips duplicate in subsequent offline-sync (zero double-credit)', async () => {
        const onlineRes = await request(app)
            .patch(`/api/plans/${planId}/tasks/0/complete`)
            .set('Authorization', `Bearer ${userToken}`)
            .send({ isCompleted: true, idempotencyKey: 'idem_race_001' });

        expect(onlineRes.status).toBe(200);
        expect(onlineRes.body.plan.tasks[0].isCompleted).toBe(true);
        expect(onlineRes.body.grantedRewards).toBeDefined();
        expect(mockUser.coins).toBe(115);
        expect(mockUser.currentPoints).toBe(230);
        expect(mockUser.totalPointsEarned).toBe(230);

        expect(processedActionStore).toHaveLength(1);
        expect(processedActionStore[0]).toMatchObject({
            idempotencyKey: 'idem_race_001',
            userId,
            actionType: 'COMPLETE_TASK',
        });

        // Simulate mobile client aborting at 2.0s while server finished at 2.1s,
        // then flushing the offline queue with the exact same idempotencyKey
        const syncRes = await request(app)
            .post('/api/plans/offline-sync')
            .set('Authorization', `Bearer ${userToken}`)
            .send({
                actions: [
                    {
                        idempotencyKey: 'idem_race_001',
                        type: 'COMPLETE_TASK',
                        clientTimestamp: new Date().toISOString(),
                        payload: { planId, taskIndex: 0 },
                    },
                ],
            });

        expect(syncRes.status).toBe(200);
        expect(syncRes.body.results).toHaveLength(1);
        expect(syncRes.body.results[0]).toMatchObject({
            idempotencyKey: 'idem_race_001',
            status: 'duplicate_skipped',
        });
        expect(mockUser.coins).toBe(115);
        expect(mockUser.currentPoints).toBe(230);
        expect(mockUser.totalPointsEarned).toBe(230);
    });

    it('returns 200 with alreadyProcessed: true and grants zero extra rewards on duplicate online PATCH', async () => {
        const firstRes = await request(app)
            .patch(`/api/plans/${planId}/tasks/0/complete`)
            .set('Authorization', `Bearer ${userToken}`)
            .send({ isCompleted: true, idempotencyKey: 'idem_dup_online_001' });

        expect(firstRes.status).toBe(200);
        expect(mockUser.coins).toBe(115);
        expect(mockUser.currentPoints).toBe(230);

        const secondRes = await request(app)
            .patch(`/api/plans/${planId}/tasks/0/complete`)
            .set('Authorization', `Bearer ${userToken}`)
            .send({ isCompleted: true, idempotencyKey: 'idem_dup_online_001' });

        expect(secondRes.status).toBe(200);
        expect(secondRes.body.alreadyProcessed).toBe(true);
        expect(secondRes.body.plan).toBeDefined();
        expect(secondRes.body.grantedRewards).toBeUndefined();
        expect(mockUser.coins).toBe(115);
        expect(mockUser.currentPoints).toBe(230);
    });

    it('handles concurrent E11000 race on ProcessedAction.create gracefully as alreadyProcessed: true', async () => {
        (ProcessedAction.findOne as jest.Mock).mockResolvedValueOnce(null);
        const dupErr = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
        (ProcessedAction.create as jest.Mock).mockRejectedValueOnce(dupErr);

        const res = await request(app)
            .patch(`/api/plans/${planId}/tasks/0/complete`)
            .set('Authorization', `Bearer ${userToken}`)
            .send({ isCompleted: true, idempotencyKey: 'idem_e11000_race' });

        expect(res.status).toBe(200);
        expect(res.body.alreadyProcessed).toBe(true);
        expect(res.body.plan).toBeDefined();
        expect(mockUser.coins).toBe(100);
    });

    it('rolls back ProcessedAction when task completion fails before committing so retry succeeds', async () => {
        // Attempt with invalid task index 99 -> fails with 400
        const failedRes = await request(app)
            .patch(`/api/plans/${planId}/tasks/99/complete`)
            .set('Authorization', `Bearer ${userToken}`)
            .send({ isCompleted: true, idempotencyKey: 'idem_rollback_001' });

        expect(failedRes.status).toBe(400);
        expect(ProcessedAction.create).toHaveBeenCalledTimes(1);
        expect(ProcessedAction.deleteOne).toHaveBeenCalledTimes(1);
        expect(processedActionStore).toHaveLength(0);

        // Now retry with the SAME idempotencyKey and valid task index 0 -> succeeds!
        const retryRes = await request(app)
            .patch(`/api/plans/${planId}/tasks/0/complete`)
            .set('Authorization', `Bearer ${userToken}`)
            .send({ isCompleted: true, idempotencyKey: 'idem_rollback_001' });

        expect(retryRes.status).toBe(200);
        expect(retryRes.body.alreadyProcessed).toBeUndefined();
        expect(retryRes.body.plan.tasks[0].isCompleted).toBe(true);
        expect(mockUser.coins).toBe(115);
        expect(processedActionStore).toHaveLength(1);
    });

    it('rolls back ProcessedAction on transient DB error during plan lookup', async () => {
        (DailyPlan.findOne as jest.Mock).mockRejectedValueOnce(new Error('DB connection reset'));

        const errRes = await request(app)
            .patch(`/api/plans/${planId}/tasks/0/complete`)
            .set('Authorization', `Bearer ${userToken}`)
            .send({ isCompleted: true, idempotencyKey: 'idem_db_err_001' });

        expect(errRes.status).toBe(500);
        expect(ProcessedAction.create).toHaveBeenCalledTimes(1);
        expect(ProcessedAction.deleteOne).toHaveBeenCalledTimes(1);
        expect(processedActionStore).toHaveLength(0);
    });

    it('rejects empty or overlong idempotencyKey in completeTaskSchema validation', async () => {
        const emptyRes = await request(app)
            .patch(`/api/plans/${planId}/tasks/0/complete`)
            .set('Authorization', `Bearer ${userToken}`)
            .send({ isCompleted: true, idempotencyKey: '   ' });
        expect(emptyRes.status).toBe(400);

        const tooLongRes = await request(app)
            .patch(`/api/plans/${planId}/tasks/0/complete`)
            .set('Authorization', `Bearer ${userToken}`)
            .send({ isCompleted: true, idempotencyKey: 'a'.repeat(121) });
        expect(tooLongRes.status).toBe(400);
    });
});
