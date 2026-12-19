import mongoose, { Types } from 'mongoose';
import type { NextFunction, Response } from 'express';

jest.mock('../../models', () => ({
    AvatarFrame: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        updateOne: jest.fn(),
        updateMany: jest.fn(),
    },
    User: {
        find: jest.fn(),
        findById: jest.fn(),
        findOne: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn(),
        countDocuments: jest.fn(),
        aggregate: jest.fn(),
    },
    MysteryBox: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
    },
    SpecialItem: { findById: jest.fn() },
    Reward: { findById: jest.fn() },
    UserInventory: { findOne: jest.fn(), findOneAndUpdate: jest.fn() },
    SystemConfig: { findOne: jest.fn(), findOneAndUpdate: jest.fn() },
    Notification: { create: jest.fn(), insertMany: jest.fn() },
    BossEvent: { find: jest.fn(), countDocuments: jest.fn(), updateMany: jest.fn() },
    BossCollection: { find: jest.fn(), findById: jest.fn(), create: jest.fn() },
    UserBossCollection: { findOne: jest.fn(), findOneAndUpdate: jest.fn() },
    GachaItem: { find: jest.fn(), findOne: jest.fn() },
    GachaHistory: { create: jest.fn() },
    GachaWeeklyEvent: { find: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn() },
    GachaLeaderboard: { find: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn() },
    QuizEvent: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
    },
    QuizAttempt: { aggregate: jest.fn(), find: jest.fn() },
    Voucher: { create: jest.fn() },
}));

jest.mock('../../models/MysteryBox', () => {
    const actual = jest.requireActual('../../models') as Record<string, unknown>;
    return { MysteryBox: actual.MysteryBox };
});

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn().mockResolvedValue({ coins: 0, gachaTickets: 0, items: [], levelUps: [] }),
}));

jest.mock('../../services/seasonPassHooks', () => ({
    onGachaSpun: jest.fn().mockResolvedValue(undefined),
    onMysteryBoxOpened: jest.fn().mockResolvedValue(undefined),
}));

import {
    AvatarFrame,
    BossCollection,
    GachaHistory,
    GachaItem,
    GachaLeaderboard,
    GachaWeeklyEvent,
    MysteryBox,
    Notification,
    QuizAttempt,
    QuizEvent,
    SystemConfig,
    User,
    UserBossCollection,
    UserInventory,
} from '../../models';
import { ALL_AVATAR_FRAMES } from '../../seeds/avatarFramesSeed';
import { CHEST_AVATAR_FRAMES, type AvatarFrameSeedSpec } from '../../seeds/data/avatarFramesChest';
import { GACHA_AVATAR_FRAMES } from '../../seeds/data/avatarFramesGacha';
import { EVENT_AVATAR_FRAMES } from '../../seeds/data/avatarFramesEvent';
import { VIP_AVATAR_FRAMES } from '../../seeds/data/avatarFramesVip';
import { MYSTERY_BOXES_DATA } from '../../seeds/seedMysteryBoxes';
import { GACHA_WHEEL_SPECS } from '../../seeds/seed_gacha';
import {
    adminGrantAvatarFrame,
    DEFAULT_DUPLICATE_CONVERSION_CONFIG,
    equipAvatarFrame,
    grantAvatarFrameToUser,
    listAllFramesForAdmin,
    listFramesForUser,
    pickLeastOwnedEventFrame,
    revokeAvatarFrameFromUser,
    syncMysteryBoxExclusiveFrame,
} from '../../services/avatarFrameService';
import { openMysteryBox } from '../../services/warehouseService';
import { claimCollectionReward } from '../../controllers/eventController';
import { createAdminBossCollection } from '../../services/bossAdminService';
import { spinGacha } from '../../controllers/gachaController';
import { evaluateUserGachaTierDecay } from '../../services/gachaTierService';
import * as gachaRevampService from '../../services/gachaRevampService';
import {
    DEFAULT_WEEKLY_REWARD_POOL_CONFIG,
    generateUnifiedWeeklyRewards,
    pickTwoLayerWeeklyChest,
} from '../../services/weeklyRewardPoolService';
import { distributeWeeklyGachaRewards } from '../../jobs/gachaWeeklyJob';
import {
    distributeWeeklyQuizRewards,
    generateQuizWeeklyRewards,
    getQuizWeekRange,
    scheduleThreeMonthQuizSeries,
} from '../../services/quizWeeklyService';
import type { AuthRequest } from '../../middleware/auth';

interface InMemoryUser {
    _id: Types.ObjectId | string;
    username: string;
    email: string;
    coins: number;
    xp: number;
    level: number;
    currentPoints: number;
    totalPointsEarned: number;
    gachaTickets: number;
    gachaTier: number;
    gachaSpinsInTier: number;
    gachaTierEnteredAt: Date;
    unlockedAvatarFrames: string[];
    avatarFrame: string | null;
    save: jest.Mock;
}

interface InMemoryQuizEvent {
    _id: Types.ObjectId;
    title: string;
    description: string;
    startTime: Date;
    endTime: Date;
    status: 'upcoming' | 'active' | 'paused' | 'completed';
    colorBg: string;
    colorIcon: string;
    iconName: string;
    rewardPerCorrect: number;
    maxAttemptsPerUser: number;
    attemptCooldownHours: number;
    questionsPerAttempt: number;
    isWeekly: boolean;
    weekStart: string;
    weekEnd: string;
    weeklyRewards?: Awaited<ReturnType<typeof generateUnifiedWeeklyRewards>>;
    isDistributed: boolean;
    distributedAt: Date | null;
}

function makeSeededRng(seed = 20261218): () => number {
    let state = seed >>> 0;
    return () => {
        state = (1664525 * state + 1013904223) >>> 0;
        return state / 0x100000000;
    };
}

function makeMockRes() {
    const res = {
        statusCode: 200,
        body: undefined as unknown,
        status: jest.fn().mockImplementation((code: number) => {
            res.statusCode = code;
            return res;
        }),
        json: jest.fn().mockImplementation((payload: unknown) => {
            res.body = payload;
            return res;
        }),
    };
    return res as unknown as Response & { statusCode: number; body: Record<string, unknown> };
}

function makeUser(overrides: Partial<InMemoryUser> = {}): InMemoryUser {
    return {
        _id: new Types.ObjectId(),
        username: 'qa_tester',
        email: 'qa@growary.test',
        coins: 100,
        xp: 0,
        level: 1,
        currentPoints: 0,
        totalPointsEarned: 0,
        gachaTickets: 5,
        gachaTier: 1,
        gachaSpinsInTier: 0,
        gachaTierEnteredAt: new Date(),
        unlockedAvatarFrames: [],
        avatarFrame: null,
        save: jest.fn().mockResolvedValue(true),
        ...overrides,
    };
}

function makeFrameDoc(overrides: Partial<AvatarFrameSeedSpec> & { _id?: Types.ObjectId; exclusiveBoxId?: Types.ObjectId | null } = {}) {
    return {
        _id: new Types.ObjectId(),
        frameId: 'frame_ev_default',
        name: 'Sắc Lam Huyền Bí',
        description: 'Khung kiểm chứng',
        rarity: 'rare' as const,
        sourcePool: 'event' as const,
        visualMode: 'split' as const,
        colors: ['#3B82F6', '#FACC15'],
        animationType: 'none' as const,
        isActive: true,
        order: 1,
        ...overrides,
    };
}

function matchesEventFilter(ev: InMemoryQuizEvent, filter: Record<string, unknown>): boolean {
    for (const [key, cond] of Object.entries(filter)) {
        const val = (ev as unknown as Record<string, unknown>)[key];
        if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof Types.ObjectId)) {
            const ops = cond as Record<string, unknown>;
            if ('$lte' in ops && !((val as Date) <= (ops.$lte as Date))) return false;
            if ('$gt' in ops && !((val as Date) > (ops.$gt as Date))) return false;
            if ('$ne' in ops && String(val) === String(ops.$ne)) return false;
            if ('$in' in ops && !(ops.$in as unknown[]).map(String).includes(String(val))) return false;
        } else if (String(val) !== String(cond)) {
            return false;
        }
    }
    return true;
}

describe('V3.3 Cross-Subsystem Regression Audit Suite (6 Pillars)', () => {
    const activeBoxes = [
        { _id: new Types.ObjectId(), name: 'Rương Tân Thủ', rarity: 'common', isActive: true },
        { _id: new Types.ObjectId(), name: 'Rương Bạc Sáng Bóng', rarity: 'rare', isActive: true },
        { _id: new Types.ObjectId(), name: 'Rương Sử Thi Ma Thuật', rarity: 'epic', isActive: true },
        { _id: new Types.ObjectId(), name: 'Rương Báu Hoàng Gia', rarity: 'legendary', isActive: true },
    ];

    const eventPoolFrames = [
        makeFrameDoc({ frameId: 'frame_ev_legend_1', name: 'Vương Miện Tinh Tú', rarity: 'legend', visualMode: 'animated', colors: ['#F59E0B', '#EC4899', '#8B5CF6'], animationType: 'spin', badgeIcon: '👑' }),
        makeFrameDoc({ frameId: 'frame_ev_epic_1', name: 'Hào Khí Phượng Hoàng', rarity: 'epic', visualMode: 'themed', colors: ['#A855F7', '#EC4899', '#FDE047'], badgeIcon: '🔥', themeTag: 'phoenix' }),
        makeFrameDoc({ frameId: 'frame_ev_rare_1', name: 'Song Sắc Băng Giá', rarity: 'rare', visualMode: 'split', colors: ['#0EA5E9', '#FACC15'] }),
        makeFrameDoc({ frameId: 'frame_ev_common_1', name: 'Sắc Ngọc Thanh Xuân', rarity: 'common', visualMode: 'solid', colors: ['#10B981'] }),
    ];

    beforeEach(() => {
        jest.clearAllMocks();
        jest.restoreAllMocks();
        (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
        (Notification.create as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });
        (GachaHistory.create as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });
        (User.countDocuments as jest.Mock).mockResolvedValue(5);
        (User.aggregate as jest.Mock).mockResolvedValue([]);
    });

    it('1. Catalog 78 Khung Avatar & Pool Isolation: 24 chest + 12 gacha + 30 event + 12 vip, all 4 rarities/pool, valid HEX/anim/naming, zero duplicates', () => {
        expect(CHEST_AVATAR_FRAMES).toHaveLength(24);
        expect(GACHA_AVATAR_FRAMES).toHaveLength(12);
        expect(EVENT_AVATAR_FRAMES).toHaveLength(30);
        expect(VIP_AVATAR_FRAMES).toHaveLength(12);
        expect(ALL_AVATAR_FRAMES).toHaveLength(78);
        for (const pool of [CHEST_AVATAR_FRAMES, GACHA_AVATAR_FRAMES, EVENT_AVATAR_FRAMES, VIP_AVATAR_FRAMES]) {
            expect(new Set(pool.map((f) => f.rarity))).toEqual(new Set(['common', 'rare', 'epic', 'legend']));
        }
        const hexRegex = /^#[0-9A-Fa-f]{6}$/;
        for (const frame of ALL_AVATAR_FRAMES) {
            expect(frame.name.trim().length).toBeGreaterThanOrEqual(4);
            expect(frame.name).not.toMatch(/^(khung|frame)\s*\d*$/i);
            expect(frame.name).not.toMatch(/khung\s+(common|rare|epic|legend)/i);
            expect(frame.colors.length).toBeGreaterThanOrEqual(1);
            for (const c of frame.colors) expect(c).toMatch(hexRegex);
            expect(frame.rarity === 'legend' ? ['spin', 'pulse', 'shimmer'] : ['none']).toContain(frame.animationType);
        }
        expect(new Set(ALL_AVATAR_FRAMES.map((f) => f.frameId)).size).toBe(78);
        expect(new Set(ALL_AVATAR_FRAMES.map((f) => f.name.trim().toLowerCase())).size).toBe(78);
        const chestBoxTypes = CHEST_AVATAR_FRAMES.map((f) => f.exclusiveBoxItemType);
        expect(new Set(chestBoxTypes).size).toBe(24);
        expect(new Set(chestBoxTypes)).toEqual(new Set(MYSTERY_BOXES_DATA.map((b) => b.itemType)));
    });

    it('2. Ownership, <80% Priority & Duplicate Conversion: atomic $ne grant, duplicate payout, 0-owner pool isolation, admin grant/revoke & equip 403/legacy', async () => {
        const user = makeUser({ unlockedAvatarFrames: ['frame_season_1_elite'], avatarFrame: 'frame_ev_rare_1' });
        const rareFrame = makeFrameDoc({ frameId: 'frame_ev_rare_1', name: 'Song Sắc Băng Giá', rarity: 'rare', sourcePool: 'event' });
        (AvatarFrame.findOne as jest.Mock).mockResolvedValue(rareFrame);
        (User.findOneAndUpdate as jest.Mock)
            .mockResolvedValueOnce({ _id: user._id, unlockedAvatarFrames: ['frame_season_1_elite', 'frame_ev_rare_1'] })
            .mockResolvedValueOnce(null);
        (User.findById as jest.Mock).mockImplementation(() => {
            const chain = { select: jest.fn().mockResolvedValue(user) };
            return Object.assign(Promise.resolve(user), chain);
        });
        (User.findByIdAndUpdate as jest.Mock).mockResolvedValue(user);

        const firstGrant = await grantAvatarFrameToUser(String(user._id), 'frame_ev_rare_1', 'Test Unlock');
        expect(firstGrant.granted).toBe(true);
        expect(User.findOneAndUpdate).toHaveBeenCalledWith(
            { _id: String(user._id), unlockedAvatarFrames: { $ne: 'frame_ev_rare_1' } },
            { $addToSet: { unlockedAvatarFrames: 'frame_ev_rare_1' } },
            { new: true }
        );

        const dupGrant = await grantAvatarFrameToUser(String(user._id), 'frame_ev_rare_1', 'Test Dup');
        expect(dupGrant.granted).toBe(false);
        expect(dupGrant.convertedDuplicate).toBe(true);
        expect(dupGrant.conversion).toEqual(DEFAULT_DUPLICATE_CONVERSION_CONFIG.rare);
        expect(User.findByIdAndUpdate).toHaveBeenCalledWith(String(user._id), {
            $inc: { coins: 350, gachaTickets: 1, currentPoints: 100, totalPointsEarned: 100 },
        });
        expect(Notification.create).toHaveBeenCalledTimes(2);

        const popularEv = makeFrameDoc({ frameId: 'frame_ev_popular', rarity: 'epic', sourcePool: 'event' });
        const zeroOwnerEv = makeFrameDoc({ frameId: 'frame_ev_zero', rarity: 'epic', sourcePool: 'event' });
        (AvatarFrame.find as jest.Mock).mockImplementation(() => {
            const rows = [popularEv, zeroOwnerEv];
            return Object.assign(Promise.resolve(rows), { sort: jest.fn().mockResolvedValue(rows) });
        });
        (User.countDocuments as jest.Mock).mockResolvedValue(5);
        (User.aggregate as jest.Mock).mockResolvedValue([{ _id: 'frame_ev_popular', count: 4 }]);

        const picked = await pickLeastOwnedEventFrame(['epic']);
        expect(AvatarFrame.find).toHaveBeenCalledWith({ sourcePool: 'event', isActive: true, rarity: { $in: ['epic'] } });
        expect(picked?.frameId).toBe('frame_ev_zero');
        expect(picked?.ownerCount).toBe(0);

        const adminList = await listAllFramesForAdmin();
        const popularDto = adminList.frames.find((f) => f.frameId === 'frame_ev_popular');
        const zeroDto = adminList.frames.find((f) => f.frameId === 'frame_ev_zero');
        expect(popularDto).toMatchObject({ ownerCount: 4, ownerPercent: 80 });
        expect(zeroDto).toMatchObject({ ownerCount: 0, ownerPercent: 0 });

        (User.findOne as jest.Mock).mockResolvedValue(user);
        (User.findOneAndUpdate as jest.Mock).mockResolvedValueOnce({ _id: user._id, unlockedAvatarFrames: [...user.unlockedAvatarFrames, 'frame_ev_rare_1'] });
        const adminGranted = await adminGrantAvatarFrame({ userIdOrEmail: user.email, frameId: 'frame_ev_rare_1', reason: 'QA' });
        expect(adminGranted.result.granted).toBe(true);

        (User.updateOne as jest.Mock).mockResolvedValue({ modifiedCount: 1 });
        const revoked = await revokeAvatarFrameFromUser({ userIdOrEmail: user.email, frameId: 'frame_ev_rare_1' });
        expect(revoked.unequipped).toBe(true);

        await expect(equipAvatarFrame(String(user._id), 'frame_locked_xyz')).rejects.toMatchObject({ statusCode: 403, code: 'FRAME_LOCKED' });

        (User.findByIdAndUpdate as jest.Mock).mockResolvedValueOnce({ ...user, avatarFrame: 'frame_season_1_elite' });
        const equippedLegacy = await equipAvatarFrame(String(user._id), 'frame_season_1_elite');
        expect(equippedLegacy.avatarFrame).toBe('frame_season_1_elite');

        const userCatalog = await listFramesForUser(String(user._id));
        expect(userCatalog.frames.some((f) => f.frameId === 'frame_season_1_elite' && f.isOwned)).toBe(true);
    });

    it('3. Chest 1-1 Frame Drops & Boss Collection Rewards: openMysteryBox once+dup, claimCollectionReward guard & 400/409 invariants', async () => {
        jest.spyOn(Math, 'random').mockReturnValue(0.01);
        const userId = new Types.ObjectId().toString();
        const boxId = new Types.ObjectId().toString();
        const otherBoxId = new Types.ObjectId().toString();
        const collectionId = new Types.ObjectId().toString();

        const inventoryDoc = {
            user: new Types.ObjectId(userId),
            items: [{ itemType: 'mystery_box', mysteryBox: new Types.ObjectId(boxId), quantity: 2, lastUpdated: new Date() }],
            save: jest.fn().mockResolvedValue(true),
        };
        (UserInventory.findOne as jest.Mock).mockResolvedValue(inventoryDoc);
        (MysteryBox.findById as jest.Mock).mockReturnValue({
            populate: jest.fn().mockResolvedValue({
                _id: new Types.ObjectId(boxId), name: 'Rương Tân Thủ', rarity: 'common',
                bonusDropChance: 0, isActive: true, rewards: [], frameDrop: { frameId: 'frame_chest_tan_thu', dropChance: 8 },
            }),
        });
        (AvatarFrame.findOne as jest.Mock).mockResolvedValue(
            makeFrameDoc({ frameId: 'frame_chest_tan_thu', name: 'Sắc Ngọc Bích', rarity: 'common', sourcePool: 'chest', visualMode: 'solid', colors: ['#10B981'] })
        );
        (User.findOneAndUpdate as jest.Mock)
            .mockResolvedValueOnce({ _id: userId, unlockedAvatarFrames: ['frame_chest_tan_thu'] })
            .mockResolvedValueOnce(null);
        const dupUser = makeUser({ _id: userId });
        (User.findById as jest.Mock).mockImplementation(() => ({
            select: jest.fn().mockResolvedValue(dupUser),
            then: (resolve: (v: InMemoryUser) => void) => resolve(dupUser),
        }));

        const open1 = await openMysteryBox(userId, boxId);
        expect(open1.frameReward?.frameId).toBe('frame_chest_tan_thu');
        expect(User.findByIdAndUpdate).not.toHaveBeenCalled();

        const open2 = await openMysteryBox(userId, boxId);
        expect(open2.frameReward).toBeNull();
        expect(open2.duplicateConversion?.reward).toEqual(DEFAULT_DUPLICATE_CONVERSION_CONFIG.common);
        expect(User.findByIdAndUpdate).toHaveBeenCalledTimes(1);

        (BossCollection.findById as jest.Mock).mockResolvedValue({
            _id: collectionId, title: 'Bộ Sưu Tập Mùa Đông', bonusTickets: 3, rewardFrameId: 'frame_ev_epic_1',
        });
        (AvatarFrame.findOne as jest.Mock).mockResolvedValue(
            makeFrameDoc({ frameId: 'frame_ev_epic_1', name: 'Hào Khí Phượng Hoàng', rarity: 'epic', sourcePool: 'event' })
        );
        (UserBossCollection.findOneAndUpdate as jest.Mock)
            .mockResolvedValueOnce({ userId, collectionId, isCompleted: true, bonusTicketsClaimed: true })
            .mockResolvedValueOnce(null);
        (UserBossCollection.findOne as jest.Mock).mockResolvedValue({ userId, collectionId, isCompleted: true, bonusTicketsClaimed: true });
        (User.findOneAndUpdate as jest.Mock).mockResolvedValueOnce({ _id: userId, unlockedAvatarFrames: ['frame_ev_epic_1'] });

        const claimRes1 = makeMockRes();
        await claimCollectionReward({ userId, params: { id: collectionId } } as unknown as AuthRequest, claimRes1);
        expect(claimRes1.statusCode).toBe(200);
        expect((claimRes1.body.frameReward as { frameId?: string })?.frameId).toBe('frame_ev_epic_1');

        const claimRes2 = makeMockRes();
        await claimCollectionReward({ userId, params: { id: collectionId } } as unknown as AuthRequest, claimRes2);
        expect(claimRes2.statusCode).toBe(400);

        (AvatarFrame.findOne as jest.Mock).mockResolvedValueOnce(makeFrameDoc({ frameId: 'frame_chest_tan_thu', sourcePool: 'chest' }));
        await expect(createAdminBossCollection({ title: 'Bad Col', rewardFrameId: 'frame_chest_tan_thu' })).rejects.toMatchObject({
            statusCode: 400, code: 'INVALID_FRAME_POOL',
        });

        (AvatarFrame.findOne as jest.Mock)
            .mockResolvedValueOnce(makeFrameDoc({ frameId: 'frame_chest_free', sourcePool: 'chest' }))
            .mockResolvedValueOnce(makeFrameDoc({ frameId: 'frame_chest_taken', name: 'Khung Đã Gắn', sourcePool: 'chest', exclusiveBoxId: new Types.ObjectId(otherBoxId) }));
        (MysteryBox.findById as jest.Mock).mockResolvedValue({ _id: otherBoxId, name: 'Rương Bạc' });
        await expect(syncMysteryBoxExclusiveFrame('frame_chest_free', otherBoxId)).rejects.toMatchObject({
            statusCode: 409, code: 'EXCLUSIVE_BOX_CONFLICT',
        });
    });

    it('4. 12-Tier Gacha Milestone Frames + Decay Duplicate Compensation: Tiers 3/6/9/12, user.save before grant, post-14d decay re-climb', async () => {
        const gachaFrameIds = new Set(GACHA_AVATAR_FRAMES.map((f) => f.frameId));
        for (const [tier, expectedId] of [[3, 'frame_gacha_3_spark'], [6, 'frame_gacha_6_twin'], [9, 'frame_gacha_9_astral']] as const) {
            const keySlot = GACHA_WHEEL_SPECS.find((s) => s.tier === tier && s.isTierKey);
            expect(keySlot?.rewardFrameId).toBe(expectedId);
            expect(gachaFrameIds.has(expectedId)).toBe(true);
        }
        const t12Apex = GACHA_WHEEL_SPECS.find((s) => s.tier === 12 && s.rewardFrameId);
        expect(t12Apex?.rarity).toBe('legend');
        expect(t12Apex?.rewardFrameId).toBe('frame_gacha_12_apex');

        jest.spyOn(gachaRevampService, 'recordSpinScore').mockResolvedValue({} as never);
        const saveOrder: string[] = [];
        const climber = makeUser({
            gachaTier: 3, gachaSpinsInTier: 80, gachaTickets: 5,
            save: jest.fn().mockImplementation(async () => { saveOrder.push('user.save'); return true; }),
        });
        const keyT3Item = {
            _id: new Types.ObjectId(), name: 'Chìa Khóa Tầng 4', type: 'coins', value: 200, quantity: 1,
            rewardForm: 'full', rarity: 'legend', probability: 100, tier: 3, isTierKey: true,
            rewardFrameId: 'frame_gacha_3_spark', isActive: true,
        };
        const sparkFrame = makeFrameDoc({ frameId: 'frame_gacha_3_spark', name: 'Sắc Tia Lửa Khởi Đầu', rarity: 'common', sourcePool: 'gacha', visualMode: 'solid', colors: ['#F97316'] });

        (User.findById as jest.Mock).mockResolvedValue(climber);
        (GachaItem.find as jest.Mock).mockReturnValue({ populate: jest.fn().mockResolvedValue([keyT3Item]) });
        (AvatarFrame.findOne as jest.Mock).mockResolvedValue(sparkFrame);
        (User.findOneAndUpdate as jest.Mock).mockImplementationOnce(async () => {
            saveOrder.push('findOneAndUpdate');
            return { _id: climber._id, unlockedAvatarFrames: ['frame_gacha_3_spark'] };
        });

        const res1 = makeMockRes();
        await spinGacha({ userId: String(climber._id) } as unknown as AuthRequest, res1, jest.fn() as NextFunction);
        expect(climber.gachaTier).toBe(4);
        expect(saveOrder).toEqual(['user.save', 'findOneAndUpdate']);
        expect((res1.body.frameGrant as { granted?: boolean })?.granted).toBe(true);

        climber.gachaTierEnteredAt = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
        climber.gachaSpinsInTier = 12;
        const decayRes = await evaluateUserGachaTierDecay(climber as never);
        expect(decayRes).toMatchObject({ decayed: true, previousTier: 4, newTier: 3 });
        expect(climber.gachaSpinsInTier).toBe(0);

        climber.gachaSpinsInTier = 80;
        climber.unlockedAvatarFrames = ['frame_gacha_3_spark'];
        (User.findById as jest.Mock)
            .mockResolvedValueOnce(climber)
            .mockReturnValueOnce({ select: jest.fn().mockResolvedValue({ _id: climber._id }) })
            .mockResolvedValueOnce(climber);
        (User.findOneAndUpdate as jest.Mock).mockResolvedValueOnce(null);
        (User.findByIdAndUpdate as jest.Mock).mockResolvedValue(climber);

        const res2 = makeMockRes();
        await spinGacha({ userId: String(climber._id) } as unknown as AuthRequest, res2, jest.fn() as NextFunction);
        expect(climber.gachaTier).toBe(4);
        expect(res2.body.frameGrant).toMatchObject({
            granted: false, convertedDuplicate: true, conversion: DEFAULT_DUPLICATE_CONVERSION_CONFIG.common,
        });
    });

    it('5. Shared 2-Layer Weekly Reward Pool: Top 1/2/3 distribution, no dup frame per week, Gacha & Quiz delegation & settlement', async () => {
        const rng = makeSeededRng(777);
        const draws = 3000;
        const rollDist = (cfg: typeof DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top1) => {
            const counts: Record<string, number> = { common: 0, rare: 0, epic: 0, legendary: 0 };
            for (let i = 0; i < draws; i++) counts[pickTwoLayerWeeklyChest(cfg, activeBoxes, rng).rarity]++;
            return counts;
        };
        const d1 = rollDist(DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top1);
        const d2 = rollDist(DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top2);
        const d3 = rollDist(DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top3);
        expect(Math.abs(d1.rare / draws - 0.2)).toBeLessThan(0.03);
        expect(Math.abs(d1.epic / draws - 0.6)).toBeLessThan(0.03);
        expect(Math.abs(d1.legendary / draws - 0.2)).toBeLessThan(0.03);
        expect(Math.abs(d2.common / draws - 0.3)).toBeLessThan(0.03);
        expect(Math.abs(d2.rare / draws - 0.4)).toBeLessThan(0.03);
        expect(Math.abs(d2.epic / draws - 0.3)).toBeLessThan(0.03);
        expect(Math.abs(d3.common / draws - 0.4)).toBeLessThan(0.03);
        expect(Math.abs(d3.rare / draws - 0.6)).toBeLessThan(0.03);

        (MysteryBox.find as jest.Mock).mockResolvedValue(activeBoxes);
        (AvatarFrame.find as jest.Mock).mockImplementation(async (q: Record<string, unknown>) => {
            const rarities = (q.rarity as { $in?: string[] } | undefined)?.$in;
            const excluded = (q.frameId as { $nin?: string[] } | undefined)?.$nin ?? [];
            return eventPoolFrames.filter((f) => (!rarities || rarities.includes(f.rarity)) && !excluded.includes(f.frameId));
        });

        const allFramesConfig = {
            ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG,
            top1: { ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top1, frameDropChance: 100 },
            top2: { ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top2, frameDropChance: 100 },
            top3: { ...DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top3, frameDropChance: 100 },
        };
        const rolled = await generateUnifiedWeeklyRewards(allFramesConfig, makeSeededRng(99));
        const weekFrameIds = [rolled.top1.frame?.frameId, rolled.top2.frame?.frameId, rolled.top3.frame?.frameId].filter(Boolean);
        expect(weekFrameIds).toHaveLength(3);
        expect(new Set(weekFrameIds).size).toBe(3);

        const gachaRewards = await gachaRevampService.generateWeeklyRewards();
        const quizRewards = await generateQuizWeeklyRewards();
        expect(gachaRewards.top1.box.boxId).toBeDefined();
        expect(quizRewards.top1.box.boxId).toBeDefined();

        const winner = makeUser({ coins: 0, gachaTickets: 0 });
        (GachaWeeklyEvent.findOneAndUpdate as jest.Mock).mockResolvedValue({
            weekStart: '2026-12-14', isDistributed: true, weeklyRewards: rolled,
        });
        (GachaLeaderboard.find as jest.Mock).mockReturnValue({
            sort: jest.fn().mockReturnValue({ limit: jest.fn().mockResolvedValue([{ userId: winner._id, totalScore: 500 }]) }),
        });
        (User.findById as jest.Mock).mockResolvedValue(winner);
        (AvatarFrame.findOne as jest.Mock).mockResolvedValue(eventPoolFrames[0]);
        (User.findOneAndUpdate as jest.Mock).mockResolvedValue({ _id: winner._id, unlockedAvatarFrames: [rolled.top1.frame!.frameId] });
        (UserInventory.findOneAndUpdate as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });

        const gachaSettle = await distributeWeeklyGachaRewards('2026-12-14');
        expect(gachaSettle.distributedCount).toBe(1);
        expect(Notification.create).toHaveBeenCalledWith(expect.objectContaining({ userId: String(winner._id), type: 'reward' }));

        const quizWinner = makeUser({ coins: 0, gachaTickets: 0 });
        const quizEventId = new Types.ObjectId();
        (QuizEvent.findOneAndUpdate as jest.Mock).mockResolvedValue({
            _id: quizEventId, title: 'Quiz Tuần 1', isDistributed: true, weeklyRewards: rolled,
        });
        (QuizAttempt.aggregate as jest.Mock).mockResolvedValue([{ _id: quizWinner._id, totalScore: 800, bestStreak: 4 }]);
        (User.find as jest.Mock).mockResolvedValue([quizWinner]);
        (User.findOneAndUpdate as jest.Mock).mockResolvedValue({ _id: quizWinner._id, unlockedAvatarFrames: [rolled.top1.frame!.frameId] });

        const quizSettle = await distributeWeeklyQuizRewards(quizEventId.toString(), new Date('2026-12-21T00:00:00Z'));
        expect(quizSettle?.distributedCount).toBe(1);
        expect(Notification.create).toHaveBeenCalledWith(expect.objectContaining({ userId: String(quizWinner._id), type: 'reward' }));
    });

    it('6. 3-Month Quiz Schedule (12 Weeks × 3 Attempts/Day): creates 12 consecutive VN weeks and skips paused weeks untouched', async () => {
        const fixedNow = new Date('2026-12-16T10:00:00.000Z');
        const store: InMemoryQuizEvent[] = [];
        const week2Range = getQuizWeekRange(new Date(fixedNow.getTime() + 7 * 24 * 60 * 60 * 1000));
        store.push({
            _id: new Types.ObjectId(), title: 'Tuần Đã Tạm Dừng', description: 'Paused',
            startTime: week2Range.startTime, endTime: week2Range.endTime, status: 'paused',
            colorBg: '#4F46E5', colorIcon: '#FFFFFF', iconName: 'pause',
            rewardPerCorrect: 50, maxAttemptsPerUser: 3, attemptCooldownHours: 24, questionsPerAttempt: 5,
            isWeekly: true, weekStart: week2Range.weekStart, weekEnd: week2Range.weekEnd,
            isDistributed: false, distributedAt: null,
        });

        (MysteryBox.find as jest.Mock).mockResolvedValue(activeBoxes);
        (AvatarFrame.find as jest.Mock).mockResolvedValue(eventPoolFrames);
        (QuizEvent.find as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => store.filter((e) => matchesEventFilter(e, f)));
        (QuizEvent.findOne as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => store.find((e) => matchesEventFilter(e, f)) ?? null);
        (QuizEvent.updateMany as jest.Mock).mockResolvedValue({ modifiedCount: 0 });
        (QuizEvent.create as jest.Mock).mockImplementation(async (doc: Record<string, unknown>) => {
            const ev: InMemoryQuizEvent = { ...(doc as Omit<InMemoryQuizEvent, '_id'>), _id: new Types.ObjectId() };
            store.push(ev);
            return ev;
        });

        const res = await scheduleThreeMonthQuizSeries({ startDate: fixedNow }, fixedNow);
        expect(res.createdCount).toBe(11);
        expect(res.skippedCount).toBe(1);
        expect(res.skippedWeeks).toEqual([week2Range.weekStart]);
        expect(store.find((e) => e.weekStart === week2Range.weekStart)?.status).toBe('paused');
        expect(res.events.every((e) => e.maxAttemptsPerUser === 3 && e.attemptCooldownHours === 24)).toBe(true);
        expect(new Set(store.map((e) => e.weekStart)).size).toBe(12);
    });
});
