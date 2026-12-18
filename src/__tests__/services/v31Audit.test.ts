import { Types } from 'mongoose';

interface ChainMock<T> {
    select: jest.Mock;
    populate: jest.Mock;
    sort: jest.Mock;
    limit: jest.Mock;
    lean: jest.Mock;
    then: <TResult1 = T, TResult2 = never>(
        onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) => Promise<TResult1 | TResult2>;
}

function makeChain<T>(value: T): ChainMock<T> {
    const chain = {} as ChainMock<T>;
    chain.select = jest.fn().mockReturnValue(chain);
    chain.populate = jest.fn().mockReturnValue(chain);
    chain.sort = jest.fn().mockReturnValue(chain);
    chain.limit = jest.fn().mockReturnValue(chain);
    chain.lean = jest.fn().mockResolvedValue(value);
    chain.then = (onfulfilled, onrejected) => Promise.resolve(value).then(onfulfilled, onrejected);
    return chain;
}

jest.mock('../../models', () => ({
    User: {
        findById: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findOneAndUpdate: jest.fn(),
        find: jest.fn(),
    },
    UserInventory: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    Voucher: {
        find: jest.fn(),
    },
    MysteryBox: {
        findById: jest.fn(),
        findOne: jest.fn(),
    },
    SpecialItem: {
        findById: jest.fn(),
    },
    SpecialItemConfig: {},
    Reward: {
        findById: jest.fn(),
    },
    GachaItem: {
        find: jest.fn(),
        findById: jest.fn(),
    },
    GachaHistory: {
        countDocuments: jest.fn(),
        find: jest.fn(),
    },
    GachaLeaderboard: {
        findOne: jest.fn(),
    },
    SystemConfig: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    ShopEvent: {
        findOne: jest.fn(),
    },
    SeasonPass: {
        findOneAndUpdate: jest.fn(),
        findById: jest.fn(),
        find: jest.fn(),
    },
    UserPassProgress: {
        findOneAndUpdate: jest.fn(),
        findOne: jest.fn(),
        updateOne: jest.fn(),
    },
    UserBossCollection: {
        find: jest.fn(),
    },
    BossEvent: {
        findOne: jest.fn(),
    },
    BossRecord: {
        findOne: jest.fn(),
    },
    QuizAttempt: {
        find: jest.fn(),
    },
    DailyPlan: {
        findOne: jest.fn(),
    },
    Notification: {
        create: jest.fn(),
        insertMany: jest.fn(),
        find: jest.fn(),
    },
}));

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn().mockResolvedValue({ coins: 0, gachaTickets: 0, items: [], levelUps: [] }),
}));

jest.mock('../../services/seasonPassHooks', () => ({}));

jest.mock('../../services/seasonPassProgressionService', () => ({
    awardPassXp: jest.fn(),
}));

import {
    User,
    UserInventory,
    Voucher,
    GachaHistory,
    GachaLeaderboard,
    SystemConfig,
    ShopEvent,
    SeasonPass,
    UserPassProgress,
    UserBossCollection,
    BossEvent,
    BossRecord,
    QuizAttempt,
    DailyPlan,
    Notification,
} from '../../models';
import { formatGachaItemDTO } from '../../services/gachaWheelAdminService';
import {
    evaluateUserGachaTierDecay,
    GACHA_SAFE_LOCK_TIER,
    GACHA_TIER_DECAY_DAYS,
} from '../../services/gachaTierService';
import { getAdminUserWarehouseInventory } from '../../services/adminInventoryService';
import { getAdminUserProfileDetail } from '../../services/adminUserProfileService';
import { unlockElitePass, withdrawVault } from '../../services/seasonPassClaimService';
import { awardPassXp } from '../../services/seasonPassProgressionService';
import { buildDefaultSeasonQuests, buildDefaultSeasonTiers } from '../../utils/seasonPassConfig';
import { getVipTiersConfig } from '../../utils/vipUtils';
import { calculateDiscountedPrice } from '../../services/shopEventService';
import { recordCoinSpending } from '../../services/vipService';
import {
    buildUserStreakShieldInfo,
    calculateStreakRescueCost,
    getStreakShieldConfig,
} from '../../services/streakShieldService';
import { notifyRewardBulk, notifyRewardReceived } from '../../services/rewardNotificationService';
import { getUserInventoryItems } from '../../services/inventoryItemService';
import { getUserMysteryBoxes } from '../../services/warehouseService';
import { getVnMonthString } from '../../services/planService';
import type { IUser } from '../../models/User';

describe('V3.1 Cross-Subsystem Regression Audit Suite', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
        (ShopEvent.findOne as jest.Mock).mockResolvedValue(null);
        (Notification.create as jest.Mock).mockResolvedValue({});
        (Notification.insertMany as jest.Mock).mockResolvedValue([]);
    });

    it('1. Gacha Warehouse & Tier Decay: formats warehouse GachaItem DTOs and enforces Tier 3 safe lock', async () => {
        const boxId = new Types.ObjectId();
        const specialId = new Types.ObjectId();

        const boxDto = formatGachaItemDTO({
            _id: new Types.ObjectId(),
            name: 'Rương Thần Thoại',
            type: 'mystery_box',
            value: 0,
            quantity: 2,
            mysteryBoxId: {
                _id: boxId,
                name: 'Rương Thần Thoại',
                imageUrl: 'https://cdn.example.com/box.png',
                rarity: 'legendary',
                description: 'Rương đặc biệt',
            },
            rewardForm: 'full',
            rarity: 'legend',
            probability: 10,
            tier: 5,
            isActive: true,
        });
        expect(boxDto.type).toBe('mystery_box');
        expect(boxDto.quantity).toBe(2);
        expect(boxDto.rewardAmount).toBe(2);
        expect(boxDto.imageUrl).toBe('https://cdn.example.com/box.png');

        const fragDto = formatGachaItemDTO({
            _id: new Types.ObjectId(),
            name: 'Mảnh Túi Xu',
            type: 'special_item',
            value: 0,
            quantity: 3,
            specialItemId: {
                _id: specialId,
                name: 'Túi Xu',
                type: 'coin',
                imageUrl: 'https://cdn.example.com/bag.png',
            },
            rewardForm: 'fragment',
            rarity: 'rare',
            probability: 15,
            tier: 5,
            isActive: true,
        });
        expect(fragDto.rewardForm).toBe('fragment');
        expect(fragDto.rewardAmount).toBe(3);

        const oldDate = new Date(Date.now() - (GACHA_TIER_DECAY_DAYS + 1) * 24 * 60 * 60 * 1000);
        const tier6User = {
            _id: new Types.ObjectId(),
            gachaTier: 6,
            gachaTierEnteredAt: oldDate,
            save: jest.fn().mockResolvedValue(true),
        } as unknown as IUser;
        const decayHigh = await evaluateUserGachaTierDecay(tier6User);
        expect(decayHigh).toMatchObject({ decayed: true, previousTier: 6, newTier: 5 });

        const tier3User = {
            _id: new Types.ObjectId(),
            gachaTier: GACHA_SAFE_LOCK_TIER,
            gachaTierEnteredAt: oldDate,
            save: jest.fn().mockResolvedValue(true),
        } as unknown as IUser;
        const decaySafe = await evaluateUserGachaTierDecay(tier3User);
        expect(decaySafe).toMatchObject({ decayed: false, previousTier: 3, newTier: 3 });

        const tier2User = {
            _id: new Types.ObjectId(),
            gachaTier: 2,
            gachaTierEnteredAt: oldDate,
            save: jest.fn().mockResolvedValue(true),
        } as unknown as IUser;
        const decayTier2 = await evaluateUserGachaTierDecay(tier2User);
        expect(decayTier2).toMatchObject({ decayed: true, previousTier: 2, newTier: 1 });
    });

    it('2. Admin Warehouse & 6-Section User Profile: returns unused vouchers and all 6 profile sections', async () => {
        const userId = new Types.ObjectId().toString();
        const now = new Date('2026-12-01T08:00:00.000Z');

        (UserInventory.findOne as jest.Mock).mockReturnValue(
            makeChain({
                user: userId,
                items: [
                    {
                        itemType: 'mystery_box',
                        mysteryBox: { _id: new Types.ObjectId(), name: 'Rương Bạc', rarity: 'rare' },
                        quantity: 2,
                        lastUpdated: now,
                    },
                    {
                        itemType: 'mystery_box',
                        mysteryBox: { _id: new Types.ObjectId(), name: 'Rương Rỗng', rarity: 'common' },
                        quantity: 0,
                        lastUpdated: now,
                    },
                ],
            })
        );
        (Voucher.find as jest.Mock).mockReturnValue(
            makeChain([
                {
                    _id: new Types.ObjectId(),
                    code: 'VCH-UNUSED',
                    reward: { _id: new Types.ObjectId(), title: 'Vé Trà Sữa', pointCost: 300, isActive: true },
                    pointCostSnapshot: 300,
                    rewardTitleSnapshot: 'Vé Trà Sữa',
                    purchaseDate: now,
                    status: 'active',
                },
            ])
        );

        const warehouseRes = await getAdminUserWarehouseInventory(userId);
        expect(warehouseRes.inventory).toHaveLength(1);
        expect(warehouseRes.unusedVouchers).toHaveLength(1);
        expect(warehouseRes.unusedVouchers[0].code).toBe('VCH-UNUSED');

        (User.findById as jest.Mock).mockReturnValue(
            makeChain({
                _id: userId,
                username: 'audit_player',
                email: 'audit@growary.test',
                role: 'user',
                coins: 1200,
                vipTier: 2,
                totalCoinsSpent: 2500,
                monthlySpending: 800,
                pendingCashback: 40,
                currentStreak: 12,
                longestStreak: 20,
                streakRestoresThisMonth: 1,
                lastStreakRestoreMonth: getVnMonthString(new Date()),
                gachaTier: 4,
                gachaTickets: 5,
            })
        );
        (UserPassProgress.findOne as jest.Mock).mockReturnValue(makeChain(null));
        (GachaHistory.countDocuments as jest.Mock).mockResolvedValue(4);
        (GachaHistory.find as jest.Mock).mockReturnValue(makeChain([]));
        (GachaLeaderboard.findOne as jest.Mock).mockReturnValue(makeChain(null));
        (UserBossCollection.find as jest.Mock).mockReturnValue(makeChain([]));
        (BossEvent.findOne as jest.Mock).mockReturnValue(makeChain(null));
        (BossRecord.findOne as jest.Mock).mockReturnValue(makeChain(null));
        (QuizAttempt.find as jest.Mock).mockReturnValue(makeChain([]));
        (DailyPlan.findOne as jest.Mock).mockReturnValue(makeChain(null));

        const profile = await getAdminUserProfileDetail(userId);
        expect(profile).toHaveProperty('user');
        expect(profile).toHaveProperty('shopVip');
        expect(profile).toHaveProperty('seasonPass');
        expect(profile).toHaveProperty('streak');
        expect(profile).toHaveProperty('gacha');
        expect(profile).toHaveProperty('eventsAndQuests');
        expect(profile.user.username).toBe('audit_player');
        expect(profile.shopVip.discountPercent).toBe(0);
    });

    it('3. Season Pass Elite & Vault: enforces dynamic season config and returns exact remainingCoins', async () => {
        const userId = new Types.ObjectId().toString();
        const seasonId = new Types.ObjectId();
        const customTiers = buildDefaultSeasonTiers('frame_s1').map((t) => ({ ...t, xpRequired: 200 }));
        const season = {
            _id: seasonId,
            seasonCode: 'Q4-2026',
            seasonNumber: 1,
            title: 'Mùa Audit',
            quarter: 4 as const,
            year: 2026,
            startDate: new Date('2026-10-01T00:00:00.000Z'),
            endDate: new Date('2026-12-31T16:59:59.000Z'),
            themeColor: '#6366F1',
            eliteAvatarFrameId: 'frame_s1',
            tiers: customTiers,
            quests: buildDefaultSeasonQuests(),
            isSettled: false,
            eliteUnlockCost: 1800,
            eliteFreeVipTier: 5,
            eliteBonusXp: 600,
            vaultMaxDeposit: 1200,
            vaultWithdrawLevel: 1,
            vaultLastDays: 7,
        };

        const progressDoc = {
            _id: new Types.ObjectId(),
            user: userId,
            seasonPass: seasonId,
            isEliteUnlocked: false,
            totalPassXp: 0,
            highestLevelReached: 1,
            claimedFreeLevels: [],
            claimedEliteLevels: [],
            claimedOverflowChests: 0,
            vaultCoins: 350,
            vaultDepositedTotal: 350,
            vaultWithdrawnTotal: 0,
        };

        (SeasonPass.findOneAndUpdate as jest.Mock).mockResolvedValue(season);
        (UserPassProgress.findOneAndUpdate as jest.Mock).mockResolvedValue(progressDoc);
        (UserPassProgress.updateOne as jest.Mock).mockResolvedValue({ modifiedCount: 1 });
        (User.findById as jest.Mock).mockResolvedValue({
            _id: userId,
            coins: 3000,
            vipTier: 2,
            unlockedAvatarFrames: [],
        });
        (User.findOneAndUpdate as jest.Mock).mockResolvedValue({
            _id: userId,
            coins: 1200,
            vipTier: 2,
            totalCoinsSpent: 1800,
        });
        (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({
            _id: userId,
            coins: 1200,
            vipTier: 2,
            totalCoinsSpent: 1800,
            unlockedAvatarFrames: ['frame_s1'],
        });
        (awardPassXp as jest.Mock).mockResolvedValue({ ...progressDoc, totalPassXp: 600 });

        const unlockRes = await unlockElitePass(userId);
        expect(unlockRes.remainingCoins).toBe(1200);
        expect(unlockRes.grantedRewards?.passXpAdded).toBe(600);

        (UserPassProgress.findOneAndUpdate as jest.Mock).mockResolvedValue({
            ...progressDoc,
            vaultCoins: 350,
            vaultWithdrawnTotal: 0,
        });
        (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({
            _id: userId,
            coins: 1550,
        });

        const withdrawRes = await withdrawVault(userId, new Date('2026-12-02T00:00:00.000Z'));
        expect(withdrawRes.remainingCoins).toBe(1550);
        expect(withdrawRes.progress.vaultCoins).toBe(0);
        expect(withdrawRes.progress.vaultWithdrawnTotal).toBe(350);
    });

    it('4. VIP Cashback & Discount: exposes numeric discountPercent, applies VIP discount, and doubles cashback during double_cashback', async () => {
        const tiers = await getVipTiersConfig();
        expect(tiers.length).toBeGreaterThan(0);
        for (const tier of tiers) {
            expect(typeof tier.discountPercent).toBe('number');
        }

        const discounted = calculateDiscountedPrice(1000, 3, null, undefined, 15);
        expect(discounted).toBe(850);

        (ShopEvent.findOne as jest.Mock).mockResolvedValue({
            type: 'double_cashback',
            isActive: true,
        });
        (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({
            _id: 'vip-user-1',
            vipTier: 2,
            totalCoinsSpent: 1000,
            monthlySpending: 1000,
            pendingCashback: 20,
            coins: 500,
            gachaTickets: 1,
            claimedVipTiers: [],
        });

        const spendRes = await recordCoinSpending({
            userId: 'vip-user-1',
            grossSpent: 500,
            netCoinsPaid: 500,
            vipTierBeforeSpend: 2,
        });
        // VIP tier 2 default cashback is 2% => floor(500 * 0.02) = 10, doubled to 20 by active double_cashback event
        expect(spendRes.cashbackAdded).toBe(20);
    });

    it('5. Streak Shield: defaults to 3 monthly shields, computes per-day/flat rescue costs, and reports remaining shields', async () => {
        const cfg = await getStreakShieldConfig();
        expect(cfg).toEqual({
            monthlyFreeShields: 3,
            rescueWindowDays: 3,
            coinCostMode: 'per_streak_day',
            coinCostAmount: 50,
        });

        expect(calculateStreakRescueCost(8, cfg)).toBe(400);
        expect(calculateStreakRescueCost(8, { ...cfg, coinCostMode: 'flat', coinCostAmount: 250 })).toBe(250);

        const now = new Date('2026-12-02T05:00:00.000Z');
        const info = buildUserStreakShieldInfo(
            {
                currentStreak: 8,
                streakRestoresThisMonth: 2,
                lastStreakRestoreMonth: getVnMonthString(now),
                streakGracePeriod: true,
                streakRescueDeadline: new Date('2026-12-05T05:00:00.000Z'),
                streakShieldLastUsedDate: null,
            },
            cfg,
            now
        );
        expect(info.remaining).toBe(1);
        expect(info.limit).toBe(3);
        expect(info.inRescueWindow).toBe(true);
        expect(info.rescueCost).toBe(400);
    });

    it('6. Reward Notifications & MysteryBox Description: persists type=reward safely and maps MysteryBox.description', async () => {
        const validUserId = new Types.ObjectId().toString();
        const boxId = new Types.ObjectId();

        await expect(
            notifyRewardReceived({ userId: 'not-an-object-id', title: 'Skip', message: 'Invalid' })
        ).resolves.toBeUndefined();
        expect(Notification.create).not.toHaveBeenCalled();

        await notifyRewardReceived({
            userId: validUserId,
            title: 'Thưởng Audit V3.1',
            message: '+100 Xu',
        });
        expect(Notification.create).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: validUserId,
                type: 'reward',
                title: 'Thưởng Audit V3.1',
            })
        );

        await notifyRewardBulk([
            { userId: 'bad', title: 'Ignore', message: 'Ignore' },
            { userId: validUserId, title: 'Bulk Reward', message: '+1 Vé' },
        ]);
        expect(Notification.insertMany).toHaveBeenCalledWith([
            expect.objectContaining({ userId: validUserId, type: 'reward', title: 'Bulk Reward' }),
        ]);

        (UserInventory.findOne as jest.Mock).mockReturnValue(
            makeChain({
                user: validUserId,
                items: [
                    {
                        itemType: 'mystery_box',
                        mysteryBox: {
                            _id: boxId,
                            name: 'Rương Báu Audit',
                            description: 'Mô tả rương từ database v3.1',
                            rarity: 'epic',
                            imageUrl: 'https://cdn.example.com/box.png',
                        },
                        quantity: 1,
                        lastUpdated: new Date('2026-12-02T00:00:00.000Z'),
                    },
                ],
            })
        );

        const invItems = await getUserInventoryItems(validUserId);
        const boxes = await getUserMysteryBoxes(validUserId);
        expect(invItems[0].description).toBe('Mô tả rương từ database v3.1');
        expect(boxes[0].description).toBe('Mô tả rương từ database v3.1');
    });
});
