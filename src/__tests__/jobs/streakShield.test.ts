import {
    getStreakShieldConfig,
    updateStreakShieldConfig,
    calculateStreakRescueCost,
    buildUserStreakShieldInfo,
    rescueStreakWithCoins,
    abandonStreak,
} from '../../services/streakShieldService';
import { processDailyStreakCheck } from '../../jobs/streak';
import { recordCoinSpending } from '../../services/vipService';
import { User, DailyPlan, BossEvent, SystemConfig, Notification } from '../../models';
import { BOSS_HEAL_AMOUNT, getStartOfDay } from '../../constants';
import type { StreakShieldConfigDTO } from '@shared';
import type { IUser } from '../../models/User';

jest.mock('../../models', () => ({
    User: {
        find: jest.fn(),
        findById: jest.fn(),
        findOneAndUpdate: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        bulkWrite: jest.fn(),
    },
    DailyPlan: {
        find: jest.fn(),
    },
    BossEvent: {
        find: jest.fn(),
    },
    SystemConfig: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    Notification: {
        create: jest.fn(),
        insertMany: jest.fn(),
    },
}));

jest.mock('../../services/vipService', () => ({
    recordCoinSpending: jest.fn(),
}));

const DEFAULT_CFG: StreakShieldConfigDTO = {
    monthlyFreeShields: 3,
    rescueWindowDays: 3,
    coinCostMode: 'per_streak_day',
    coinCostAmount: 50,
};

describe('Streak Shield & 3-Day Coin Rescue System (TDD)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
        (Notification.create as jest.Mock).mockResolvedValue({});
        (Notification.insertMany as jest.Mock).mockResolvedValue([]);
        (User.bulkWrite as jest.Mock).mockResolvedValue({ modifiedCount: 1 });
        (recordCoinSpending as jest.Mock).mockResolvedValue({
            cashbackAdded: 0,
            rankedUp: false,
            newVipTier: 0,
        });
    });

    describe('Config & Cost Helpers', () => {
        it('returns default streak shield config when SystemConfig is absent and updates config', async () => {
            const cfg = await getStreakShieldConfig();
            expect(cfg).toEqual(DEFAULT_CFG);

            const updatedInput: StreakShieldConfigDTO = {
                monthlyFreeShields: 4,
                rescueWindowDays: 5,
                coinCostMode: 'flat',
                coinCostAmount: 250,
            };
            (SystemConfig.findOneAndUpdate as jest.Mock).mockResolvedValue({
                key: 'streak_shield_config',
                value: JSON.stringify(updatedInput),
            });

            const saved = await updateStreakShieldConfig(updatedInput);
            expect(SystemConfig.findOneAndUpdate).toHaveBeenCalledWith(
                { key: 'streak_shield_config' },
                { value: JSON.stringify(updatedInput) },
                { upsert: true, new: true }
            );
            expect(saved).toEqual(updatedInput);
        });
    });

    describe('Daily Cron Shield & Rescue Window Logic', () => {
        it('should auto-deduct 1 monthly shield on missed day while shields remain (< 3/month), preserve currentStreak, record lastShieldUsedDate, and send mailbox notification', async () => {
            const refDate = new Date('2026-11-08T00:00:00.000Z');
            const expectedYesterday = getStartOfDay(refDate);
            expectedYesterday.setDate(expectedYesterday.getDate() - 1);

            const mockUser = {
                _id: 'user-shield-1',
                currentStreak: 7,
                streakGracePeriod: false,
                streakRestoresThisMonth: 1,
                lastStreakRestoreMonth: '2026-11',
            };

            (User.find as jest.Mock).mockResolvedValue([mockUser]);
            (DailyPlan.find as jest.Mock).mockResolvedValue([]);
            (BossEvent.find as jest.Mock).mockResolvedValue([]);

            const res = await processDailyStreakCheck(refDate);

            expect(res.usersShielded).toContain('user-shield-1');
            expect(res.usersInGrace).not.toContain('user-shield-1');
            expect(res.usersReset).not.toContain('user-shield-1');
            expect(User.bulkWrite).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({
                        updateOne: expect.objectContaining({
                            filter: { _id: 'user-shield-1' },
                            update: expect.objectContaining({
                                $set: expect.objectContaining({
                                    streakRestoresThisMonth: 2,
                                    lastStreakRestoreMonth: '2026-11',
                                    streakShieldLastUsedDate: expectedYesterday,
                                }),
                            }),
                        }),
                    }),
                ])
            );
            expect(Notification.insertMany).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({
                        userId: 'user-shield-1',
                        type: 'reward',
                        message: expect.stringContaining('1/3'),
                    }),
                ])
            );
        });

        it('should enter 3-day rescue window (streakGracePeriod=true, streakRescueDeadline=missedDate+3d) when user misses a day after all 3 monthly shields are exhausted', async () => {
            const refDate = new Date('2026-11-15T00:00:00.000Z');
            const expectedYesterday = getStartOfDay(refDate);
            expectedYesterday.setDate(expectedYesterday.getDate() - 1);
            const expectedDeadline = new Date(expectedYesterday.getTime() + 3 * 86400000);

            const mockUser = {
                _id: 'user-exhausted-1',
                currentStreak: 12,
                streakGracePeriod: false,
                streakRestoresThisMonth: 3,
                lastStreakRestoreMonth: '2026-11',
            };

            (User.find as jest.Mock).mockResolvedValue([mockUser]);
            (DailyPlan.find as jest.Mock).mockResolvedValue([]);
            (BossEvent.find as jest.Mock).mockResolvedValue([]);

            const res = await processDailyStreakCheck(refDate);

            expect(res.usersInGrace).toContain('user-exhausted-1');
            expect(res.usersReset).not.toContain('user-exhausted-1');
            expect(User.bulkWrite).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({
                        updateOne: expect.objectContaining({
                            filter: { _id: 'user-exhausted-1' },
                            update: expect.objectContaining({
                                $set: expect.objectContaining({
                                    streakGracePeriod: true,
                                    missedStreakDate: expectedYesterday,
                                    streakRescueDeadline: expectedDeadline,
                                }),
                            }),
                        }),
                    }),
                ])
            );
            expect(Notification.insertMany).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({
                        userId: 'user-exhausted-1',
                        type: 'reward',
                        message: expect.stringContaining('3 ngày'),
                    }),
                ])
            );
        });

        it('should automatically reset currentStreak to 0 and heal active bosses if user does not rescue after 3 days', async () => {
            const deadline = new Date('2026-11-12T17:00:00.000Z');
            const mockBoss = {
                _id: 'boss-1',
                title: 'Chronos Dragon',
                maxHp: 1000,
                currentHp: 400,
                save: jest.fn().mockResolvedValue(true),
            };

            // Still inside 3-day rescue window -> keep waiting, do not reset
            const withinWindowUser = {
                _id: 'user-wait-1',
                currentStreak: 15,
                streakGracePeriod: true,
                streakRescueDeadline: deadline,
                streakRestoresThisMonth: 3,
                lastStreakRestoreMonth: '2026-11',
            };
            (User.find as jest.Mock).mockResolvedValue([withinWindowUser]);
            (DailyPlan.find as jest.Mock).mockResolvedValue([]);
            (BossEvent.find as jest.Mock).mockResolvedValue([mockBoss]);

            const withinRes = await processDailyStreakCheck(new Date('2026-11-12T10:00:00.000Z'));
            expect(withinRes.usersInGrace).toContain('user-wait-1');
            expect(withinRes.usersReset).not.toContain('user-wait-1');
            expect(mockBoss.save).not.toHaveBeenCalled();

            // Past 3-day rescue deadline -> reset streak to 0 and heal active boss
            jest.clearAllMocks();
            (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
            (Notification.insertMany as jest.Mock).mockResolvedValue([]);
            (User.bulkWrite as jest.Mock).mockResolvedValue({ modifiedCount: 1 });
            (User.find as jest.Mock).mockResolvedValue([withinWindowUser]);
            (DailyPlan.find as jest.Mock).mockResolvedValue([]);
            (BossEvent.find as jest.Mock).mockResolvedValue([mockBoss]);

            const expiredRes = await processDailyStreakCheck(new Date('2026-11-13T17:00:01.000Z'));
            expect(expiredRes.usersReset).toContain('user-wait-1');
            expect(expiredRes.usersInGrace).not.toContain('user-wait-1');
            expect(User.bulkWrite).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({
                        updateOne: expect.objectContaining({
                            filter: { _id: 'user-wait-1' },
                            update: expect.objectContaining({
                                $set: expect.objectContaining({
                                    currentStreak: 0,
                                    streakGracePeriod: false,
                                    streakRescueDeadline: null,
                                    missedStreakDate: null,
                                }),
                            }),
                        }),
                    }),
                ])
            );
            expect(mockBoss.currentHp).toBe(400 + BOSS_HEAL_AMOUNT);
            expect(mockBoss.save).toHaveBeenCalled();
            expect(Notification.insertMany).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({
                        userId: 'user-wait-1',
                        type: 'reward',
                        message: expect.stringContaining('15 ngày'),
                    }),
                ])
            );
        });

        it('should reset monthly shield usage back to 0 when VN calendar month rolls over', async () => {
            const rolloverRef = new Date('2026-11-02T00:00:00.000Z'); // VN: 2026-11-02 07:00 -> month '2026-11'
            const mockUser = {
                _id: 'user-rollover-1',
                currentStreak: 9,
                streakGracePeriod: false,
                streakRestoresThisMonth: 3,
                lastStreakRestoreMonth: '2026-10',
            };

            const info = buildUserStreakShieldInfo(mockUser as unknown as IUser, DEFAULT_CFG, rolloverRef);
            expect(info.used).toBe(0);
            expect(info.remaining).toBe(3);

            (User.find as jest.Mock).mockResolvedValue([mockUser]);
            (DailyPlan.find as jest.Mock).mockResolvedValue([]);
            (BossEvent.find as jest.Mock).mockResolvedValue([]);

            const res = await processDailyStreakCheck(rolloverRef);
            expect(res.usersShielded).toContain('user-rollover-1');
            expect(res.usersInGrace).not.toContain('user-rollover-1');
            expect(User.bulkWrite).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({
                        updateOne: expect.objectContaining({
                            filter: { _id: 'user-rollover-1' },
                            update: expect.objectContaining({
                                $set: expect.objectContaining({
                                    streakRestoresThisMonth: 1,
                                    lastStreakRestoreMonth: '2026-11',
                                }),
                            }),
                        }),
                    }),
                ])
            );
        });

        it('should backfill streakRescueDeadline or reset expired legacy streakGracePeriod users when streakRescueDeadline is null', async () => {
            const refDateWithin = new Date('2026-11-11T00:00:00.000Z');
            const missedDate = new Date('2026-11-09T17:00:00.000Z');
            const expectedBackfillDeadline = new Date(missedDate.getTime() + 3 * 86400000);

            const legacyWithin = {
                _id: 'user-legacy-within',
                currentStreak: 6,
                streakGracePeriod: true,
                missedStreakDate: missedDate,
                streakRescueDeadline: null,
            };

            (User.find as jest.Mock).mockResolvedValue([legacyWithin]);
            (DailyPlan.find as jest.Mock).mockResolvedValue([]);
            (BossEvent.find as jest.Mock).mockResolvedValue([]);

            const withinRes = await processDailyStreakCheck(refDateWithin);
            expect(withinRes.usersInGrace).toContain('user-legacy-within');
            expect(withinRes.usersReset).not.toContain('user-legacy-within');
            expect(User.bulkWrite).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({
                        updateOne: expect.objectContaining({
                            filter: { _id: 'user-legacy-within' },
                            update: expect.objectContaining({
                                $set: expect.objectContaining({
                                    streakRescueDeadline: expectedBackfillDeadline,
                                }),
                            }),
                        }),
                    }),
                ])
            );

            jest.clearAllMocks();
            (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
            (Notification.insertMany as jest.Mock).mockResolvedValue([]);
            (User.bulkWrite as jest.Mock).mockResolvedValue({ modifiedCount: 1 });
            (User.find as jest.Mock).mockResolvedValue([legacyWithin]);
            (DailyPlan.find as jest.Mock).mockResolvedValue([]);
            (BossEvent.find as jest.Mock).mockResolvedValue([]);

            const expiredRes = await processDailyStreakCheck(new Date('2026-11-13T00:00:00.000Z'));
            expect(expiredRes.usersReset).toContain('user-legacy-within');
        });
    });

    describe('Coin Rescue & Abandon Actions', () => {
        it('should allow rescuing streak with coins within 3-day window using Admin-configured cost (both per_streak_day and flat modes), deduct coins atomically, record VIP spending, and clear rescue window', async () => {
            const now = new Date('2026-11-16T10:00:00.000Z');
            const deadline = new Date('2026-11-18T17:00:00.000Z');

            // 1. per_streak_day mode: 10 streak * 50 = 500 coins
            expect(calculateStreakRescueCost(10, DEFAULT_CFG)).toBe(500);
            (User.findById as jest.Mock).mockResolvedValue({
                _id: 'user-rescue-1',
                coins: 1200,
                vipTier: 2,
                currentStreak: 10,
                streakGracePeriod: true,
                streakRescueDeadline: deadline,
            });
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue({
                _id: 'user-rescue-1',
                coins: 700,
                currentStreak: 10,
                streakGracePeriod: false,
            });

            const perDayResult = await rescueStreakWithCoins('user-rescue-1', now);
            expect(perDayResult).toEqual({
                currentStreak: 10,
                coinsSpent: 500,
                remainingCoins: 700,
            });
            expect(User.findOneAndUpdate).toHaveBeenCalledWith(
                expect.objectContaining({
                    _id: 'user-rescue-1',
                    coins: { $gte: 500 },
                    streakGracePeriod: true,
                }),
                expect.objectContaining({
                    $inc: { coins: -500 },
                    $set: {
                        streakGracePeriod: false,
                        streakRescueDeadline: null,
                        missedStreakDate: null,
                    },
                }),
                { new: true }
            );
            expect(recordCoinSpending).toHaveBeenCalledWith({
                userId: 'user-rescue-1',
                grossSpent: 500,
                netCoinsPaid: 500,
                vipTierBeforeSpend: 2,
            });
            expect(Notification.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'user-rescue-1',
                    type: 'reward',
                })
            );

            // 2. flat mode: fixed 300 coins regardless of streak length
            jest.clearAllMocks();
            const flatCfg: StreakShieldConfigDTO = {
                monthlyFreeShields: 3,
                rescueWindowDays: 3,
                coinCostMode: 'flat',
                coinCostAmount: 300,
            };
            expect(calculateStreakRescueCost(10, flatCfg)).toBe(300);
            (SystemConfig.findOne as jest.Mock).mockResolvedValue({
                key: 'streak_shield_config',
                value: JSON.stringify(flatCfg),
            });
            (User.findById as jest.Mock).mockResolvedValue({
                _id: 'user-rescue-2',
                coins: 500,
                vipTier: 1,
                currentStreak: 25,
                streakGracePeriod: true,
                streakRescueDeadline: deadline,
            });
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue({
                _id: 'user-rescue-2',
                coins: 200,
                currentStreak: 25,
                streakGracePeriod: false,
            });
            (Notification.create as jest.Mock).mockResolvedValue({});
            (recordCoinSpending as jest.Mock).mockResolvedValue({
                cashbackAdded: 0,
                rankedUp: false,
                newVipTier: 1,
            });

            const flatResult = await rescueStreakWithCoins('user-rescue-2', now);
            expect(flatResult).toEqual({
                currentStreak: 25,
                coinsSpent: 300,
                remainingCoins: 200,
            });
            expect(recordCoinSpending).toHaveBeenCalledWith({
                userId: 'user-rescue-2',
                grossSpent: 300,
                netCoinsPaid: 300,
                vipTierBeforeSpend: 1,
            });
        });

        it('should reset streak immediately when user calls abandonStreak', async () => {
            (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({
                _id: 'user-abandon-1',
                currentStreak: 0,
                streakGracePeriod: false,
                streakRescueDeadline: null,
                missedStreakDate: null,
            });

            const res = await abandonStreak('user-abandon-1');
            expect(res).toEqual({ currentStreak: 0 });
            expect(User.findByIdAndUpdate).toHaveBeenCalledWith(
                'user-abandon-1',
                {
                    $set: {
                        currentStreak: 0,
                        streakGracePeriod: false,
                        streakRescueDeadline: null,
                        missedStreakDate: null,
                    },
                },
                { new: true }
            );
        });
    });
});
