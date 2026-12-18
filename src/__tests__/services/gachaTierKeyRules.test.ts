import { Types } from 'mongoose';
import {
    selectGachaSpinItem,
    DEFAULT_GACHA_TIER_KEY_RULES,
    GACHA_MAX_TIER,
    buildKeyProgress,
} from '../../services/gachaKeyService';
import { evaluateUserGachaTierDecay, runBatchGachaTierDecay } from '../../services/gachaTierService';
import { updateGachaKeyConfigSchema, createGachaItemSchema } from '../../validators/gachaValidator';
import { spinGacha } from '../../controllers/gachaController';
import {
    User,
    GachaItem,
    GachaHistory,
    Notification,
    SystemConfig,
} from '../../models';
import type { IGachaItem } from '../../models/GachaItem';
import type { GachaTierKeyConfigDTO } from '@shared';

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../services/gachaRevampService', () => ({
    calculateGachaPoints: jest.fn().mockReturnValue(20),
    recordSpinScore: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/seasonPassHooks', () => ({
    onGachaSpun: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../models', () => ({
    User: {
        findById: jest.fn(),
        find: jest.fn(),
        bulkWrite: jest.fn(),
    },
    GachaItem: {
        find: jest.fn(),
        findOne: jest.fn(),
    },
    GachaHistory: {
        create: jest.fn(),
    },
    Notification: {
        create: jest.fn(),
        insertMany: jest.fn(),
    },
    SystemConfig: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    Voucher: {
        create: jest.fn(),
    },
    UserInventory: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    MysteryBox: {
        findById: jest.fn(),
    },
    SpecialItem: {
        findById: jest.fn(),
    },
    Reward: {
        findById: jest.fn(),
    },
}));

const DAY_MS = 24 * 60 * 60 * 1000;

function makeItem(overrides: Partial<IGachaItem>): IGachaItem {
    return {
        _id: new Types.ObjectId(),
        name: 'Item',
        type: 'coins',
        value: 50,
        quantity: 1,
        rewardForm: 'full',
        rarity: 'normal',
        probability: 50,
        tier: 1,
        isTierKey: false,
        isActive: true,
        createdBy: new Types.ObjectId(),
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides,
    } as IGachaItem;
}

const defaultConfig: GachaTierKeyConfigDTO = {
    maxTier: GACHA_MAX_TIER,
    rules: DEFAULT_GACHA_TIER_KEY_RULES,
};

describe('Gacha Tier Key Rules (Min-Spin Gate, Hard Pity, 12-Tier Cap)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
        (GachaHistory.create as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });
        (Notification.create as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });
        (Notification.insertMany as jest.Mock).mockResolvedValue([]);
    });

    it('should NEVER select isTierKey item while nextSpinNumberInTier < minSpinsRequired across 500 draws with extreme rng values (0, 0.001, 0.999)', () => {
        const keyItem = makeItem({
            name: 'Chìa Khóa Tầng 2',
            rarity: 'legend',
            probability: 40,
            tier: 1,
            isTierKey: true,
        });
        const normalItemA = makeItem({
            name: 'Xu Nhỏ',
            rarity: 'normal',
            probability: 30,
            tier: 1,
            isTierKey: false,
        });
        const normalItemB = makeItem({
            name: 'Xu Vừa',
            rarity: 'rare',
            probability: 30,
            tier: 1,
            isTierKey: false,
        });
        const pool = [keyItem, normalItemA, normalItemB];
        const extremeRngs = [0, 0.001, 0.999];

        for (let draw = 1; draw <= 500; draw++) {
            const nextSpin = ((draw - 1) % 19) + 1; // 1..19, strictly < 20 (minSpinsRequired for tier 1)
            const rngVal = extremeRngs[draw % extremeRngs.length];
            const result = selectGachaSpinItem(pool, 1, nextSpin, defaultConfig, () => rngVal);

            expect(result.isKeyItem).toBe(false);
            expect(result.triggeredPity).toBe(false);
            expect(result.selectedItem._id).not.toEqual(keyItem._id);
        }
    });

    it('should allow selecting isTierKey item once nextSpinNumberInTier >= minSpinsRequired and upgrade tier + reset gachaSpinsInTier to 0 on win', async () => {
        const userId = new Types.ObjectId();
        const keyItem = makeItem({
            name: 'Chìa Khóa Tầng 2',
            rarity: 'epic',
            probability: 100,
            tier: 1,
            isTierKey: true,
        });
        const mockUser = {
            _id: userId,
            username: 'key_hunter',
            email: 'hunter@growary.test',
            gachaTier: 1,
            gachaSpinsInTier: 19,
            gachaTierEnteredAt: new Date('2026-12-01T00:00:00.000Z'),
            gachaTickets: 3,
            coins: 100,
            xp: 0,
            currentPoints: 0,
            totalPointsEarned: 0,
            save: jest.fn().mockResolvedValue(true),
        };

        (User.findById as jest.Mock).mockResolvedValue(mockUser);
        (GachaItem.find as jest.Mock).mockReturnValue({
            populate: jest.fn().mockResolvedValue([keyItem]),
        });

        const req = { userId: userId.toString() } as never;
        const json = jest.fn();
        const res = { json, status: jest.fn().mockReturnThis() } as never;
        const next = jest.fn();

        await spinGacha(req, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(mockUser.gachaTier).toBe(2);
        expect(mockUser.gachaSpinsInTier).toBe(0);
        expect(mockUser.save).toHaveBeenCalledTimes(1);

        const payload = json.mock.calls[0][0];
        expect(payload.tierUpgraded).toBe(true);
        expect(payload.newStats.gachaTier).toBe(2);
        expect(payload.newStats.gachaSpinsInTier).toBe(0);
        expect(payload.keyProgress).toMatchObject({
            currentTier: 2,
            spinsInTier: 0,
            minSpinsRequired: 22,
            hardPitySpins: 52,
            isKeyUnlocked: false,
            spinsRemainingToUnlock: 22,
        });
    });

    it('should guarantee isTierKey item at hardPitySpins when hardPitySpins > 0', () => {
        const normalItem = makeItem({
            name: 'Xu Thường',
            rarity: 'normal',
            probability: 99,
            tier: 1,
            isTierKey: false,
        });
        const keyItem = makeItem({
            name: 'Chìa Khóa Tầng 2',
            rarity: 'legend',
            probability: 1,
            tier: 1,
            isTierKey: true,
        });

        // rng = 0 would normally hit normalItem (weight 99 first in array), but hardPitySpins = 50 must force keyItem
        const pityDraw = selectGachaSpinItem([normalItem, keyItem], 1, 50, defaultConfig, () => 0);
        expect(pityDraw.triggeredPity).toBe(true);
        expect(pityDraw.isKeyItem).toBe(true);
        expect(pityDraw.selectedItem._id).toEqual(keyItem._id);

        // When hardPitySpins is 0 (disabled), spin 999 with rng=0 does NOT force pity
        const disabledPityConfig: GachaTierKeyConfigDTO = {
            maxTier: 12,
            rules: [{ tier: 1, minSpinsRequired: 20, hardPitySpins: 0 }],
        };
        const noPityDraw = selectGachaSpinItem([normalItem, keyItem], 1, 999, disabledPityConfig, () => 0);
        expect(noPityDraw.triggeredPity).toBe(false);
        expect(noPityDraw.isKeyItem).toBe(false);
        expect(noPityDraw.selectedItem._id).toEqual(normalItem._id);
    });

    it('should not exceed maxTier (12) and should treat non-key legend items as normal jackpot without tier-up', async () => {
        const keyItemT1 = makeItem({
            name: 'Chìa Khóa Tầng 2',
            rarity: 'epic',
            probability: 10,
            tier: 1,
            isTierKey: true,
        });
        const nonKeyLegendT1 = makeItem({
            name: 'Rương Jackpot Huyền Thoại',
            rarity: 'legend',
            probability: 90,
            tier: 1,
            isTierKey: false,
        });

        // Even before minSpinsRequired, non-key legend jackpot can drop and MUST NOT trigger tier-up
        const earlyJackpot = selectGachaSpinItem(
            [keyItemT1, nonKeyLegendT1],
            1,
            5,
            defaultConfig,
            () => 0.5
        );
        expect(earlyJackpot.selectedItem._id).toEqual(nonKeyLegendT1._id);
        expect(earlyJackpot.isKeyItem).toBe(false);
        expect(earlyJackpot.triggeredPity).toBe(false);

        // Even after minSpinsRequired, winning the non-key legend jackpot MUST NOT trigger tier-up
        const lateJackpot = selectGachaSpinItem(
            [keyItemT1, nonKeyLegendT1],
            1,
            25,
            defaultConfig,
            () => 0.9
        );
        expect(lateJackpot.selectedItem._id).toEqual(nonKeyLegendT1._id);
        expect(lateJackpot.isKeyItem).toBe(false);

        // At maxTier (12), key/legend items NEVER trigger tier-up or pity
        const userId = new Types.ObjectId();
        const tier12KeyLikeItem = makeItem({
            name: 'Vương Miện Tối Thượng',
            rarity: 'legend',
            probability: 100,
            tier: 12,
            isTierKey: true,
        });
        const maxTierUser = {
            _id: userId,
            username: 'tier12_master',
            email: 't12@growary.test',
            gachaTier: 12,
            gachaSpinsInTier: 80,
            gachaTierEnteredAt: new Date(),
            gachaTickets: 2,
            coins: 0,
            xp: 0,
            currentPoints: 0,
            totalPointsEarned: 0,
            save: jest.fn().mockResolvedValue(true),
        };
        (User.findById as jest.Mock).mockResolvedValue(maxTierUser);
        (GachaItem.find as jest.Mock).mockReturnValue({
            populate: jest.fn().mockResolvedValue([tier12KeyLikeItem]),
        });

        const req = { userId: userId.toString() } as never;
        const json = jest.fn();
        const res = { json, status: jest.fn().mockReturnThis() } as never;
        const next = jest.fn();

        await spinGacha(req, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(maxTierUser.gachaTier).toBe(12);
        const payload = json.mock.calls[0][0];
        expect(payload.tierUpgraded).toBe(false);
        expect(payload.triggeredPity).toBe(false);
        expect(payload.keyProgress).toMatchObject({
            currentTier: 12,
            maxTier: 12,
            isMaxTier: true,
        });
        expect(buildKeyProgress(12, 81, defaultConfig).isMaxTier).toBe(true);
    });

    it('should reset gachaSpinsInTier to 0 when gachaTierService decays a user after 14 days', async () => {
        const now = new Date('2026-12-16T00:05:00.000Z');
        const oldEnteredAt = new Date(now.getTime() - 15 * DAY_MS);

        const singleUser = {
            _id: new Types.ObjectId(),
            username: 'decay_single',
            email: 'ds@growary.test',
            gachaTier: 5,
            gachaSpinsInTier: 35,
            gachaTierEnteredAt: oldEnteredAt,
            save: jest.fn().mockResolvedValue(true),
        };

        const evalRes = await evaluateUserGachaTierDecay(singleUser as never, now);
        expect(evalRes.decayed).toBe(true);
        expect(evalRes.newTier).toBe(4);
        expect(singleUser.gachaTier).toBe(4);
        expect(singleUser.gachaSpinsInTier).toBe(0);

        const batchUser = {
            _id: new Types.ObjectId(),
            username: 'decay_batch',
            email: 'db@growary.test',
            gachaTier: 12,
            gachaSpinsInTier: 44,
            gachaTierEnteredAt: oldEnteredAt,
        };
        (User.find as jest.Mock).mockReturnValue({
            select: jest.fn().mockReturnValue({
                lean: jest.fn().mockResolvedValue([batchUser]),
            }),
        });
        (User.bulkWrite as jest.Mock).mockResolvedValue({ modifiedCount: 1 });

        const batchRes = await runBatchGachaTierDecay(now);
        expect(batchRes.decayedCount).toBe(1);
        expect(User.bulkWrite).toHaveBeenCalledWith(
            [
                {
                    updateOne: {
                        filter: { _id: batchUser._id },
                        update: {
                            $set: {
                                gachaTier: 11,
                                gachaSpinsInTier: 0,
                                gachaTierEnteredAt: now,
                            },
                        },
                    },
                },
            ],
            { ordered: false }
        );
    });

    it('should reject invalid key-config (hardPitySpins > 0 && hardPitySpins < minSpinsRequired) via updateGachaKeyConfigSchema', () => {
        const invalidResult = updateGachaKeyConfigSchema.safeParse({
            maxTier: 12,
            rules: [{ tier: 1, minSpinsRequired: 20, hardPitySpins: 10 }],
        });
        expect(invalidResult.success).toBe(false);

        const validDisabledPity = updateGachaKeyConfigSchema.safeParse({
            maxTier: 12,
            rules: [{ tier: 1, minSpinsRequired: 20, hardPitySpins: 0 }],
        });
        expect(validDisabledPity.success).toBe(true);

        const validEqualPity = updateGachaKeyConfigSchema.safeParse({
            maxTier: 12,
            rules: [{ tier: 1, minSpinsRequired: 20, hardPitySpins: 20 }],
        });
        expect(validEqualPity.success).toBe(true);

        const validTier12Item = createGachaItemSchema.safeParse({
            name: 'Vật phẩm tầng 12',
            type: 'coins',
            value: 500,
            rarity: 'legend',
            probability: 5,
            tier: 12,
            isTierKey: true,
        });
        expect(validTier12Item.success).toBe(true);

        const invalidTier13Item = createGachaItemSchema.safeParse({
            name: 'Vật phẩm tầng 13',
            type: 'coins',
            value: 500,
            rarity: 'legend',
            probability: 5,
            tier: 13,
        });
        expect(invalidTier13Item.success).toBe(false);

        const duplicateTierRules = updateGachaKeyConfigSchema.safeParse({
            maxTier: 12,
            rules: [
                { tier: 1, minSpinsRequired: 20, hardPitySpins: 50 },
                { tier: 1, minSpinsRequired: 25, hardPitySpins: 60 },
            ],
        });
        expect(duplicateTierRules.success).toBe(false);
    });
});
