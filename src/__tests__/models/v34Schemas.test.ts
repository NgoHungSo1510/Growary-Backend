import mongoose from 'mongoose';
import {
    AvatarFrame,
    GachaWeeklyEvent,
    QuizEvent,
    QuizRewardQueue,
} from '../../models';
import {
    createAvatarFrameSchema,
    listAvatarFramesQuerySchema,
    updateAvatarFrameSchema,
} from '../../validators/avatarFrameValidator';
import { confirmPendingQuizSlotSchema } from '../../validators/weeklyRewardPoolValidator';
import {
    createQuizEventSchema,
    updateQuizEventSchema,
    updateQuizStreakConfigSchema,
} from '../../validators/quizValidator';

describe('V3.4 Schemas, Models & Validators Foundation', () => {
    const validIdA = new mongoose.Types.ObjectId();
    const validIdB = new mongoose.Types.ObjectId();
    const validIdC = new mongoose.Types.ObjectId();

    const sampleRewards = {
        top1: {
            box: { boxId: validIdA, name: 'Rương Huyền Thoại', rarity: 'legendary', color: '#F59E0B' },
            coins: 500,
            xp: 300,
            tickets: 3,
            frame: null,
        },
        top2: {
            box: { boxId: validIdB, name: 'Rương Sử Thi', rarity: 'epic', color: '#A855F7' },
            coins: 300,
            xp: 200,
            tickets: 2,
            frame: null,
        },
        top3: {
            box: { boxId: validIdC, name: 'Rương Hiếm', rarity: 'rare', color: '#3B82F6' },
            coins: 150,
            xp: 100,
            tickets: 1,
            frame: null,
        },
    };

    describe('AvatarFrame VIP sourcePool', () => {
        it('accepts sourcePool: "vip" on AvatarFrame model', () => {
            const frame = new AvatarFrame({
                frameId: 'frame_vip_hoang_gia',
                name: 'Khung Hoàng Gia',
                rarity: 'legend',
                sourcePool: 'vip',
                visualMode: 'animated',
                colors: ['#F9A825', '#FDE047'],
                animationType: 'spin',
                badgeIcon: '💎',
            });

            expect(frame.validateSync()).toBeUndefined();
            expect(frame.sourcePool).toBe('vip');
        });

        it('rejects unknown sourcePool on AvatarFrame model', () => {
            const frame = new AvatarFrame({
                frameId: 'frame_unknown_pool',
                name: 'Invalid Pool Frame',
                rarity: 'common',
                sourcePool: 'unknown_pool' as unknown as 'vip',
                visualMode: 'solid',
                colors: ['#9E9E9E'],
            });

            const err = frame.validateSync();
            expect(err).toBeDefined();
            expect(err?.errors.sourcePool).toBeDefined();
        });

        it('accepts "vip" and rejects unknown pool in avatarFrameValidator schemas', () => {
            const createOk = createAvatarFrameSchema.safeParse({
                frameId: 'frame_vip_lu_khach',
                name: 'Khung Lữ Khách',
                rarity: 'common',
                sourcePool: 'vip',
                visualMode: 'solid',
                colors: ['#9E9E9E'],
            });
            expect(createOk.success).toBe(true);

            const updateOk = updateAvatarFrameSchema.safeParse({ sourcePool: 'vip' });
            expect(updateOk.success).toBe(true);

            const queryOk = listAvatarFramesQuerySchema.safeParse({ sourcePool: 'vip' });
            expect(queryOk.success).toBe(true);

            const badPool = createAvatarFrameSchema.safeParse({
                frameId: 'frame_bad_pool',
                name: 'Khung Lỗi',
                rarity: 'common',
                sourcePool: 'invalid_pool',
                visualMode: 'solid',
                colors: ['#9E9E9E'],
            });
            expect(badPool.success).toBe(false);
        });
    });

    describe('QuizRewardQueue Model', () => {
        it('validates queued, pending_confirm (with pendingProfile), and consumed documents cleanly with timestamps', () => {
            const queuedDoc = new QuizRewardQueue({
                status: 'queued',
                source: 'auto_weekly',
                weeklyRewards: sampleRewards,
            });
            expect(queuedDoc.validateSync()).toBeUndefined();
            expect(queuedDoc.status).toBe('queued');
            expect(queuedDoc.source).toBe('auto_weekly');
            expect(queuedDoc.pendingProfile).toBeNull();
            expect(queuedDoc.quizEventId).toBeNull();
            expect(queuedDoc.consumedAt).toBeNull();

            const pendingDoc = new QuizRewardQueue({
                status: 'pending_confirm',
                source: 'manual_fast_create',
                weeklyRewards: sampleRewards,
                pendingProfile: {
                    questionsPerAttempt: 8,
                    rewardPerCorrect: 70,
                    topicIds: [validIdA, validIdB, validIdC],
                    topicNames: ['Lịch sử', 'Địa lý', 'Tiếng Anh'],
                },
            });
            expect(pendingDoc.validateSync()).toBeUndefined();
            expect(pendingDoc.status).toBe('pending_confirm');
            expect(pendingDoc.pendingProfile?.questionsPerAttempt).toBe(8);
            expect(pendingDoc.pendingProfile?.rewardPerCorrect).toBe(70);
            expect(pendingDoc.pendingProfile?.topicIds).toHaveLength(3);
            expect(pendingDoc.pendingProfile?.topicNames).toEqual(['Lịch sử', 'Địa lý', 'Tiếng Anh']);

            const consumedAt = new Date('2026-12-21T00:05:00.000Z');
            const consumedDoc = new QuizRewardQueue({
                status: 'consumed',
                source: 'manual_queue',
                weeklyRewards: sampleRewards,
                quizEventId: validIdA,
                quizEventTitle: 'Cuộc Thi Tri Thức Tuần 51',
                consumedAt,
            });
            expect(consumedDoc.validateSync()).toBeUndefined();
            expect(consumedDoc.status).toBe('consumed');
            expect(consumedDoc.quizEventId?.toString()).toBe(validIdA.toString());
            expect(consumedDoc.quizEventTitle).toBe('Cuộc Thi Tri Thức Tuần 51');
            expect(consumedDoc.consumedAt?.toISOString()).toBe(consumedAt.toISOString());

            expect(QuizRewardQueue.schema.path('createdAt')).toBeDefined();
            expect(QuizRewardQueue.schema.path('updatedAt')).toBeDefined();
        });

        it('rejects invalid status and declares compound index { status: 1, createdAt: 1 }', () => {
            const invalidDoc = new QuizRewardQueue({
                status: 'expired' as unknown as 'queued',
                source: 'auto_weekly',
                weeklyRewards: sampleRewards,
            });
            const err = invalidDoc.validateSync();
            expect(err).toBeDefined();
            expect(err?.errors.status).toBeDefined();

            const indexes = QuizRewardQueue.schema.indexes();
            const hasQueueIndex = indexes.some(
                ([fields]) => fields.status === 1 && fields.createdAt === 1
            );
            expect(hasQueueIndex).toBe(true);
        });
    });

    describe('GachaWeeklyEvent & QuizEvent distributedWinners and QuizEvent.topicIds', () => {
        const winners = [
            { rank: 1 as const, userId: validIdA, username: 'alice', score: 980 },
            { rank: 2 as const, userId: validIdB, username: 'bob', score: 850 },
            { rank: 3 as const, userId: validIdC, username: 'charlie', score: 720 },
        ];

        it('persists distributedWinners on GachaWeeklyEvent and validates winner rank', () => {
            const gachaEvent = new GachaWeeklyEvent({
                weekStart: '2026-12-14',
                weekEnd: '2026-12-20',
                weeklyRewards: sampleRewards,
                isDistributed: true,
                distributedAt: new Date(),
                distributedWinners: winners,
            });

            expect(gachaEvent.validateSync()).toBeUndefined();
            const plain = gachaEvent.toObject();
            expect(plain.distributedWinners).toHaveLength(3);
            expect(plain.distributedWinners?.[0].rank).toBe(1);
            expect(plain.distributedWinners?.[0].userId.toString()).toBe(validIdA.toString());
            expect(plain.distributedWinners?.[0].username).toBe('alice');
            expect(plain.distributedWinners?.[0].score).toBe(980);

            const badWinnerEvent = new GachaWeeklyEvent({
                weekStart: '2026-12-14',
                weekEnd: '2026-12-20',
                distributedWinners: [
                    { rank: 4 as unknown as 1, userId: validIdA, username: 'alice', score: 100 },
                ],
            });
            expect(badWinnerEvent.validateSync()).toBeDefined();
        });

        it('persists distributedWinners and topicIds: ObjectId[] on QuizEvent', () => {
            const quizEvent = new QuizEvent({
                title: 'Cuộc Thi Tri Thức Tuần 51',
                startTime: new Date('2026-12-14T00:00:00.000Z'),
                endTime: new Date('2026-12-20T23:59:59.000Z'),
                isWeekly: true,
                weekStart: '2026-12-14',
                weekEnd: '2026-12-20',
                weeklyRewards: sampleRewards,
                topicIds: [validIdA, validIdB],
                isDistributed: true,
                distributedAt: new Date(),
                distributedWinners: winners,
            });

            expect(quizEvent.validateSync()).toBeUndefined();
            const plain = quizEvent.toObject();
            expect(plain.topicIds).toHaveLength(2);
            expect(plain.topicIds?.[0]).toBeInstanceOf(mongoose.Types.ObjectId);
            expect(plain.topicIds?.[0].toString()).toBe(validIdA.toString());
            expect(plain.distributedWinners).toHaveLength(3);
            expect(plain.distributedWinners?.[1].username).toBe('bob');
            expect(plain.distributedWinners?.[2].score).toBe(720);
        });
    });

    describe('Zod Validators for Quiz Streak Config, topicIds & Pending Slot Confirm', () => {
        it('accepts valid updateQuizStreakConfigSchema payload including perfectTickets: 0', () => {
            const parsed = updateQuizStreakConfigSchema.safeParse({
                enabled: true,
                milestones: [
                    { streak: 3, bonusCoins: 30 },
                    { streak: 5, bonusCoins: 50 },
                    { streak: 10, bonusCoins: 100 },
                ],
                perfectTickets: 0,
                perfectXpBonus: 100,
                speedBonusCoins: 10,
            });
            expect(parsed.success).toBe(true);
        });

        it('rejects duplicate milestone streak, streak < 2, and perfectTickets < 0', () => {
            const duplicateStreak = updateQuizStreakConfigSchema.safeParse({
                enabled: true,
                milestones: [
                    { streak: 3, bonusCoins: 30 },
                    { streak: 3, bonusCoins: 60 },
                ],
                perfectTickets: 1,
                perfectXpBonus: 100,
                speedBonusCoins: 10,
            });
            expect(duplicateStreak.success).toBe(false);

            const streakTooLow = updateQuizStreakConfigSchema.safeParse({
                enabled: true,
                milestones: [{ streak: 1, bonusCoins: 10 }],
                perfectTickets: 1,
                perfectXpBonus: 100,
                speedBonusCoins: 10,
            });
            expect(streakTooLow.success).toBe(false);

            const negativeTickets = updateQuizStreakConfigSchema.safeParse({
                enabled: true,
                milestones: [{ streak: 3, bonusCoins: 30 }],
                perfectTickets: -1,
                perfectXpBonus: 100,
                speedBonusCoins: 10,
            });
            expect(negativeTickets.success).toBe(false);
        });

        it('accepts valid optional topicIds and rejects invalid ObjectIds in create/update QuizEvent schemas', () => {
            const createOk = createQuizEventSchema.safeParse({
                title: 'Cuộc Thi Tổng Hợp',
                startTime: '2026-12-21T00:00:00.000Z',
                endTime: '2026-12-27T23:59:59.000Z',
                topicIds: [validIdA.toString(), validIdB.toString()],
            });
            expect(createOk.success).toBe(true);

            const createBad = createQuizEventSchema.safeParse({
                title: 'Cuộc Thi Lỗi Topic',
                startTime: '2026-12-21T00:00:00.000Z',
                endTime: '2026-12-27T23:59:59.000Z',
                topicIds: ['not-an-object-id'],
            });
            expect(createBad.success).toBe(false);

            const updateOk = updateQuizEventSchema.safeParse({
                topicIds: [validIdC.toString()],
            });
            expect(updateOk.success).toBe(true);

            const updateBad = updateQuizEventSchema.safeParse({
                topicIds: ['bad-id'],
            });
            expect(updateBad.success).toBe(false);
        });

        it('validates confirmPendingQuizSlotSchema for empty body, valid overrides, and rejects invalid IDs', () => {
            expect(confirmPendingQuizSlotSchema.safeParse({}).success).toBe(true);
            expect(
                confirmPendingQuizSlotSchema.safeParse({
                    slotId: validIdA.toString(),
                    questionsPerAttempt: 8,
                    rewardPerCorrect: 70,
                    topicIds: [validIdB.toString()],
                }).success
            ).toBe(true);
            expect(
                confirmPendingQuizSlotSchema.safeParse({
                    slotId: 'invalid-slot-id',
                }).success
            ).toBe(false);
        });
    });
});
