import cron from 'node-cron';
import mongoose from 'mongoose';
import { DailyPlan, User, BossCollection, BossRecord, BossEvent, Notification } from '../models';
import type { IDailyPlan, IDailyTask } from '../models/DailyPlan';
import type { IUser } from '../models/User';
import { STREAK_MIN_TASKS, BOSS_HEAL_AMOUNT, getStartOfDay } from '../constants';
import { getVnMonthString } from '../services/planService';
import { getStreakShieldConfig } from '../services/streakShieldService';

export { getVnMonthString };

/**
 * Xử lý kiểm tra chuỗi hoàn thành nhiệm vụ hàng ngày (Daily Streak).
 * - Khi còn Khiên miễn phí trong tháng (< monthlyFreeShields): tự động trừ 1 Khiên,
 *   bảo toàn currentStreak, ghi streakShieldLastUsedDate và gửi thông báo Hộp thư.
 * - Khi hết Khiên: bật cửa sổ cứu 3 ngày (streakGracePeriod=true, streakRescueDeadline=yesterday+rescueWindowDays).
 * - Nếu quá hạn cửa sổ cứu mà chưa cứu bằng Coin: reset currentStreak=0, hồi máu Boss và thông báo Hộp thư.
 */
export async function processDailyStreakCheck(referenceDate?: Date): Promise<{
    usersShielded: string[];
    usersInGrace: string[];
    usersReset: string[];
    bossesHealedCount: number;
}> {
    const now = referenceDate || new Date();
    const today = getStartOfDay(now);
    const yesterday = getStartOfDay(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const currentMonth = getVnMonthString(now);
    const config = await getStreakShieldConfig();

    // 1. Quét hợp nhất tất cả user có currentStreak > 0 HOẶC đang trong cửa sổ chờ cứu
    const candidateUsers = await User.find({
        $or: [{ currentStreak: { $gt: 0 } }, { streakGracePeriod: true }],
    });

    if (candidateUsers.length === 0) {
        return { usersShielded: [], usersInGrace: [], usersReset: [], bossesHealedCount: 0 };
    }

    // 2. Lấy toàn bộ DailyPlan ngày hôm qua của các candidate user
    const candidateIds = candidateUsers.map(u => u._id);
    const plans = await DailyPlan.find({ user: { $in: candidateIds }, date: yesterday });
    const planMap = new Map<string, IDailyPlan>(plans.map(p => [p.user.toString(), p]));

    const usersShielded: string[] = [];
    const usersInGrace: string[] = [];
    const usersReset: string[] = [];
    const bulkOps: mongoose.AnyBulkWriteOperation<IUser>[] = [];
    const notificationsToInsert: Array<{
        userId: unknown;
        title: string;
        message: string;
        type: 'reward';
    }> = [];

    for (const user of candidateUsers) {
        const uId = user._id.toString();

        // Guard: bỏ qua nếu user đã được xử lý hôm nay
        if (user.lastStreakCheckDate && user.lastStreakCheckDate.getTime() >= today.getTime()) {
            continue;
        }

        // 3. Nếu user đang trong cửa sổ chờ cứu (đã hết khiên trước đó)
        if (user.streakGracePeriod) {
            const fallbackBaseMs = user.missedStreakDate
                ? new Date(user.missedStreakDate).getTime()
                : yesterday.getTime();
            const deadline = user.streakRescueDeadline
                ? new Date(user.streakRescueDeadline)
                : new Date(fallbackBaseMs + config.rescueWindowDays * 86400000);

            if (now.getTime() > deadline.getTime()) {
                usersReset.push(uId);
                bulkOps.push({
                    updateOne: {
                        filter: { _id: user._id },
                        update: {
                            $set: {
                                currentStreak: 0,
                                streakGracePeriod: false,
                                streakRescueDeadline: null,
                                missedStreakDate: null,
                                lastStreakCheckDate: today,
                            },
                        },
                    },
                });
                notificationsToInsert.push({
                    userId: user._id,
                    title: 'Chuỗi Streak đã bị reset',
                    message: `💔 Chuỗi ${user.currentStreak} ngày đã bị reset do quá hạn ${config.rescueWindowDays} ngày`,
                    type: 'reward',
                });
            } else {
                // Vẫn trong hạn 3 ngày: giữ nguyên chờ user bấm Giữ bằng Coin hoặc Bỏ chuỗi
                usersInGrace.push(uId);
                const updateFields: { lastStreakCheckDate: Date; streakRescueDeadline?: Date } = {
                    lastStreakCheckDate: today,
                };
                if (!user.streakRescueDeadline) {
                    updateFields.streakRescueDeadline = deadline;
                }
                bulkOps.push({
                    updateOne: {
                        filter: { _id: user._id },
                        update: { $set: updateFields },
                    },
                });
            }
            continue;
        }

        const plan = planMap.get(uId);
        const completedApproved = plan
            ? plan.tasks.filter((t: IDailyTask) => t.isCompleted && t.adminApprovalStatus === 'approved').length
            : 0;

        if (completedApproved >= STREAK_MIN_TASKS) {
            // Hoàn thành đủ nhiệm vụ ngày hôm qua -> cập nhật mốc kiểm tra
            bulkOps.push({
                updateOne: {
                    filter: { _id: user._id },
                    update: { $set: { lastStreakCheckDate: today } },
                },
            });
            continue;
        }

        // 4. User bình thường (currentStreak > 0, !streakGracePeriod) lỡ ngày hôm qua (< STREAK_MIN_TASKS)
        const used = user.lastStreakRestoreMonth === currentMonth ? (user.streakRestoresThisMonth || 0) : 0;

        if (used < config.monthlyFreeShields) {
            const nextUsed = used + 1;
            const remainingShields = config.monthlyFreeShields - nextUsed;
            usersShielded.push(uId);
            bulkOps.push({
                updateOne: {
                    filter: { _id: user._id },
                    update: {
                        $set: {
                            streakRestoresThisMonth: nextUsed,
                            lastStreakRestoreMonth: currentMonth,
                            streakShieldLastUsedDate: yesterday,
                            lastStreakCheckDate: today,
                        },
                    },
                },
            });
            notificationsToInsert.push({
                userId: user._id,
                title: 'Khiên Streak đã kích hoạt',
                message: `🛡️ Khiên Streak đã tự động bảo vệ chuỗi ${user.currentStreak} ngày (còn ${remainingShields}/${config.monthlyFreeShields} khiên tháng này)`,
                type: 'reward',
            });
        } else {
            const rescueDeadline = new Date(yesterday.getTime() + config.rescueWindowDays * 86400000);
            usersInGrace.push(uId);
            bulkOps.push({
                updateOne: {
                    filter: { _id: user._id },
                    update: {
                        $set: {
                            streakGracePeriod: true,
                            missedStreakDate: yesterday,
                            streakRescueDeadline: rescueDeadline,
                            lastStreakCheckDate: today,
                        },
                    },
                },
            });
            notificationsToInsert.push({
                userId: user._id,
                title: 'Cảnh báo mất chuỗi Streak!',
                message: `⚠️ Đã hết khiên tháng này! Bạn có ${config.rescueWindowDays} ngày để tiêu Coin giữ chuỗi ${user.currentStreak} ngày hoặc bỏ chuỗi.`,
                type: 'reward',
            });
        }
    }

    if (bulkOps.length > 0) {
        await User.bulkWrite(bulkOps);
    }

    if (notificationsToInsert.length > 0) {
        try {
            if (Notification && typeof Notification.insertMany === 'function') {
                await Notification.insertMany(notificationsToInsert);
            } else if (Notification && typeof Notification.create === 'function') {
                await Promise.all(notificationsToInsert.map((n) => Notification.create(n)));
            }
        } catch {
            // Best-effort mailbox notifications
        }
    }

    // Hồi máu cho active Boss đối với những người chơi bị reset chuỗi
    if (usersReset.length > 0) {
        const totalHealAmount = usersReset.length * BOSS_HEAL_AMOUNT;
        const activeBosses = await BossEvent.find({ status: 'active' });
        for (const boss of activeBosses) {
            const newHp = Math.min(boss.maxHp, boss.currentHp + totalHealAmount);
            if (newHp !== boss.currentHp) {
                boss.currentHp = newHp;
                await boss.save();
                console.log(`     👾 "${boss.title}" healed +${totalHealAmount} HP (from ${usersReset.length} failed users)`);
            }
        }
    }

    return { usersShielded, usersInGrace, usersReset, bossesHealedCount: usersReset.length };
}

/**
 * Cron Job: Kiểm tra và duy trì chuỗi hoàn thành nhiệm vụ hàng ngày (Daily Streak).
 * - Lịch chạy: `0 17 * * *` (17:00 UTC = đúng 00:00 nửa đêm theo giờ Việt Nam UTC+7).
 */
export function startStreakCronJob() {
    cron.schedule('0 17 * * *', async () => {
        console.log('⏰ Running daily streak check...');
        try {
            await processDailyStreakCheck();
            console.log('✅ Streak check done');
        } catch (error) {
            console.error('❌ Streak cron error:', error);
        }
    });

    console.log('📅 Streak cron job scheduled (daily at 00:00 VN / 17:00 UTC)');
}

/**
 * Cron Job: Xoay vòng Boss sự kiện tuần (Weekly Boss Rotation Backup).
 * - Lịch chạy: `5 17 * * 1` (Thứ Hai 00:05 VN = 17:05 UTC).
 */
export function startBossSchedulerJob() {
    cron.schedule('5 17 * * 1', async () => {
        console.log('⏰ Weekly boss rotation cron (backup) triggered');
        try {
            const { checkWeeklyRotation } = await import('../services/bossService');
            await checkWeeklyRotation();
        } catch (error) {
            console.error('❌ Weekly rotation cron error:', error);
        }
    });
    console.log('👾 Weekly boss rotation scheduled (Mon 00:05 VN — backup only)');
}

/**
 * Cron Job: Áp dụng hình phạt Bộ Sưu Tập Boss (Collection Penalty).
 * - Lịch chạy: `0 18 * * *` (01:00 sáng mỗi ngày giờ VN = 18:00 UTC).
 */
export function startCollectionPenaltyJob() {
    cron.schedule('0 18 * * *', async () => {
        console.log('Running collection penalty check...');
        try {
            const now = new Date();
            const activeCollections = await BossCollection.find({ isActive: true });

            for (const col of activeCollections) {
                const allBosses = await BossEvent.find({ collectionId: col._id });
                if (allBosses.length === 0) continue;

                const allEnded = allBosses.every(boss => {
                    if (boss.status === 'completed') return true;
                    if (!boss.weekActivatedAt) return false;
                    const weekEnd = new Date(boss.weekActivatedAt);
                    weekEnd.setDate(weekEnd.getDate() + 7);
                    return weekEnd <= now;
                });

                if (!allEnded) continue;

                console.log(`Collection "${col.title}" ended. Applying 50% penalty to incomplete users.`);
                col.isActive = false;
                await col.save();

                const bossIds = allBosses.map(b => b._id);
                const records = await BossRecord.find({ eventId: { $in: bossIds }, attackPoints: { $gt: 0 } }).select('userId');
                const userIdsToPenalize = [...new Set(records.map(r => r.userId.toString()))];

                if (userIdsToPenalize.length > 0) {
                    await BossRecord.updateMany(
                        { userId: { $in: userIdsToPenalize }, attackPoints: { $gt: 0 } },
                        [{ $set: { attackPoints: { $floor: { $divide: ['$attackPoints', 2] } } } }]
                    );
                }
                console.log(`Penalized ${userIdsToPenalize.length} users.`);
            }
        } catch (error) {
            console.error('Collection penalty error:', error);
        }
    });
    console.log('Collection penalty job scheduled (daily at 01:00 VN)');
}
