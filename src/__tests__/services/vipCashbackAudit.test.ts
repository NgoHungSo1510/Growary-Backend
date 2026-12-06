import mongoose, { Types } from 'mongoose';
import express from 'express';
import request from 'supertest';
import { createInMemoryShopStore, MemDoc } from '../helpers/inMemoryShopStore';

const store = createInMemoryShopStore();
let mockSystemConfigValue: string | null = null;
let mockSeasonPassDoc: Record<string, unknown> | null = null;
let mockUserPassProgressDocs: MemDoc[] = [];

const makeProfileQueryChain = <T>(value: T) => {
    const chain = {
        select: jest.fn().mockReturnThis(),
        populate: jest.fn().mockReturnThis(),
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(value),
        then: <TResult1 = T, TResult2 = never>(
            onfulfilled?: ((val: T) => TResult1 | PromiseLike<TResult1>) | null,
            onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
        ) => Promise.resolve(value).then(onfulfilled, onrejected),
    };
    return chain;
};

const wrapStoreChain = <T extends Record<string, unknown>>(chain: T) => ({
    ...chain,
    limit: () => wrapStoreChain(chain),
    lean: () => (chain as unknown as { exec: () => Promise<unknown> }).exec(),
});

const rawUserModel = store.modelsMock.User as Record<string, (...args: unknown[]) => unknown>;
const rawVoucherModel = store.modelsMock.Voucher as Record<string, (...args: unknown[]) => unknown>;

const modelsMock = {
    ...store.modelsMock,
    User: {
        ...rawUserModel,
        findById: (id: unknown) => wrapStoreChain(rawUserModel.findById(id) as Record<string, unknown>),
    },
    Voucher: {
        ...rawVoucherModel,
        find: (query?: Record<string, unknown>) =>
            wrapStoreChain(rawVoucherModel.find(query) as Record<string, unknown>),
    },
    SystemConfig: {
        findOne: jest.fn(async ({ key }: { key: string }) => {
            if (key === 'vip_tiers' && mockSystemConfigValue !== null) {
                return { key, value: mockSystemConfigValue };
            }
            return null;
        }),
        findOneAndUpdate: jest.fn(async ({ key }: { key: string }, update: { value: string }) => {
            if (key === 'vip_tiers') {
                mockSystemConfigValue = update.value;
            }
            return { key, value: update.value };
        }),
    },
    GachaHistory: {
        countDocuments: jest.fn(async () => 0),
        find: jest.fn(() => makeProfileQueryChain([])),
    },
    GachaLeaderboard: {
        findOne: jest.fn(() => makeProfileQueryChain(null)),
    },
    UserBossCollection: {
        find: jest.fn(() => makeProfileQueryChain([])),
    },
    BossEvent: {
        findOne: jest.fn(() => makeProfileQueryChain(null)),
    },
    BossRecord: {
        findOne: jest.fn(() => makeProfileQueryChain(null)),
    },
    QuizAttempt: {
        find: jest.fn(() => makeProfileQueryChain([])),
    },
    DailyPlan: {
        findOne: jest.fn(() => makeProfileQueryChain(null)),
    },
    SeasonPass: {
        findOneAndUpdate: jest.fn(async () => mockSeasonPassDoc),
        findOne: jest.fn(async () => mockSeasonPassDoc),
    },
    UserPassProgress: {
        findOne: jest.fn(() => makeProfileQueryChain(null)),
        findOneAndUpdate: jest.fn(
            async (
                query: Record<string, unknown>,
                update: Record<string, unknown>
            ) => {
                let doc = mockUserPassProgressDocs.find(
                    (d) =>
                        String(d.user) === String(query.user) &&
                        String(d.seasonPass) === String(query.seasonPass)
                );
                if (!doc && update.$setOnInsert) {
                    doc = {
                        _id: new Types.ObjectId(),
                        isEliteUnlocked: false,
                        totalPassXp: 0,
                        highestLevelReached: 1,
                        claimedFreeLevels: [],
                        claimedEliteLevels: [],
                        claimedOverflowChests: 0,
                        vaultCoins: 0,
                        vaultDepositedTotal: 0,
                        vaultWithdrawnTotal: 0,
                        ...(update.$setOnInsert as Record<string, unknown>),
                    } as MemDoc;
                    mockUserPassProgressDocs.push(doc);
                    return doc;
                }
                if (!doc) return null;
                if (
                    'isEliteUnlocked' in query &&
                    doc.isEliteUnlocked !== query.isEliteUnlocked
                ) {
                    return null;
                }
                if (update.$set) {
                    Object.assign(doc, update.$set);
                }
                if (update.$inc) {
                    for (const [k, v] of Object.entries(
                        update.$inc as Record<string, number>
                    )) {
                        doc[k] = Number(doc[k] ?? 0) + v;
                    }
                }
                return doc;
            }
        ),
        updateOne: jest.fn(
            async (
                query: Record<string, unknown>,
                update: Record<string, unknown>
            ) => {
                const doc = mockUserPassProgressDocs.find(
                    (d) => String(d._id) === String(query._id)
                );
                if (!doc) return { modifiedCount: 0 };
                if (update.$set) Object.assign(doc, update.$set);
                if (update.$unset) {
                    for (const k of Object.keys(
                        update.$unset as Record<string, unknown>
                    )) {
                        delete doc[k];
                    }
                }
                return { modifiedCount: 1 };
            }
        ),
    },
};

jest.mock('../../models', () => modelsMock);
jest.mock('../../services/gachaRevampService', () => ({
    ...jest.requireActual('../../services/gachaRevampService'),
    recordSpinScore: jest.fn().mockResolvedValue({}),
}));
jest.mock('../../services/seasonPassProgressionService', () => ({
    awardPassXp: jest.fn(async (userId: string, xp: number) => {
        const doc = mockUserPassProgressDocs.find(
            (d) => String(d.user) === String(userId)
        );
        if (doc) {
            doc.totalPassXp = Number(doc.totalPassXp ?? 0) + xp;
        }
        return doc ?? null;
    }),
    claimQuestReward: jest.fn(),
}));

import { User, Reward, ShopEvent, SystemConfig } from '../../models';
import { IShopEvent } from '../../models/ShopEvent';
import { DEFAULT_VIP_TIERS, getVipTiersConfig } from '../../utils/vipUtils';
import {
    calculateDiscountedPrice,
    getActiveDoubleCashbackEvent,
} from '../../services/shopEventService';
import { recordCoinSpending } from '../../services/vipService';
import { purchaseRewardItem } from '../../services/rewardService';
import { unlockElitePass } from '../../services/seasonPassClaimService';
import { processSingleOfflineAction } from '../../services/offlineBatchProcessor';
import { getAdminUserProfileDetail } from '../../services/adminUserProfileService';
import adminSystemRoutes from '../../routes/admin/system';
import { errorHandler } from '../../middleware/errorHandler';

const adminSystemApp = express();
adminSystemApp.use(express.json());
adminSystemApp.use((req, _res, next) => {
    (req as { userId?: string }).userId = 'admin123';
    next();
});
adminSystemApp.use('/api/admin', adminSystemRoutes);
adminSystemApp.use(errorHandler);

describe('VIP Cashback, Discount & Spending Audit (Task 5)', () => {
    beforeEach(() => {
        store.reset();
        mockSystemConfigValue = null;
        mockUserPassProgressDocs = [];
        mockSeasonPassDoc = {
            _id: new Types.ObjectId(),
            seasonCode: 'Q4-2026',
            seasonNumber: 1,
            title: 'Season 1',
            quarter: 4,
            year: 2026,
            startDate: new Date('2026-09-30T17:00:00.000Z'),
            endDate: new Date('2026-12-31T16:59:59.999Z'),
            themeColor: '#6366F1',
            eliteAvatarFrameId: 'frame_season_1_elite',
            eliteUnlockCost: 1500,
            eliteFreeVipTier: 4,
            eliteBonusXp: 500,
            tiers: [],
            quests: [],
            isSettled: false,
        };
        jest.clearAllMocks();
    });

    it('should include discountPercent on every tier returned by getVipTiers', async () => {
        const defaultTiers = await getVipTiersConfig();
        expect(defaultTiers).toHaveLength(12);
        for (const tier of defaultTiers) {
            expect(typeof tier.discountPercent).toBe('number');
            expect(tier.discountPercent).toBe(0);
        }

        // Legacy SystemConfig payload missing discountPercent must still normalize to 0
        mockSystemConfigValue = JSON.stringify([
            { tier: 0, name: 'Lữ Khách', minSpending: 0, cashbackPercent: 0 },
            { tier: 1, name: 'Thương Nhân', minSpending: 30000, cashbackPercent: 1 },
        ]);
        const legacyTiers = await getVipTiersConfig();
        expect(legacyTiers).toHaveLength(2);
        expect(legacyTiers[0].discountPercent).toBe(0);
        expect(legacyTiers[1].discountPercent).toBe(0);
    });

    it('should increment totalCoinsSpent, monthlySpending, pendingCashback, and trigger VIP rank-up when unlocking Season Pass Elite', async () => {
        const rankUpUser = (await User.create({
            username: 'elite_rankup_user',
            email: 'elite_rankup@growary.test',
            password: 'hash',
            role: 'user',
            coins: 5000,
            gachaTickets: 0,
            vipTier: 0,
            totalCoinsSpent: 29000,
            monthlySpending: 0,
            pendingCashback: 0,
            claimedVipTiers: [],
        })) as unknown as MemDoc;

        await unlockElitePass(rankUpUser._id.toString());

        const afterRankUp = await User.findById(rankUpUser._id);
        expect(afterRankUp?.totalCoinsSpent).toBe(30500);
        expect(afterRankUp?.monthlySpending).toBe(1500);
        expect(afterRankUp?.vipTier).toBe(1);
        expect(afterRankUp?.coins).toBe(5000 - 1500 + 300); // 300 rank-up gift for Tier 1

        // VIP 2 user (2% cashback) unlocking Elite Pass accrues 2% of 1500 = 30 cashback
        const cashbackUser = (await User.create({
            username: 'elite_cashback_user',
            email: 'elite_cb@growary.test',
            password: 'hash',
            role: 'user',
            coins: 5000,
            gachaTickets: 0,
            vipTier: 2,
            totalCoinsSpent: 80000,
            monthlySpending: 0,
            pendingCashback: 0,
            claimedVipTiers: [1, 2],
        })) as unknown as MemDoc;

        await unlockElitePass(cashbackUser._id.toString());

        const afterCashback = await User.findById(cashbackUser._id);
        expect(afterCashback?.totalCoinsSpent).toBe(81500);
        expect(afterCashback?.monthlySpending).toBe(1500);
        expect(afterCashback?.pendingCashback).toBe(30);
    });

    it('should track coin spending and cashback on GACHA_OFFLINE_SPIN', async () => {
        const user = (await User.create({
            username: 'gacha_offline_vip',
            email: 'gacha_offline@growary.test',
            password: 'hash',
            role: 'user',
            coins: 500,
            gachaTickets: 0,
            vipTier: 4, // 5% cashback
            totalCoinsSpent: 250000,
            monthlySpending: 0,
            pendingCashback: 0,
            claimedVipTiers: [1, 2, 3, 4],
        })) as unknown as MemDoc;

        await processSingleOfflineAction(
            user._id.toString(),
            'gacha_offline_vip',
            {
                idempotencyKey: 'gacha-spin-coin-1',
                type: 'GACHA_OFFLINE_SPIN',
                payload: { rarity: 'common', isTierUp: false },
                clientTimestamp: new Date().toISOString(),
            },
            new Date()
        );

        const updated = await User.findById(user._id);
        expect(updated?.coins).toBe(400);
        expect(updated?.totalCoinsSpent).toBe(250100);
        expect(updated?.monthlySpending).toBe(100);
        expect(updated?.pendingCashback).toBe(5);
    });

    it('should double cashback when an active double_cashback ShopEvent is running', async () => {
        const now = Date.now();
        await ShopEvent.create({
            title: 'Double Cashback Weekend',
            description: 'Nhân đôi hoàn tiền cuối tháng',
            type: 'double_cashback',
            discountPercent: 0,
            startDate: new Date(now - 60_000),
            endDate: new Date(now + 3_600_000),
            isActive: true,
        });

        const activeDouble = await getActiveDoubleCashbackEvent();
        expect(activeDouble).not.toBeNull();
        expect(activeDouble?.type).toBe('double_cashback');

        const buyer = (await User.create({
            username: 'double_cb_buyer',
            email: 'double_cb@growary.test',
            password: 'hash',
            role: 'user',
            coins: 20000,
            currentPoints: 20000,
            vipTier: 4, // 5% cashback -> doubled to 10%
            totalCoinsSpent: 250000,
            monthlySpending: 0,
            pendingCashback: 0,
            claimedVipTiers: [1, 2, 3, 4],
        })) as unknown as MemDoc;

        const spendRes = await recordCoinSpending({
            userId: buyer._id.toString(),
            grossSpent: 1000,
            netCoinsPaid: 1000,
            vipTierBeforeSpend: 4,
        });
        expect(spendRes.cashbackAdded).toBe(100); // 1000 * 5% * 2 = 100

        const reward = (await Reward.create({
            title: 'Double Cashback Item',
            pointCost: 2000,
            shippingFee: 0,
            stock: 5,
            isActive: true,
        })) as unknown as MemDoc;

        await purchaseRewardItem(buyer._id.toString(), reward._id.toString());

        const afterShop = await User.findById(buyer._id);
        // 100 from recordCoinSpending + 200 (2000 * 5% * 2) from shop purchase
        expect(afterShop?.pendingCashback).toBe(300);
    });

    it('should apply VIP discountPercent in calculateDiscountedPrice when discountPercent > 0', async () => {
        // Direct unit assertions with explicit VIP discountPercent
        expect(calculateDiscountedPrice(10000, 4, null, undefined, 10)).toBe(9000);
        expect(calculateDiscountedPrice(10000, 4, null, undefined, 0)).toBe(10000);

        const flashEvent = {
            type: 'flash_sale',
            discountPercent: 20,
            isActive: true,
            targetRewards: [],
        } as unknown as IShopEvent;
        // 10000 * 0.8 (Flash Sale) = 8000, then * 0.9 (VIP 10%) = 7200
        expect(calculateDiscountedPrice(10000, 4, flashEvent, undefined, 10)).toBe(7200);

        // Integration check with Admin-configured VIP discountPercent in SystemConfig
        mockSystemConfigValue = JSON.stringify([
            { tier: 0, name: 'Lữ Khách', minSpending: 0, cashbackPercent: 0, discountPercent: 0 },
            { tier: 1, name: 'Thương Nhân', minSpending: 30000, cashbackPercent: 1, discountPercent: 0 },
            { tier: 2, name: 'Thương Nhân Giàu', minSpending: 80000, cashbackPercent: 2, discountPercent: 0 },
            { tier: 3, name: 'Hào Phú', minSpending: 150000, cashbackPercent: 3, discountPercent: 0 },
            { tier: 4, name: 'Quý Tộc', minSpending: 250000, cashbackPercent: 5, discountPercent: 10 },
        ]);

        const vipBuyer = (await User.create({
            username: 'vip_discount_buyer',
            email: 'vip_disc@growary.test',
            password: 'hash',
            role: 'user',
            coins: 20000,
            currentPoints: 20000,
            vipTier: 4,
            totalCoinsSpent: 250000,
            monthlySpending: 0,
            pendingCashback: 0,
            claimedVipTiers: [1, 2, 3, 4],
        })) as unknown as MemDoc;

        const reward = (await Reward.create({
            title: 'VIP Discount Reward',
            pointCost: 10000,
            shippingFee: 0,
            stock: 5,
            isActive: true,
        })) as unknown as MemDoc;

        const purchaseRes = await purchaseRewardItem(
            vipBuyer._id.toString(),
            reward._id.toString()
        );
        expect(purchaseRes.voucher.pointCostSnapshot).toBe(9000);
        expect(purchaseRes.remainingCoins).toBe(11000);
    });

    it('should fall back to DEFAULT_VIP_TIERS when SystemConfig vip_tiers stores an empty array', async () => {
        mockSystemConfigValue = '[]';
        const tiers = await getVipTiersConfig();
        expect(tiers).toHaveLength(DEFAULT_VIP_TIERS.length);
        expect(tiers[0].name).toBe(DEFAULT_VIP_TIERS[0].name);
        expect(tiers[11].cashbackPercent).toBe(DEFAULT_VIP_TIERS[11].cashbackPercent);
    });

    it('should reject empty tiers payload on PUT /api/admin/vip-config with 400 and accept valid tiers', async () => {
        const badRes = await request(adminSystemApp)
            .put('/api/admin/vip-config')
            .send({ tiers: [] });
        expect(badRes.status).toBe(400);
        expect(SystemConfig.findOneAndUpdate).not.toHaveBeenCalled();

        const validRes = await request(adminSystemApp)
            .put('/api/admin/vip-config')
            .send({ tiers: DEFAULT_VIP_TIERS });
        expect(validRes.status).toBe(200);
        expect(SystemConfig.findOneAndUpdate).toHaveBeenCalledTimes(1);
    });

    it('should not crash getAdminUserProfileDetail / buildShopVipSection when vip_tiers is empty', async () => {
        mockSystemConfigValue = '[]';
        const player = (await User.create({
            username: 'empty_vip_cfg_user',
            email: 'empty_vip@growary.test',
            password: 'hash',
            role: 'user',
            coins: 1000,
            vipTier: 2,
            totalCoinsSpent: 80000,
            monthlySpending: 0,
            pendingCashback: 0,
            claimedVipTiers: [1, 2],
        })) as unknown as MemDoc;

        const profile = await getAdminUserProfileDetail(player._id.toString());
        expect(profile.shopVip.vipTier).toBe(2);
        expect(profile.shopVip.vipTierName).toBe(DEFAULT_VIP_TIERS[2].name);
        expect(profile.shopVip.discountPercent).toBe(0);
    });
});
