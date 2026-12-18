import { Types } from 'mongoose';
import { Voucher as VoucherDTO } from '@shared';
import { getAdminUserWarehouseInventory } from '../../services/adminInventoryService';
import { getAdminUserProfileDetail } from '../../services/adminUserProfileService';
import {
    User,
    UserInventory,
    Voucher,
    UserPassProgress,
    GachaHistory,
    GachaLeaderboard,
    UserBossCollection,
    BossEvent,
    BossRecord,
    QuizAttempt,
    DailyPlan,
    SystemConfig,
} from '../../models';

jest.mock('../../models', () => ({
    User: {
        findById: jest.fn(),
    },
    UserInventory: {
        findOne: jest.fn(),
    },
    Voucher: {
        find: jest.fn(),
    },
    UserPassProgress: {
        findOne: jest.fn(),
    },
    GachaHistory: {
        countDocuments: jest.fn(),
        find: jest.fn(),
    },
    GachaLeaderboard: {
        findOne: jest.fn(),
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
    SystemConfig: {
        findOne: jest.fn(),
    },
}));

const makeChain = <T>(value: T) => ({
    select: jest.fn().mockReturnThis(),
    populate: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(value),
});

describe('Admin Inventory & User Profile Detail Services', () => {
    const userId = new Types.ObjectId().toString();

    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('getAdminUserWarehouseInventory', () => {
        it('should return only unused vouchers (active, pending_use) and exclude used/expired vouchers', async () => {
            const rewardId = new Types.ObjectId();
            const now = new Date('2026-12-01T10:00:00.000Z');

            (UserInventory.findOne as jest.Mock).mockReturnValue(
                makeChain({
                    user: userId,
                    items: [
                        {
                            itemType: 'mystery_box',
                            mysteryBox: {
                                _id: new Types.ObjectId(),
                                name: 'Rương Vàng',
                                description: 'Mô tả rương',
                                rarity: 'rare',
                                imageUrl: 'https://cdn.example.com/box.png',
                            },
                            quantity: 2,
                            lastUpdated: now,
                        },
                    ],
                })
            );

            const mockVouchers = [
                {
                    _id: new Types.ObjectId(),
                    code: 'VCH-ACTIVE1',
                    reward: { _id: rewardId, title: 'Ly Giữ Nhiệt', imageUrl: 'https://cdn.example.com/cup.png', pointCost: 500, isActive: true },
                    pointCostSnapshot: 500,
                    rewardTitleSnapshot: 'Ly Giữ Nhiệt',
                    purchaseDate: now,
                    createdAt: now,
                    status: 'active',
                },
                {
                    _id: new Types.ObjectId(),
                    code: 'VCH-PEND2',
                    reward: { _id: rewardId, title: 'Áo Thun', imageUrl: 'https://cdn.example.com/shirt.png', pointCost: 1200, isActive: true },
                    pointCostSnapshot: 1200,
                    rewardTitleSnapshot: 'Áo Thun',
                    purchaseDate: now,
                    createdAt: now,
                    status: 'pending_use',
                },
                {
                    _id: new Types.ObjectId(),
                    code: 'VCH-USED3',
                    reward: { _id: rewardId, title: 'Sticker', pointCost: 100, isActive: true },
                    pointCostSnapshot: 100,
                    rewardTitleSnapshot: 'Sticker',
                    purchaseDate: now,
                    status: 'used',
                },
                {
                    _id: new Types.ObjectId(),
                    code: 'VCH-EXP4',
                    reward: { _id: rewardId, title: 'Mũ', pointCost: 300, isActive: true },
                    pointCostSnapshot: 300,
                    rewardTitleSnapshot: 'Mũ',
                    purchaseDate: now,
                    status: 'expired',
                },
            ];

            (Voucher.find as jest.Mock).mockReturnValue(
                makeChain(mockVouchers.filter((v) => v.status === 'active' || v.status === 'pending_use'))
            );

            const result = await getAdminUserWarehouseInventory(userId);

            expect(Voucher.find).toHaveBeenCalledWith({
                user: userId,
                status: { $in: ['active', 'pending_use'] },
            });
            expect(result.unusedVouchers).toHaveLength(2);
            expect(result.unusedVouchers.map((v: VoucherDTO) => v.code)).toEqual(['VCH-ACTIVE1', 'VCH-PEND2']);
            expect(result.inventory).toHaveLength(1);
            expect(result.inventory[0]?.description).toBe('Mô tả rương');
            expect(result.inventory[0]?.imageUrl).toBe('https://cdn.example.com/box.png');
        });

        it('should filter out inventory items with quantity <= 0 and not crash when UserInventory is null', async () => {
            (UserInventory.findOne as jest.Mock).mockReturnValue(makeChain(null));
            (Voucher.find as jest.Mock).mockReturnValue(makeChain([]));

            const emptyResult = await getAdminUserWarehouseInventory(userId);
            expect(emptyResult).toEqual({ inventory: [], unusedVouchers: [] });

            const spId1 = new Types.ObjectId();
            const spId2 = new Types.ObjectId();
            const now = new Date();
            (UserInventory.findOne as jest.Mock).mockReturnValue(
                makeChain({
                    user: userId,
                    items: [
                        {
                            itemType: 'special_item',
                            specialItem: {
                                _id: spId1,
                                name: 'Vé Giảm 50K',
                                description: 'Hết số lượng',
                                imageUrl: '🎟️',
                                type: 'coupon_discount_50k',
                                isFragmentable: false,
                                requiredFragments: 10,
                            },
                            rewardForm: 'full',
                            quantity: 0,
                            lastUpdated: now,
                        },
                        {
                            itemType: 'special_item',
                            specialItem: {
                                _id: spId2,
                                name: 'Áo Hoodie',
                                description: 'Mảnh ghép áo',
                                imageUrl: 'https://cdn.example.com/hoodie.png',
                                type: 'merch_hoodie',
                                isFragmentable: true,
                                requiredFragments: 12,
                            },
                            rewardForm: 'fragment',
                            quantity: 5,
                            lastUpdated: now,
                        },
                    ],
                })
            );

            const filteredResult = await getAdminUserWarehouseInventory(userId);
            expect(filteredResult.inventory).toHaveLength(1);
            expect(filteredResult.inventory[0]?.displayName).toBe('Mảnh Áo Hoodie');
            expect(filteredResult.inventory[0]?.description).toBe('Mảnh ghép áo');
            expect(filteredResult.inventory[0]?.imageUrl).toBe('https://cdn.example.com/hoodie.png');
            expect(filteredResult.inventory[0]?.requiredFragments).toBe(12);
        });
    });

    describe('getAdminUserProfileDetail', () => {
        it('should aggregate all 6 sections (user, shopVip, seasonPass, streak, gacha, eventsAndQuests) and return clean nulls/zeros for brand-new users', async () => {
            const createdAt = new Date('2026-10-01T00:00:00.000Z');
            (User.findById as jest.Mock).mockReturnValue(
                makeChain({
                    _id: userId,
                    username: 'newbie',
                    email: 'newbie@growary.app',
                    role: 'user',
                    coins: 0,
                    xp: 0,
                    level: 1,
                    currentPoints: 0,
                    totalPointsEarned: 0,
                    totalCoinsSpent: 0,
                    gachaTickets: 0,
                    gachaTier: 1,
                    vipTier: 0,
                    monthlySpending: 0,
                    pendingCashback: 0,
                    currentStreak: 0,
                    longestStreak: 0,
                    claimedMilestones: [],
                    pendingPenalties: [],
                    settings: { pushNotifications: true, timezone: 'Asia/Ho_Chi_Minh' },
                    createdAt,
                })
            );
            (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
            (Voucher.find as jest.Mock).mockReturnValue(makeChain([]));
            (UserPassProgress.findOne as jest.Mock).mockReturnValue(makeChain(null));
            (GachaHistory.countDocuments as jest.Mock).mockResolvedValue(0);
            (GachaHistory.find as jest.Mock).mockReturnValue(makeChain([]));
            (GachaLeaderboard.findOne as jest.Mock).mockReturnValue(makeChain(null));
            (UserBossCollection.find as jest.Mock).mockReturnValue(makeChain([]));
            (BossEvent.findOne as jest.Mock).mockReturnValue(makeChain(null));
            (QuizAttempt.find as jest.Mock).mockReturnValue(makeChain([]));
            (DailyPlan.findOne as jest.Mock).mockReturnValue(makeChain(null));

            const brandNewProfile = await getAdminUserProfileDetail(userId);

            expect(brandNewProfile.user.username).toBe('newbie');
            expect(brandNewProfile.shopVip.vipTier).toBe(0);
            expect(brandNewProfile.shopVip.voucherCounts).toEqual({
                active: 0,
                pending_use: 0,
                used: 0,
                expired: 0,
                total: 0,
            });
            expect(brandNewProfile.shopVip.recentVouchers).toEqual([]);
            expect(brandNewProfile.seasonPass).toEqual({
                seasonCode: null,
                seasonTitle: null,
                currentLevel: 0,
                totalPassXp: 0,
                highestLevelReached: 0,
                isEliteUnlocked: false,
                eliteUnlockedVia: null,
                vaultCoins: 0,
                vaultDepositedTotal: 0,
                vaultWithdrawnTotal: 0,
                claimedFreeCount: 0,
                claimedEliteCount: 0,
                claimedOverflowChests: 0,
            });
            expect(brandNewProfile.streak.currentStreak).toBe(0);
            expect(brandNewProfile.streak.streakShieldInfo).toEqual({
                remaining: 3,
                limit: 3,
                used: 0,
                inRescueWindow: false,
                rescueDeadline: null,
                rescueCost: 0,
                lastShieldUsedDate: null,
            });
            expect(brandNewProfile.gacha.gachaTier).toBe(1);
            expect(brandNewProfile.gacha.daysUntilDecay).toBeNull();
            expect(brandNewProfile.gacha.totalSpinsAllTime).toBe(0);
            expect(brandNewProfile.gacha.recentSpins).toEqual([]);
            expect(brandNewProfile.eventsAndQuests).toEqual({
                activeBoss: null,
                bossCollectionsUnlocked: 0,
                bossCollectionsCompleted: 0,
                quizAttemptsTotal: 0,
                quizBestScore: 0,
                quizTotalCoinsEarned: 0,
                todayPlan: {
                    date: null,
                    totalTasks: 0,
                    completedTasks: 0,
                    totalPointsEarned: 0,
                },
            });

            // Also verify full 6-section aggregation for an active user
            const now = new Date();
            const enteredAt = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);
            const rescueDeadline = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
            const bossId = new Types.ObjectId();
            const activeUserId = new Types.ObjectId().toString();

            (User.findById as jest.Mock).mockReturnValue(
                makeChain({
                    _id: activeUserId,
                    username: 'veteran',
                    email: 'vet@growary.app',
                    role: 'user',
                    coins: 2500,
                    xp: 450,
                    level: 8,
                    currentPoints: 2500,
                    totalPointsEarned: 12000,
                    totalCoinsSpent: 45000,
                    gachaTickets: 4,
                    gachaTier: 4,
                    gachaTierEnteredAt: enteredAt,
                    vipTier: 1,
                    monthlySpending: 15000,
                    pendingCashback: 150,
                    currentStreak: 12,
                    longestStreak: 20,
                    streakRestoresThisMonth: 3,
                    lastStreakRestoreMonth: `${new Date(now.getTime() + 7 * 60 * 60 * 1000).getUTCFullYear()}-${String(new Date(now.getTime() + 7 * 60 * 60 * 1000).getUTCMonth() + 1).padStart(2, '0')}`,
                    streakGracePeriod: true,
                    missedStreakDate: enteredAt,
                    streakRescueDeadline: rescueDeadline,
                    claimedMilestones: [new Types.ObjectId(), new Types.ObjectId()],
                    pendingPenalties: [{ penaltyAmount: 50, reason: 'missed', createdAt: now }],
                    settings: { pushNotifications: true, timezone: 'Asia/Ho_Chi_Minh' },
                    createdAt,
                })
            );
            (SystemConfig.findOne as jest.Mock).mockImplementation((q: { key: string }) => {
                if (q.key === 'streak_shield_config') {
                    return Promise.resolve({
                        key: 'streak_shield_config',
                        value: JSON.stringify({
                            monthlyFreeShields: 3,
                            rescueWindowDays: 3,
                            coinCostMode: 'per_streak_day',
                            coinCostAmount: 50,
                        }),
                    });
                }
                return Promise.resolve(null);
            });
            (Voucher.find as jest.Mock).mockReturnValue(
                makeChain([
                    { _id: new Types.ObjectId(), code: 'V1', rewardTitleSnapshot: 'A', pointCostSnapshot: 100, status: 'active', purchaseDate: now },
                    { _id: new Types.ObjectId(), code: 'V2', rewardTitleSnapshot: 'B', pointCostSnapshot: 200, status: 'used', purchaseDate: now, usedAt: now },
                ])
            );
            (UserPassProgress.findOne as jest.Mock).mockReturnValue(
                makeChain({
                    seasonPass: { seasonCode: 'Q4-2026', title: 'Mùa 1', tiers: [] },
                    totalPassXp: 1250,
                    highestLevelReached: 13,
                    isEliteUnlocked: true,
                    eliteUnlockedVia: 'coins',
                    vaultCoins: 400,
                    vaultDepositedTotal: 600,
                    vaultWithdrawnTotal: 200,
                    claimedFreeLevels: [1, 2, 3],
                    claimedEliteLevels: [1, 2],
                    claimedOverflowChests: 0,
                })
            );
            (GachaHistory.countDocuments as jest.Mock).mockResolvedValue(14);
            (GachaHistory.find as jest.Mock).mockReturnValue(
                makeChain([
                    {
                        _id: new Types.ObjectId(),
                        itemDetails: { name: 'Rương Sử Thi', type: 'mystery_box', rarity: 'epic', tier: 4 },
                        createdAt: now,
                    },
                ])
            );
            (GachaLeaderboard.findOne as jest.Mock).mockReturnValue(
                makeChain({ totalScore: 125, spinCount: 5, bestRarity: 'epic' })
            );
            (UserBossCollection.find as jest.Mock).mockReturnValue(
                makeChain([
                    { unlockedBosses: [bossId], isCompleted: true },
                    { unlockedBosses: [bossId], isCompleted: false },
                ])
            );
            (BossEvent.findOne as jest.Mock).mockReturnValue(makeChain({ _id: bossId, title: 'Rồng Lửa' }));
            (BossRecord.findOne as jest.Mock).mockReturnValue(
                makeChain({ totalDamageDealt: 850, accumulatedCoins: 300, attackPoints: 5 })
            );
            (QuizAttempt.find as jest.Mock).mockReturnValue(
                makeChain([
                    { score: 80, coinsEarned: 120 },
                    { score: 95, coinsEarned: 180 },
                ])
            );
            (DailyPlan.findOne as jest.Mock).mockReturnValue(
                makeChain({
                    date: now,
                    tasks: [{ isCompleted: true }, { isCompleted: true }, { isCompleted: false }],
                    totalPointsEarned: 45,
                })
            );

            const activeProfile = await getAdminUserProfileDetail(activeUserId);

            expect(activeProfile.shopVip.vipTier).toBe(1);
            expect(activeProfile.shopVip.voucherCounts).toEqual({
                active: 1,
                pending_use: 0,
                used: 1,
                expired: 0,
                total: 2,
            });
            expect(activeProfile.seasonPass.seasonCode).toBe('Q4-2026');
            expect(activeProfile.seasonPass.currentLevel).toBe(13);
            expect(activeProfile.seasonPass.claimedFreeCount).toBe(3);
            expect(activeProfile.streak.streakShieldInfo.used).toBe(3);
            expect(activeProfile.streak.streakShieldInfo.remaining).toBe(0);
            expect(activeProfile.streak.streakShieldInfo.inRescueWindow).toBe(true);
            expect(activeProfile.streak.streakShieldInfo.rescueCost).toBe(600);
            expect(activeProfile.streak.pendingPenaltiesTotalAmount).toBe(50);
            expect(activeProfile.streak.claimedMilestonesCount).toBe(2);
            expect(activeProfile.gacha.daysInCurrentTier).toBe(5);
            expect(activeProfile.gacha.daysUntilDecay).toBe(9);
            expect(activeProfile.gacha.currentWeekScore).toBe(125);
            expect(activeProfile.gacha.recentSpins).toHaveLength(1);
            expect(activeProfile.eventsAndQuests.activeBoss).toEqual({
                eventId: String(bossId),
                bossTitle: 'Rồng Lửa',
                totalDamageDealt: 850,
                accumulatedCoins: 300,
                attackPoints: 5,
            });
            expect(activeProfile.eventsAndQuests.bossCollectionsUnlocked).toBe(2);
            expect(activeProfile.eventsAndQuests.bossCollectionsCompleted).toBe(1);
            expect(activeProfile.eventsAndQuests.quizAttemptsTotal).toBe(2);
            expect(activeProfile.eventsAndQuests.quizBestScore).toBe(95);
            expect(activeProfile.eventsAndQuests.quizTotalCoinsEarned).toBe(300);
            expect(activeProfile.eventsAndQuests.todayPlan.completedTasks).toBe(2);
            expect(activeProfile.eventsAndQuests.todayPlan.totalTasks).toBe(3);
        });
    });
});
