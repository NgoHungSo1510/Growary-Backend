import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { getJwtSecret } from '../../constants';
import notificationRoutes from '../../routes/notifications';
import { errorHandler } from '../../middleware/errorHandler';
import { Notification, User, SystemConfig } from '../../models';
import {
    notifyRewardReceived,
    notifyRewardBulk,
} from '../../services/rewardNotificationService';
import { checkAndApplyVipRankUp, getUserVipStatus } from '../../services/vipService';

const inMemoryNotifications: Array<{
    _id: mongoose.Types.ObjectId;
    userId: string;
    title: string;
    message: string;
    type: string;
    isRead: boolean;
    relatedId?: string;
    createdAt: Date;
}> = [];

jest.mock('../../models', () => ({
    Notification: {
        create: jest.fn(async (doc: Record<string, unknown>) => {
            const created = {
                _id: new mongoose.Types.ObjectId(),
                userId: String(doc.userId),
                title: String(doc.title),
                message: String(doc.message),
                type: String(doc.type ?? 'system'),
                isRead: false,
                relatedId: doc.relatedId ? String(doc.relatedId) : undefined,
                createdAt: new Date(),
            };
            inMemoryNotifications.push(created);
            return created;
        }),
        insertMany: jest.fn(async (docs: Array<Record<string, unknown>>) => {
            const created = docs.map((doc) => ({
                _id: new mongoose.Types.ObjectId(),
                userId: String(doc.userId),
                title: String(doc.title),
                message: String(doc.message),
                type: String(doc.type ?? 'system'),
                isRead: false,
                relatedId: doc.relatedId ? String(doc.relatedId) : undefined,
                createdAt: new Date(),
            }));
            inMemoryNotifications.push(...created);
            return created;
        }),
        find: jest.fn((query: Record<string, unknown>) => {
            const matchesType = (nType: string, qType: unknown): boolean => {
                if (!qType) return true;
                if (typeof qType === 'string') return nType === qType;
                if (typeof qType === 'object' && qType !== null && '$in' in qType) {
                    const list = (qType as { $in: string[] }).$in;
                    return Array.isArray(list) && list.includes(nType);
                }
                return false;
            };
            const filtered = inMemoryNotifications.filter((n) => {
                if (query.userId && String(n.userId) !== String(query.userId)) return false;
                if (!matchesType(n.type, query.type)) return false;
                if (query.title && n.title !== query.title) return false;
                return true;
            });
            return {
                sort: jest.fn(() => {
                    const sorted = [...filtered].sort(
                        (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
                    );
                    const chain = {
                        skip: jest.fn((s: number) => ({
                            limit: jest.fn(async (l: number) => sorted.slice(s, s + l)),
                        })),
                        then: (resolve: (val: typeof sorted) => void) => resolve(sorted),
                    };
                    return chain;
                }),
            };
        }),
        countDocuments: jest.fn(async (query: Record<string, unknown>) => {
            const matchesType = (nType: string, qType: unknown): boolean => {
                if (!qType) return true;
                if (typeof qType === 'string') return nType === qType;
                if (typeof qType === 'object' && qType !== null && '$in' in qType) {
                    const list = (qType as { $in: string[] }).$in;
                    return Array.isArray(list) && list.includes(nType);
                }
                return false;
            };
            return inMemoryNotifications.filter((n) => {
                if (query.userId && String(n.userId) !== String(query.userId)) return false;
                if (!matchesType(n.type, query.type)) return false;
                return true;
            }).length;
        }),
    },
    NotificationConfig: {
        find: jest.fn(),
    },
    User: {
        findById: jest.fn(),
        findByIdAndUpdate: jest.fn(),
    },
    SystemConfig: {
        findOne: jest.fn(),
    },
    ShopEvent: {
        findOne: jest.fn(),
    },
}));

const createApp = () => {
    const app = express();
    app.use(express.json());
    app.use('/api/notifications', notificationRoutes);
    app.use(errorHandler);
    return app;
};

describe('Reward Notification Service & Mailbox API', () => {
    const app = createApp();
    const validUserId = new mongoose.Types.ObjectId().toString();
    const userToken = jwt.sign({ userId: validUserId, role: 'user' }, getJwtSecret());

    beforeEach(() => {
        jest.clearAllMocks();
        inMemoryNotifications.length = 0;
        (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
        (User.findById as jest.Mock).mockImplementation((id: string) => {
            const doc = {
                _id: id,
                username: 'mailbox_hero',
                role: 'user',
                vipTier: 0,
                totalCoinsSpent: 35000,
                monthlySpending: 35000,
                pendingCashback: 0,
                claimedVipTiers: [] as number[],
                coins: 1000,
                gachaTickets: 0,
                save: jest.fn().mockResolvedValue(true),
            };
            return {
                ...doc,
                select: jest.fn().mockResolvedValue(doc),
                then: (resolve: (val: typeof doc) => void) => resolve(doc),
            };
        });
    });

    it("should persist reward notification with type 'reward' and never throw on invalid userId", async () => {
        await notifyRewardReceived({
            userId: validUserId,
            title: '🎉 Phần thưởng Boss',
            message: 'Bạn nhận được +500 Xu và +1 Vé Gacha!',
            relatedId: 'boss_001',
        });

        expect(Notification.create).toHaveBeenCalledTimes(1);
        expect(Notification.create).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: validUserId,
                title: '🎉 Phần thưởng Boss',
                message: 'Bạn nhận được +500 Xu và +1 Vé Gacha!',
                type: 'reward',
                relatedId: 'boss_001',
            })
        );

        await expect(
            notifyRewardReceived({
                userId: 'not-a-valid-object-id',
                title: 'Invalid user',
                message: 'Should be ignored safely',
            })
        ).resolves.toBeUndefined();

        expect(Notification.create).toHaveBeenCalledTimes(1);

        const secondUserId = new mongoose.Types.ObjectId().toString();
        await notifyRewardBulk([
            {
                userId: validUserId,
                title: '🖼️ Mốc Bộ Sưu Tập',
                message: 'Nhận +100 Xu',
            },
            {
                userId: 'bad-id',
                title: 'Skip me',
                message: 'Bad userId',
            },
            {
                userId: secondUserId,
                title: '🖼️ Mốc Bộ Sưu Tập',
                message: 'Nhận +100 Xu',
            },
        ]);

        expect(Notification.insertMany).toHaveBeenCalledTimes(1);
        const bulkArg = (Notification.insertMany as jest.Mock).mock.calls[0][0];
        expect(bulkArg).toHaveLength(2);
        expect(bulkArg.every((item: { type: string }) => item.type === 'reward')).toBe(true);
    });

    it('should filter GET /api/notifications?type=reward to return only reward notifications', async () => {
        await notifyRewardReceived({
            userId: validUserId,
            title: '🎁 Thưởng Quiz',
            message: 'Nhận +150 Xu',
        });
        await Notification.create({
            userId: validUserId,
            title: '📢 Bảo trì',
            message: 'Thông báo hệ thống',
            type: 'system',
        });

        const rewardRes = await request(app)
            .get('/api/notifications?type=reward')
            .set('Authorization', `Bearer ${userToken}`);

        expect(rewardRes.status).toBe(200);
        expect(rewardRes.body.notifications).toHaveLength(1);
        expect(rewardRes.body.notifications[0].type).toBe('reward');
        expect(rewardRes.body.notifications[0].title).toBe('🎁 Thưởng Quiz');

        const invalidRes = await request(app)
            .get('/api/notifications?type=invalid_type')
            .set('Authorization', `Bearer ${userToken}`);

        expect(invalidRes.status).toBe(400);
    });

    it('should filter GET /api/notifications?type=system,approval,event,penalty and exclude reward notifications', async () => {
        await notifyRewardReceived({
            userId: validUserId,
            title: '🎁 Thưởng Quiz',
            message: 'Nhận +150 Xu',
        });
        await Notification.create({
            userId: validUserId,
            title: '📢 Bảo trì',
            message: 'Thông báo hệ thống',
            type: 'system',
        });
        await Notification.create({
            userId: validUserId,
            title: '✅ Duyệt nhiệm vụ',
            message: 'Nhiệm vụ đã duyệt',
            type: 'approval',
        });
        await Notification.create({
            userId: validUserId,
            title: '🔥 Sự kiện cuối tuần',
            message: 'Double Cashback',
            type: 'event',
        });
        await Notification.create({
            userId: validUserId,
            title: '⚠️ Trễ hạn',
            message: 'Bị trừ điểm',
            type: 'penalty',
        });

        const sysRes = await request(app)
            .get('/api/notifications?type=system,approval,event,penalty')
            .set('Authorization', `Bearer ${userToken}`);

        expect(sysRes.status).toBe(200);
        expect(sysRes.body.notifications).toHaveLength(4);
        const returnedTypes = sysRes.body.notifications.map((n: { type: string }) => n.type);
        expect(returnedTypes).not.toContain('reward');
        expect(returnedTypes).toEqual(expect.arrayContaining(['system', 'approval', 'event', 'penalty']));

        const mixedInvalidRes = await request(app)
            .get('/api/notifications?type=system,unknown')
            .set('Authorization', `Bearer ${userToken}`);

        expect(mixedInvalidRes.status).toBe(400);
    });

    it("should preserve VIP rank-up history lookup title while using type 'reward'", async () => {
        const vipUser = {
            _id: validUserId,
            vipTier: 0,
            totalCoinsSpent: 35000,
            claimedVipTiers: [] as number[],
            coins: 500,
            gachaTickets: 0,
            save: jest.fn().mockResolvedValue(true),
        };

        const rankUp = await checkAndApplyVipRankUp(vipUser);
        expect(rankUp.newVipTier?.tier).toBe(1);
        expect(Notification.create).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: validUserId,
                title: 'Chúc Mừng! Bạn Đã Lên Hạng!',
                type: 'reward',
            })
        );

        const vipStatus = await getUserVipStatus(validUserId);
        expect(vipStatus.history.length).toBeGreaterThanOrEqual(1);
        expect(vipStatus.history[0].tierName).toBe('Thương Nhân');
        expect(inMemoryNotifications.every((n) => n.type === 'reward')).toBe(true);
    });
});
