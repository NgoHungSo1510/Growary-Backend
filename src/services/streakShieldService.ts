import type { StreakShieldConfigDTO, UserStreakShieldInfo } from '@shared';
import { SystemConfig, User, Notification } from '../models';
import type { IUser } from '../models/User';
import { AppError } from '../middleware/errorHandler';
import { getVnMonthString } from './planService';
import { recordCoinSpending } from './vipService';

export const STREAK_SHIELD_CONFIG_KEY = 'streak_shield_config';

export const DEFAULT_STREAK_SHIELD_CONFIG: StreakShieldConfigDTO = {
    monthlyFreeShields: 3,
    rescueWindowDays: 3,
    coinCostMode: 'per_streak_day',
    coinCostAmount: 50,
};

function normalizeStreakShieldConfig(raw?: Partial<StreakShieldConfigDTO> | null): StreakShieldConfigDTO {
    const monthlyFreeShields =
        typeof raw?.monthlyFreeShields === 'number' && Number.isFinite(raw.monthlyFreeShields) && raw.monthlyFreeShields >= 0
            ? Math.floor(raw.monthlyFreeShields)
            : DEFAULT_STREAK_SHIELD_CONFIG.monthlyFreeShields;

    const rescueWindowDays =
        typeof raw?.rescueWindowDays === 'number' && Number.isFinite(raw.rescueWindowDays) && raw.rescueWindowDays >= 1
            ? Math.floor(raw.rescueWindowDays)
            : DEFAULT_STREAK_SHIELD_CONFIG.rescueWindowDays;

    const coinCostMode =
        raw?.coinCostMode === 'flat' || raw?.coinCostMode === 'per_streak_day'
            ? raw.coinCostMode
            : DEFAULT_STREAK_SHIELD_CONFIG.coinCostMode;

    const coinCostAmount =
        typeof raw?.coinCostAmount === 'number' && Number.isFinite(raw.coinCostAmount) && raw.coinCostAmount >= 0
            ? Math.floor(raw.coinCostAmount)
            : DEFAULT_STREAK_SHIELD_CONFIG.coinCostAmount;

    return {
        monthlyFreeShields,
        rescueWindowDays,
        coinCostMode,
        coinCostAmount,
    };
}

/**
 * Fetch the Admin-configured Streak Shield & Coin Rescue rules from SystemConfig,
 * falling back cleanly to system defaults when unset or unparsable.
 */
export async function getStreakShieldConfig(): Promise<StreakShieldConfigDTO> {
    if (!SystemConfig || typeof SystemConfig.findOne !== 'function') {
        return { ...DEFAULT_STREAK_SHIELD_CONFIG };
    }

    try {
        const doc = await SystemConfig.findOne({ key: STREAK_SHIELD_CONFIG_KEY });
        if (!doc?.value) {
            return { ...DEFAULT_STREAK_SHIELD_CONFIG };
        }
        const parsed = JSON.parse(doc.value) as Partial<StreakShieldConfigDTO>;
        return normalizeStreakShieldConfig(parsed);
    } catch {
        return { ...DEFAULT_STREAK_SHIELD_CONFIG };
    }
}

/**
 * Persist updated Streak Shield & Coin Rescue configuration in SystemConfig.
 */
export async function updateStreakShieldConfig(input: StreakShieldConfigDTO): Promise<StreakShieldConfigDTO> {
    const normalized = normalizeStreakShieldConfig(input);
    await SystemConfig.findOneAndUpdate(
        { key: STREAK_SHIELD_CONFIG_KEY },
        { value: JSON.stringify(normalized) },
        { upsert: true, new: true }
    );
    return normalized;
}

/**
 * Compute the coin cost required to rescue a streak according to Admin pricing mode.
 */
export function calculateStreakRescueCost(currentStreak: number, config: StreakShieldConfigDTO): number {
    const amount = Math.max(0, Math.floor(config.coinCostAmount || 0));
    if (config.coinCostMode === 'flat') {
        return amount;
    }
    const safeStreak = Math.max(0, Math.floor(currentStreak || 0));
    return safeStreak * amount;
}

/**
 * Build user-facing Streak Shield status & rescue pricing summary for API responses.
 */
export function buildUserStreakShieldInfo(
    user: Pick<
        IUser,
        | 'currentStreak'
        | 'streakRestoresThisMonth'
        | 'lastStreakRestoreMonth'
        | 'streakGracePeriod'
        | 'streakRescueDeadline'
        | 'streakShieldLastUsedDate'
    >,
    config: StreakShieldConfigDTO,
    now: Date = new Date()
): UserStreakShieldInfo {
    const currentMonth = getVnMonthString(now);
    const used = user.lastStreakRestoreMonth === currentMonth ? (user.streakRestoresThisMonth || 0) : 0;
    const limit = config.monthlyFreeShields;
    const deadlineDate = user.streakRescueDeadline ? new Date(user.streakRescueDeadline) : null;
    const inRescueWindow = Boolean(user.streakGracePeriod) && (!deadlineDate || deadlineDate.getTime() >= now.getTime());

    return {
        remaining: Math.max(0, limit - used),
        limit,
        used,
        inRescueWindow,
        rescueDeadline: deadlineDate ? deadlineDate.toISOString() : null,
        rescueCost: calculateStreakRescueCost(user.currentStreak || 0, config),
        lastShieldUsedDate: user.streakShieldLastUsedDate ? new Date(user.streakShieldLastUsedDate).toISOString() : null,
    };
}

/**
 * Atomically deduct coins to rescue an active streak inside the 3-day rescue window,
 * record coin spending towards VIP/cashback, and send a confirmation mailbox notification.
 */
export async function rescueStreakWithCoins(
    userId: string,
    now: Date = new Date()
): Promise<{ currentStreak: number; coinsSpent: number; remainingCoins: number }> {
    const user = await User.findById(userId);
    if (!user) {
        throw new AppError(404, 'User not found');
    }

    if (!user.streakGracePeriod) {
        throw new AppError(400, 'Chuỗi streak hiện không ở trạng thái chờ cứu');
    }

    if (user.streakRescueDeadline && now.getTime() > new Date(user.streakRescueDeadline).getTime()) {
        throw new AppError(400, 'Đã quá thời hạn cứu chuỗi streak');
    }

    const config = await getStreakShieldConfig();
    const cost = calculateStreakRescueCost(user.currentStreak || 0, config);

    if ((user.coins || 0) < cost) {
        throw new AppError(400, `Bạn cần ${cost.toLocaleString()} Xu để cứu chuỗi này`);
    }

    const updatedUser = await User.findOneAndUpdate(
        {
            _id: userId,
            coins: { $gte: cost },
            streakGracePeriod: true,
            $or: [
                { streakRescueDeadline: null },
                { streakRescueDeadline: { $exists: false } },
                { streakRescueDeadline: { $gte: now } },
            ],
        },
        {
            $inc: { coins: -cost },
            $set: {
                streakGracePeriod: false,
                streakRescueDeadline: null,
                missedStreakDate: null,
            },
        },
        { new: true }
    );

    if (!updatedUser) {
        throw new AppError(400, 'Không đủ Xu hoặc cửa sổ cứu chuỗi đã hết hạn');
    }

    if (cost > 0) {
        await recordCoinSpending({
            userId,
            grossSpent: cost,
            netCoinsPaid: cost,
            vipTierBeforeSpend: user.vipTier ?? 0,
        });
    }

    try {
        if (Notification && typeof Notification.create === 'function') {
            await Notification.create({
                userId: updatedUser._id,
                title: 'Cứu chuỗi Streak thành công!',
                message: `🪙 Bạn đã dùng ${cost.toLocaleString()} Xu để cứu thành công chuỗi ${updatedUser.currentStreak} ngày.`,
                type: 'reward',
            });
        }
    } catch {
        // Best-effort mailbox notification
    }

    return {
        currentStreak: updatedUser.currentStreak,
        coinsSpent: cost,
        remainingCoins: updatedUser.coins,
    };
}

/**
 * Voluntarily abandon a streak in the rescue window, resetting currentStreak to 0.
 */
export async function abandonStreak(userId: string): Promise<{ currentStreak: 0 }> {
    const updatedUser = await User.findByIdAndUpdate(
        userId,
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

    if (!updatedUser) {
        throw new AppError(404, 'User not found');
    }

    return { currentStreak: 0 };
}
