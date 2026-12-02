import { getVnMonthString, processDailyStreakCheck } from '../../jobs/streak';
import { applyDailyTaskStreakProgress } from '../../services/planService';
import { User, DailyPlan, BossEvent } from '../../models';
import type { IUser } from '../../models/User';
import { BOSS_HEAL_AMOUNT, getStartOfDay } from '../../constants';

jest.mock('../../models', () => ({
    User: {
        find: jest.fn(),
        updateMany: jest.fn(),
        bulkWrite: jest.fn(),
    },
    DailyPlan: {
        find: jest.fn(),
    },
    BossEvent: {
        find: jest.fn(),
    },
}));

describe('Streak Shield & Rescue Window System (Updated Rule)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('getVnMonthString', () => {
        it('should format date to YYYY-MM in Vietnam timezone UTC+7', () => {
            const date = new Date('2026-10-31T18:00:00.000Z'); // 01:00 on Nov 1st in VN
            expect(getVnMonthString(date)).toBe('2026-11');
        });
    });

    describe('applyDailyTaskStreakProgress (Rescue Window Guard & Normal Progress)', () => {
        it('should NOT consume a free restore or auto-clear streakGracePeriod when user is in coin rescue window', () => {
            const mockUser = {
                currentStreak: 5,
                longestStreak: 5,
                streakGracePeriod: true,
                missedStreakDate: new Date('2026-11-07'),
                streakRescueDeadline: new Date('2026-11-10'),
                streakRestoresThisMonth: 3,
                lastStreakRestoreMonth: '2026-11',
            } as unknown as IUser;

            const now = new Date('2026-11-08T10:00:00.000Z');
            const result = applyDailyTaskStreakProgress(mockUser, 3, false, now);

            expect(result.streakUpdated).toBe(false);
            expect(result.restoredGrace).toBe(false);
            expect(mockUser.streakGracePeriod).toBe(true);
            expect(mockUser.streakRestoresThisMonth).toBe(3);
            expect(mockUser.currentStreak).toBe(5);
        });

        it('should normally increment streak for user not in grace period', () => {
            const mockUser = {
                currentStreak: 2,
                longestStreak: 5,
                streakGracePeriod: false,
            } as unknown as IUser;

            const result = applyDailyTaskStreakProgress(mockUser, 3, false);
            expect(result.streakUpdated).toBe(true);
            expect(result.restoredGrace).toBe(false);
            expect(mockUser.currentStreak).toBe(3);
            expect(mockUser.longestStreak).toBe(5);
        });
    });

    describe('processDailyStreakCheck (Cron Job Logic)', () => {
        it('Case 1: Day 1 missed (even with no DailyPlan) -> auto-deducts 1 monthly shield if shields remain (< 3)', async () => {
            const refDate = new Date('2026-11-08T00:00:00.000Z');
            const expectedYesterday = getStartOfDay(refDate);
            expectedYesterday.setDate(expectedYesterday.getDate() - 1);

            const mockUser = {
                _id: 'user1',
                currentStreak: 5,
                streakGracePeriod: false,
                streakRestoresThisMonth: 1,
                lastStreakRestoreMonth: '2026-11',
            };

            (User.find as jest.Mock).mockResolvedValue([mockUser]);
            (DailyPlan.find as jest.Mock).mockResolvedValue([]); // No plan created yesterday!
            (BossEvent.find as jest.Mock).mockResolvedValue([]);

            const res = await processDailyStreakCheck(refDate);

            expect(res.usersShielded).toContain('user1');
            expect(res.usersInGrace).not.toContain('user1');
            expect(res.usersReset).not.toContain('user1');
            expect(User.bulkWrite).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({
                        updateOne: expect.objectContaining({
                            filter: { _id: 'user1' },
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
        });

        it('Case 3: Rescue window expired past deadline -> streak resets to 0 and heals active boss', async () => {
            const mockUser = {
                _id: 'user2',
                currentStreak: 5,
                streakGracePeriod: true,
                streakRescueDeadline: new Date('2026-11-08T17:00:00.000Z'),
                streakRestoresThisMonth: 3,
                lastStreakRestoreMonth: '2026-11',
            };

            const mockBoss = {
                _id: 'boss1',
                title: 'Giga Boss',
                maxHp: 1000,
                currentHp: 500,
                save: jest.fn().mockResolvedValue(true),
            };

            (User.find as jest.Mock).mockResolvedValue([mockUser]);
            (DailyPlan.find as jest.Mock).mockResolvedValue([]);
            (BossEvent.find as jest.Mock).mockResolvedValue([mockBoss]);

            const refDate = new Date('2026-11-09T00:00:00.000Z');
            const res = await processDailyStreakCheck(refDate);

            expect(res.usersReset).toContain('user2');
            expect(res.usersInGrace).not.toContain('user2');
            expect(mockBoss.save).toHaveBeenCalled();
            expect(mockBoss.currentHp).toBe(500 + BOSS_HEAL_AMOUNT);
        });

        it('Case 4: Exhausted 3 shields in same month -> enters 3-day rescue window on Day 1 miss', async () => {
            const refDate = new Date('2026-11-15T00:00:00.000Z');
            const expectedYesterday = getStartOfDay(refDate);
            expectedYesterday.setDate(expectedYesterday.getDate() - 1);
            const expectedDeadline = new Date(expectedYesterday.getTime() + 3 * 86400000);

            const mockUser = {
                _id: 'user3',
                currentStreak: 8,
                streakGracePeriod: false,
                streakRestoresThisMonth: 3, // already 3 shields used in November
                lastStreakRestoreMonth: '2026-11',
            };

            (User.find as jest.Mock).mockResolvedValue([mockUser]);
            (DailyPlan.find as jest.Mock).mockResolvedValue([]);
            (BossEvent.find as jest.Mock).mockResolvedValue([]);

            const res = await processDailyStreakCheck(refDate);

            expect(res.usersInGrace).toContain('user3');
            expect(res.usersReset).not.toContain('user3');
            expect(User.bulkWrite).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({
                        updateOne: expect.objectContaining({
                            filter: { _id: 'user3' },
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
        });
    });
});
