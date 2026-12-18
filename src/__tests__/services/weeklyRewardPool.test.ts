import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import {
    DEFAULT_WEEKLY_REWARD_POOL_CONFIG,
    generateUnifiedWeeklyRewards,
    getWeeklyRewardPoolConfig,
    grantWeeklyTierFrameSuffix,
    pickTwoLayerWeeklyChest,
    previewRollWeeklyRewards,
    updateWeeklyRewardPoolConfig,
} from '../../services/weeklyRewardPoolService';
import {
    previewWeeklyRewardPoolSchema,
    updateWeeklyRewardPoolSchema,
} from '../../validators/weeklyRewardPoolValidator';
import { quizWeeklyRewardsSchema } from '../../validators/quizValidator';
import adminWeeklyRewardPoolRoutes from '../../routes/admin/weeklyRewardPool';
import { errorHandler } from '../../middleware/errorHandler';
import { distributeWeeklyGachaRewards } from '../../jobs/gachaWeeklyJob';
import { distributeWeeklyQuizRewards } from '../../services/quizWeeklyService';
import { toQuizEventDTO } from '../../services/quizEventLifecycleService';
import {
    AvatarFrame,
    GachaLeaderboard,
    GachaWeeklyEvent,
    MysteryBox,
    Notification,
    QuizAttempt,
    QuizEvent,
    SystemConfig,
    User,
    UserInventory,
} from '../../models';

jest.mock('../../models', () => ({
    AvatarFrame: {
        find: jest.fn(),
        findOne: jest.fn(),
    },
    MysteryBox: {
        find: jest.fn(),
        findOne: jest.fn(),
    },
    SystemConfig: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    GachaWeeklyEvent: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
        find: jest.fn(),
    },
    GachaLeaderboard: {
        find: jest.fn(),
    },
    QuizEvent: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
        find: jest.fn(),
    },
    QuizAttempt: {
        aggregate: jest.fn(),
    },
    User: {
        find: jest.fn(),
        findById: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findOneAndUpdate: jest.fn(),
        countDocuments: jest.fn(),
        aggregate: jest.fn(),
    },
    UserInventory: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    Notification: {
        create: jest.fn().mockResolvedValue({}),
    },
    Level: {
        find: jest.fn().mockReturnValue({
            sort: jest.fn().mockReturnValue({
                populate: jest.fn().mockResolvedValue([]),
            }),
        }),
    },
}));

function makeSeededRng(seed = 123456789): () => number {
    let state = seed >>> 0;
    return () => {
        state = (1664525 * state + 1013904223) >>> 0;
        return state / 0x100000000;
    };
}

describe('Weekly Reward Pool Service (Two-Layer Shared Pool)', () => {
    const activeBoxes = [
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Gỗ', rarity: 'common', isActive: true },
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Lam', rarity: 'rare', isActive: true },
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Sử Thi', rarity: 'epic', isActive: true },
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Huyền Thoại', rarity: 'legendary', isActive: true },
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Khóa', rarity: 'legendary', isActive: false },
    ];

    const eventFrames = [
        {
            frameId: 'frame_ev_legend_1',
            name: 'Vương Miện Tuần',
            rarity: 'legend',
            sourcePool: 'event',
            visualMode: 'animated',
            colors: ['#F59E0B', '#EF4444'],
            animationType: 'spin',
            isActive: true,
        },
        {
            frameId: 'frame_ev_epic_1',
            name: 'Hào Khí Sử Thi',
            rarity: 'epic',
            sourcePool: 'event',
            visualMode: 'themed',
            colors: ['#A855F7', '#EC4899', '#FDE047'],
            animationType: 'none',
            isActive: true,
        },
        {
            frameId: 'frame_ev_rare_1',
            name: 'Song Sắc Lam Vàng',
            rarity: 'rare',
            sourcePool: 'event',
            visualMode: 'split',
            colors: ['#3B82F6', '#F59E0B'],
            animationType: 'none',
            isActive: true,
        },
        {
            frameId: 'frame_ev_common_1',
            name: 'Sắc Ngọc Bích',
            rarity: 'common',
            sourcePool: 'event',
            visualMode: 'solid',
            colors: ['#10B981'],
            animationType: 'none',
            isActive: true,
        },
    ];

    beforeEach(() => {
        jest.clearAllMocks();
        (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
        (SystemConfig.findOneAndUpdate as jest.Mock).mockImplementation(
            async (_filter: unknown, update: { $set?: { value: string }; value?: string }) => ({
                key: 'weekly_reward_pool_config',
                value: update.$set?.value ?? update.value,
            })
        );
        (MysteryBox.find as jest.Mock).mockResolvedValue(activeBoxes.filter((b) => b.isActive));
        (User.countDocuments as jest.Mock).mockResolvedValue(10);
        (User.aggregate as jest.Mock).mockResolvedValue([]);
        (AvatarFrame.find as jest.Mock).mockImplementation(async (query: Record<string, unknown>) => {
            const rarities = (query.rarity as { $in?: string[] } | undefined)?.$in;
            const excluded = (query.frameId as { $nin?: string[] } | undefined)?.$nin ?? [];
            return eventFrames.filter(
                (f) =>
                    f.sourcePool === 'event' &&
                    f.isActive &&
                    (!rarities || rarities.includes(f.rarity)) &&
                    !excluded.includes(f.frameId)
            );
        });
    });

    it('1. Layer 1 weighted rarity distribution matches Top 1 (20/60/20), Top 2 (30/40/30), Top 3 (40/60) over 5,000 draws', () => {
        const rng = makeSeededRng(42);
        const draws = 5000;

        const countDist = (tier: typeof DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top1) => {
            const counts: Record<string, number> = { common: 0, rare: 0, epic: 0, legendary: 0 };
            for (let i = 0; i < draws; i++) {
                const picked = pickTwoLayerWeeklyChest(tier, activeBoxes, rng);
                counts[picked.rarity] = (counts[picked.rarity] ?? 0) + 1;
            }
            return counts;
        };

        const d1 = countDist(DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top1);
        expect(d1.common).toBe(0);
        expect(d1.rare / draws).toBeCloseTo(0.2, 1);
        expect(Math.abs(d1.rare / draws - 0.2)).toBeLessThan(0.025);
        expect(Math.abs(d1.epic / draws - 0.6)).toBeLessThan(0.025);
        expect(Math.abs(d1.legendary / draws - 0.2)).toBeLessThan(0.025);

        const d2 = countDist(DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top2);
        expect(d2.legendary).toBe(0);
        expect(Math.abs(d2.common / draws - 0.3)).toBeLessThan(0.025);
        expect(Math.abs(d2.rare / draws - 0.4)).toBeLessThan(0.025);
        expect(Math.abs(d2.epic / draws - 0.3)).toBeLessThan(0.025);

        const d3 = countDist(DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top3);
        expect(d3.epic).toBe(0);
        expect(d3.legendary).toBe(0);
        expect(Math.abs(d3.common / draws - 0.4)).toBeLessThan(0.025);
        expect(Math.abs(d3.rare / draws - 0.6)).toBeLessThan(0.025);
    });

    it('2. Layer 2 selects only active boxes, respects candidateBoxIds, and falls back cleanly when boxes are missing', () => {
        const extraRareId = new mongoose.Types.ObjectId();
        const candidateRareId = new mongoose.Types.ObjectId();
        const pool = [
            ...activeBoxes,
            { _id: extraRareId, name: 'Rương Lam Khác', rarity: 'rare', isActive: true },
            { _id: candidateRareId, name: 'Rương Lam Ứng Viên', rarity: 'rare', isActive: true },
        ];

        // Candidate box filter picks exact candidate Rare box and ignores inactive box
        const tierWithCandidate = {
            ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top3,
            rarityWeights: { common: 0, rare: 100, epic: 0, legendary: 0 },
            candidateBoxIds: [candidateRareId.toString()],
        };
        const chosenCandidate = pickTwoLayerWeeklyChest(tierWithCandidate, pool, () => 0.5);
        expect(chosenCandidate.boxId).toBe(candidateRareId.toString());

        // Candidate lacks epic -> falls back to active epic box in pool
        const tierMissingInCandidate = {
            ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top1,
            rarityWeights: { common: 0, rare: 0, epic: 100, legendary: 0 },
            candidateBoxIds: [candidateRareId.toString()],
        };
        const fallbackActiveEpic = pickTwoLayerWeeklyChest(tierMissingInCandidate, pool, () => 0.5);
        expect(fallbackActiveEpic.rarity).toBe('epic');

        // Pool lacks legendary -> falls back to nearby rarity (epic)
        const onlyEpicAndRare = pool.filter((b) => b.isActive && b.rarity !== 'legendary');
        const tierNeedLegend = {
            ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top1,
            rarityWeights: { common: 0, rare: 0, epic: 0, legendary: 100 },
        };
        const nearbyFallback = pickTwoLayerWeeklyChest(tierNeedLegend, onlyEpicAndRare, () => 0.5);
        expect(nearbyFallback.rarity).toBe('epic');

        // Completely empty pool -> returns safe metadata without crashing
        const metadataFallback = pickTwoLayerWeeklyChest(tierNeedLegend, [], () => 0.5);
        expect(metadataFallback.boxId).toBeUndefined();
        expect(metadataFallback.rarity).toBe('legendary');
        expect(metadataFallback.name.length).toBeGreaterThan(0);
    });

    it('3. generateUnifiedWeeklyRewards queries MysteryBox once, generates stepped currency in range, and ensures distinct frames across Top 1-2-3', async () => {
        const configAllFrames = {
            ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG,
            top1: { ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top1, frameDropChance: 100 },
            top2: { ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top2, frameDropChance: 100 },
            top3: { ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top3, frameDropChance: 100 },
        };

        const rewards = await generateUnifiedWeeklyRewards(configAllFrames, makeSeededRng(7));
        expect(MysteryBox.find).toHaveBeenCalledTimes(1);

        expect(rewards.top1.coins).toBeGreaterThanOrEqual(1200);
        expect(rewards.top1.coins).toBeLessThanOrEqual(2000);
        expect(rewards.top1.coins % 50).toBe(0);
        expect(rewards.top1.xp).toBeGreaterThanOrEqual(400);
        expect(rewards.top1.xp).toBeLessThanOrEqual(700);
        expect(rewards.top1.xp % 25).toBe(0);
        expect(rewards.top1.tickets).toBeGreaterThanOrEqual(2);
        expect(rewards.top1.tickets).toBeLessThanOrEqual(5);

        expect(rewards.top2.coins).toBeGreaterThanOrEqual(800);
        expect(rewards.top2.coins).toBeLessThanOrEqual(1300);
        expect(rewards.top3.coins).toBeGreaterThanOrEqual(400);
        expect(rewards.top3.coins).toBeLessThanOrEqual(700);

        const frameIds = [
            rewards.top1.frame?.frameId,
            rewards.top2.frame?.frameId,
            rewards.top3.frame?.frameId,
        ].filter(Boolean);
        expect(frameIds).toHaveLength(3);
        expect(new Set(frameIds).size).toBe(3);

        // Even when all 3 tiers share the exact same frameRarities, usedFrameIds prevents duplicate frames across ranks
        const sameRarityConfig = {
            ...configAllFrames,
            top1: { ...configAllFrames.top1, frameRarities: ['epic', 'rare', 'common'] as ('epic' | 'rare' | 'common')[] },
            top2: { ...configAllFrames.top2, frameRarities: ['epic', 'rare', 'common'] as ('epic' | 'rare' | 'common')[] },
            top3: { ...configAllFrames.top3, frameRarities: ['epic', 'rare', 'common'] as ('epic' | 'rare' | 'common')[] },
        };
        const distinctRewards = await generateUnifiedWeeklyRewards(sameRarityConfig, makeSeededRng(9));
        const distinctIds = [
            distinctRewards.top1.frame?.frameId,
            distinctRewards.top2.frame?.frameId,
            distinctRewards.top3.frame?.frameId,
        ];
        expect(new Set(distinctIds).size).toBe(3);

        const preview = await previewRollWeeklyRewards(configAllFrames);
        expect(preview.top1.coins).toBeGreaterThanOrEqual(1200);
        expect(preview.top2.coins).toBeGreaterThanOrEqual(800);
        expect(preview.top3.coins).toBeGreaterThanOrEqual(400);
    });

    it('4. distributeWeeklyGachaRewards & distributeWeeklyQuizRewards grant new frames and convert duplicate frames without double payout', async () => {
        const uid1 = new mongoose.Types.ObjectId().toString();
        const uid2 = new mongoose.Types.ObjectId().toString();
        const boxId = new mongoose.Types.ObjectId();

        (AvatarFrame.findOne as jest.Mock).mockImplementation(async ({ frameId }: { frameId: string }) =>
            eventFrames.find((f) => f.frameId === frameId) ?? null
        );

        // Case A: Gacha weekly distribution (Top 1 new frame, Top 2 duplicate frame)
        (GachaWeeklyEvent.findOneAndUpdate as jest.Mock).mockResolvedValueOnce({
            weekStart: '2026-12-14',
            isDistributed: true,
            weeklyRewards: {
                top1: {
                    box: { boxId, name: 'Rương Sử Thi', rarity: 'epic' },
                    coins: 1500,
                    xp: 500,
                    tickets: 3,
                    frame: { frameId: 'frame_ev_legend_1', name: 'Vương Miện Tuần', rarity: 'legend' },
                },
                top2: {
                    box: { boxId, name: 'Rương Lam', rarity: 'rare' },
                    coins: 900,
                    xp: 250,
                    tickets: 1,
                    frame: { frameId: 'frame_ev_epic_1', name: 'Hào Khí Sử Thi', rarity: 'epic' },
                },
                top3: {
                    box: { boxId, name: 'Rương Gỗ', rarity: 'common' },
                    coins: 500,
                    xp: 100,
                    tickets: 0,
                    frame: null,
                },
            },
        });
        (GachaLeaderboard.find as jest.Mock).mockReturnValueOnce({
            sort: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue([
                    { userId: uid1, totalScore: 500 },
                    { userId: uid2, totalScore: 300 },
                ]),
            }),
        });
        const gachaUser1 = { _id: uid1, username: 'g1', coins: 0, currentPoints: 0, totalPointsEarned: 0, gachaTickets: 0, save: jest.fn().mockResolvedValue(true) };
        const gachaUser2 = { _id: uid2, username: 'g2', coins: 0, currentPoints: 0, totalPointsEarned: 0, gachaTickets: 0, save: jest.fn().mockResolvedValue(true) };
        (User.findById as jest.Mock)
            .mockResolvedValueOnce(gachaUser1)
            .mockResolvedValueOnce(gachaUser2)
            .mockReturnValueOnce({ select: jest.fn().mockResolvedValue({ _id: uid2 }) }) // duplicate check existing
            .mockResolvedValueOnce({ _id: uid2, save: jest.fn().mockResolvedValue(true) }); // userForXp
        (User.findOneAndUpdate as jest.Mock)
            .mockResolvedValueOnce({ _id: uid1, unlockedAvatarFrames: ['frame_ev_legend_1'] }) // Top 1 newly granted
            .mockResolvedValueOnce(null); // Top 2 duplicate
        (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({ _id: uid2 });
        (UserInventory.findOneAndUpdate as jest.Mock).mockResolvedValue({});

        const gachaRes = await distributeWeeklyGachaRewards('2026-12-14');
        expect(gachaRes.distributedCount).toBe(2);
        expect(User.findOneAndUpdate).toHaveBeenCalledTimes(2);
        expect(User.findByIdAndUpdate).toHaveBeenCalledWith(uid2, {
            $inc: { coins: 800, gachaTickets: 2, currentPoints: 250, totalPointsEarned: 250 },
        });
        expect(Notification.create).toHaveBeenCalledTimes(2);
        const notif1Msg = (Notification.create as jest.Mock).mock.calls[0][0].message as string;
        const notif2Msg = (Notification.create as jest.Mock).mock.calls[1][0].message as string;
        expect(notif1Msg).toContain('Vương Miện Tuần');
        expect(notif2Msg).toContain('Hào Khí Sử Thi');
        expect(notif2Msg).toContain('800 Xu');

        // Case B: Quiz weekly distribution + toQuizEventDTO frame serialization
        jest.clearAllMocks();
        (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
        (AvatarFrame.findOne as jest.Mock).mockImplementation(async ({ frameId }: { frameId: string }) =>
            eventFrames.find((f) => f.frameId === frameId) ?? null
        );
        const quizEventDoc = {
            _id: new mongoose.Types.ObjectId(),
            title: 'Quiz Tuần Frame',
            description: 'Test',
            startTime: new Date('2026-12-14T00:00:00Z'),
            endTime: new Date('2026-12-20T23:59:59Z'),
            status: 'active' as const,
            colorBg: '#4F46E5',
            colorIcon: '#FDE047',
            iconName: 'emoji-events',
            rewardPerCorrect: 50,
            maxAttemptsPerUser: 3,
            attemptCooldownHours: 24,
            questionsPerAttempt: 5,
            isWeekly: true,
            weeklyRewards: {
                top1: {
                    box: { boxId, name: 'Rương Sử Thi', rarity: 'epic', color: '#A855F7' },
                    coins: 1400,
                    xp: 450,
                    tickets: 3,
                    frame: { frameId: 'frame_ev_legend_1', name: 'Vương Miện Tuần', rarity: 'legend' as const },
                },
                top2: {
                    box: { boxId, name: 'Rương Lam', rarity: 'rare', color: '#3B82F6' },
                    coins: 800,
                    xp: 200,
                    tickets: 1,
                    frame: null,
                },
                top3: {
                    box: { boxId, name: 'Rương Gỗ', rarity: 'common', color: '#94A3B8' },
                    coins: 450,
                    xp: 125,
                    tickets: 0,
                    frame: null,
                },
            },
        };
        const dto = toQuizEventDTO(quizEventDoc as unknown as Parameters<typeof toQuizEventDTO>[0]);
        expect(dto.weeklyRewards?.top1.frame?.frameId).toBe('frame_ev_legend_1');
        expect(dto.weeklyRewards?.top2.frame).toBeNull();

        (QuizEvent.findOneAndUpdate as jest.Mock).mockResolvedValueOnce(quizEventDoc);
        (QuizAttempt.aggregate as jest.Mock).mockResolvedValueOnce([
            { _id: new mongoose.Types.ObjectId(uid1), totalScore: 950, bestStreak: 5 },
            { _id: new mongoose.Types.ObjectId(uid2), totalScore: 700, bestStreak: 3 },
        ]);
        const quizUser1 = { _id: new mongoose.Types.ObjectId(uid1), username: 'q1', coins: 0, currentPoints: 0, totalPointsEarned: 0, gachaTickets: 0, save: jest.fn().mockResolvedValue(true) };
        const quizUser2 = { _id: new mongoose.Types.ObjectId(uid2), username: 'q2', coins: 0, currentPoints: 0, totalPointsEarned: 0, gachaTickets: 0, save: jest.fn().mockResolvedValue(true) };
        quizEventDoc.weeklyRewards.top2.frame = { frameId: 'frame_ev_epic_1', name: 'Hào Khí Sử Thi', rarity: 'epic' } as unknown as null;
        (User.find as jest.Mock).mockResolvedValueOnce([quizUser1, quizUser2]);
        (User.findOneAndUpdate as jest.Mock)
            .mockResolvedValueOnce({ _id: uid1, unlockedAvatarFrames: ['frame_ev_legend_1'] })
            .mockResolvedValueOnce(null); // Top 2 duplicate in Quiz
        (User.findById as jest.Mock)
            .mockReturnValueOnce({ select: jest.fn().mockResolvedValue({ _id: uid2 }) })
            .mockResolvedValueOnce({ _id: uid2, save: jest.fn().mockResolvedValue(true) });
        (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({ _id: uid2 });
        (UserInventory.findOneAndUpdate as jest.Mock).mockResolvedValue({});

        const quizRes = await distributeWeeklyQuizRewards(quizEventDoc._id.toString());
        expect(quizRes?.distributedCount).toBe(2);
        expect(User.findOneAndUpdate).toHaveBeenCalledTimes(2);
        expect(User.findByIdAndUpdate).toHaveBeenCalledWith(uid2, {
            $inc: { coins: 800, gachaTickets: 2, currentPoints: 250, totalPointsEarned: 250 },
        });
        expect(Notification.create).toHaveBeenCalledTimes(2);
        expect((Notification.create as jest.Mock).mock.calls[0][0].message).toContain('Vương Miện Tuần');
        expect((Notification.create as jest.Mock).mock.calls[1][0].message).toContain('Hào Khí Sử Thi');
        expect((Notification.create as jest.Mock).mock.calls[1][0].message).toContain('800 Xu');
    });

    it('5. Zod validators & admin routes enforce weight sum = 100, min <= max, and serve GET/PUT/POST preview-roll', async () => {
        expect(updateWeeklyRewardPoolSchema.safeParse(DEFAULT_WEEKLY_REWARD_POOL_CONFIG).success).toBe(true);

        const badSum = {
            ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG,
            top1: {
                ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top1,
                rarityWeights: { common: 10, rare: 20, epic: 30, legendary: 10 }, // sum = 70
            },
        };
        expect(updateWeeklyRewardPoolSchema.safeParse(badSum).success).toBe(false);

        const badRange = {
            ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG,
            top2: {
                ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top2,
                coins: { min: 1500, max: 1000 },
            },
        };
        expect(updateWeeklyRewardPoolSchema.safeParse(badRange).success).toBe(false);

        expect(previewWeeklyRewardPoolSchema.safeParse({}).success).toBe(true);
        expect(previewWeeklyRewardPoolSchema.safeParse({ config: DEFAULT_WEEKLY_REWARD_POOL_CONFIG }).success).toBe(true);

        const validQuizRewards = quizWeeklyRewardsSchema.safeParse({
            top1: {
                box: { name: 'Rương', rarity: 'epic' },
                coins: 1200,
                xp: 400,
                tickets: 2,
                frame: { frameId: 'frame_ev_legend_1', name: 'Vương Miện Tuần', rarity: 'legend' },
            },
            top2: { box: { name: 'Rương', rarity: 'rare' }, coins: 800, xp: 200, tickets: 1, frame: null },
            top3: { box: { name: 'Rương', rarity: 'common' }, coins: 400, xp: 100, tickets: 0 },
        });
        expect(validQuizRewards.success).toBe(true);

        const app = express();
        app.use(express.json());
        app.use('/api/admin/weekly-reward-pool', adminWeeklyRewardPoolRoutes);
        app.use(errorHandler);

        const getRes = await request(app).get('/api/admin/weekly-reward-pool');
        expect(getRes.status).toBe(200);
        expect(getRes.body.config.ownerAlertThresholdPercent).toBe(80);

        const badPut = await request(app).put('/api/admin/weekly-reward-pool').send(badSum);
        expect(badPut.status).toBe(400);

        const goodPut = await request(app).put('/api/admin/weekly-reward-pool').send(DEFAULT_WEEKLY_REWARD_POOL_CONFIG);
        expect(goodPut.status).toBe(200);
        expect(goodPut.body.config.top1.rarityWeights.epic).toBe(60);

        const previewRes = await request(app).post('/api/admin/weekly-reward-pool/preview-roll').send({});
        expect(previewRes.status).toBe(200);
        expect(previewRes.body.preview.top1).toBeDefined();
        expect(previewRes.body.preview.top2).toBeDefined();
        expect(previewRes.body.preview.top3).toBeDefined();

        const loaded = await getWeeklyRewardPoolConfig();
        expect(loaded.top1.coins.min).toBe(1200);
        const updated = await updateWeeklyRewardPoolConfig(DEFAULT_WEEKLY_REWARD_POOL_CONFIG);
        expect(updated.top3.tickets.max).toBe(1);
    });

    it('6. grantWeeklyTierFrameSuffix isolates frame grant errors and returns empty string without aborting primary payout', async () => {
        const uid = new mongoose.Types.ObjectId().toString();
        (AvatarFrame.findOne as jest.Mock).mockResolvedValue(null);
        (User.findOneAndUpdate as jest.Mock).mockRejectedValueOnce(new Error('DB transient failure'));
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        const suffix = await grantWeeklyTierFrameSuffix(uid, 'frame_ev_legend_1', 'Đua Top Tuần');
        expect(suffix).toBe('');
        expect(errSpy).toHaveBeenCalled();
        errSpy.mockRestore();
    });
});
