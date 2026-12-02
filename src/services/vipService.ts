import { User, Notification } from '../models';
import {
    getVipConfig,
    getVipTiersConfig,
    calcVipTier,
    calcCashback,
    getRankUpGiftsConfig,
    VipTierConfig
} from '../utils/vipUtils';
import { getActiveDoubleCashbackEvent } from './shopEventService';

export interface VipStatusResult {
    status: {
        currentTier: VipTierConfig;
        nextTier: VipTierConfig | null;
        totalCoinsSpent: number;
        monthlySpending: number;
        pendingCashback: number;
        coinsToNextTier: number | null;
    };
    allTiers: VipTierConfig[];
    history: Array<{
        tierName: string;
        date: Date;
    }>;
}

export interface VipRankUpResult {
    rankUpReward: { coins: number; gachaTickets: number } | null;
    newVipTier: VipTierConfig | null;
}

export interface VipRankUpUserDoc {
    _id: unknown;
    vipTier?: number;
    totalCoinsSpent?: number;
    claimedVipTiers?: number[];
    coins: number;
    gachaTickets: number;
    save?: () => Promise<unknown>;
}

export interface RecordCoinSpendingParams {
    userId: string;
    grossSpent: number;
    netCoinsPaid: number;
    vipTierBeforeSpend?: number;
    checkDoubleCashback?: boolean;
}

export interface RecordCoinSpendingResult {
    cashbackAdded: number;
    rankedUp: boolean;
    newVipTier: number;
}

/**
 * Fetch and synchronize the VIP status of a user (including retroactive tier upgrade).
 * @param userId - ID of the user to inspect
 * @returns Current VIP status, all tier configurations, and tier-up notification history
 */
export const getUserVipStatus = async (userId: string): Promise<VipStatusResult> => {
    const user = await User.findById(userId);
    if (!user) {
        throw new Error('User not found');
    }

    let currentTierLevel = user.vipTier || 0;
    const calculatedTier = await calcVipTier(user.totalCoinsSpent || 0);

    if (calculatedTier > currentTierLevel) {
        user.vipTier = calculatedTier;
        currentTierLevel = calculatedTier;

        if (!user.claimedVipTiers) user.claimedVipTiers = [];
        if (!user.claimedVipTiers.includes(calculatedTier)) {
            const gifts = await getRankUpGiftsConfig();
            const gift = gifts[calculatedTier];
            if (gift) {
                user.coins += gift.coins;
                user.gachaTickets += gift.gachaTickets;
                user.claimedVipTiers.push(calculatedTier);

                const newVipTierCfg = await getVipConfig(calculatedTier);
                await Notification.create({
                    userId: user._id,
                    title: 'Chúc Mừng! Bạn Đã Lên Hạng!',
                    message: `Hạng: ${newVipTierCfg.name}\nPhần thưởng:\n+${gift.coins} coins\n+${gift.gachaTickets} Gacha Ticket\nQuyền lợi mới:\n- Cashback ${newVipTierCfg.cashbackPercent}% tích lũy tháng\nTuyệt vời!`,
                    type: 'system'
                });
            }
        }
        await user.save();
    }

    const currentTier = await getVipConfig(currentTierLevel);
    const allTiers = await getVipTiersConfig();
    const nextTierConfig = currentTierLevel < 11 ? allTiers[currentTierLevel + 1] : null;

    const status = {
        currentTier,
        nextTier: nextTierConfig,
        totalCoinsSpent: user.totalCoinsSpent || 0,
        monthlySpending: user.monthlySpending || 0,
        pendingCashback: user.pendingCashback || 0,
        coinsToNextTier: nextTierConfig ? Math.max(0, nextTierConfig.minSpending - (user.totalCoinsSpent || 0)) : null
    };

    const notifications = await Notification.find({
        userId: user._id,
        title: 'Chúc Mừng! Bạn Đã Lên Hạng!'
    }).sort({ createdAt: -1 });

    const history = notifications.map(n => {
        const tierMatch = n.message.match(/Hạng: (.+)/);
        return {
            tierName: tierMatch ? tierMatch[1] : 'Unknown',
            date: n.createdAt
        };
    });

    return { status, allTiers, history };
};

/**
 * Check and process VIP tier rank-up after coins are spent.
 * @param user - User document containing totalCoinsSpent and current VIP state
 * @returns Rank-up gift and new VIP tier configuration if upgraded
 */
export const checkAndApplyVipRankUp = async (user: VipRankUpUserDoc): Promise<VipRankUpResult> => {
    let rankUpReward = null;
    let newVipTier = null;
    const newTier = await calcVipTier(user.totalCoinsSpent || 0);

    if (newTier > (user.vipTier || 0)) {
        user.vipTier = newTier;
        if (!user.claimedVipTiers) user.claimedVipTiers = [];

        if (!user.claimedVipTiers.includes(newTier)) {
            const gifts = await getRankUpGiftsConfig();
            const gift = gifts[newTier];
            if (gift) {
                user.coins += gift.coins;
                user.gachaTickets += gift.gachaTickets;
                user.claimedVipTiers.push(newTier);
                rankUpReward = { coins: gift.coins, gachaTickets: gift.gachaTickets };
                newVipTier = await getVipConfig(newTier);

                if (Notification && typeof Notification.create === 'function') {
                    await Notification.create({
                        userId: user._id,
                        title: 'Chúc Mừng! Bạn Đã Lên Hạng!',
                        message: `Hạng: ${newVipTier.name}\nPhần thưởng:\n+${gift.coins} coins\n+${gift.gachaTickets} Gacha Ticket\nQuyền lợi mới:\n- Cashback ${newVipTier.cashbackPercent}% tích lũy tháng\nTuyệt vời!`,
                        type: 'system'
                    });
                }
            }
        }
        if (typeof user.save === 'function') {
            await user.save();
        } else {
            await User.findByIdAndUpdate(user._id, {
                $set: {
                    vipTier: user.vipTier,
                    claimedVipTiers: user.claimedVipTiers,
                    coins: user.coins,
                    gachaTickets: user.gachaTickets,
                },
            });
        }
    }

    return { rankUpReward, newVipTier };
};

/**
 * Calculate VIP cashback earned for a net coin expenditure with an optional event multiplier.
 * @param netCoinsPaid - Actual net coins paid by the user
 * @param vipTier - User's VIP tier at time of spend
 * @param multiplier - Cashback multiplier (e.g. 2 during double_cashback event)
 * @returns Floor integer cashback coins earned
 */
export const calculateCashbackForSpend = async (
    netCoinsPaid: number,
    vipTier: number,
    multiplier = 1
): Promise<number> => {
    if (netCoinsPaid <= 0 || multiplier <= 0) {
        return 0;
    }
    const baseCashback = await calcCashback(netCoinsPaid, vipTier);
    return Math.floor(baseCashback * multiplier);
};

/**
 * Atomically record coin spending towards VIP progression, monthly spending, and pending cashback,
 * applying any active double_cashback event and triggering VIP rank-up rewards if crossed.
 * @param params - Spending details (userId, grossSpent, netCoinsPaid, optional vipTierBeforeSpend and double-cashback flag)
 * @returns Cashback added, whether the user ranked up, and resulting VIP tier
 */
export const recordCoinSpending = async (
    params: RecordCoinSpendingParams
): Promise<RecordCoinSpendingResult> => {
    const safeGross = Math.max(0, params.grossSpent || 0);
    const safeNet = Math.max(0, params.netCoinsPaid || 0);

    let vipTier = params.vipTierBeforeSpend;
    if (vipTier === undefined) {
        const existingUser = await User.findById(params.userId);
        vipTier = existingUser?.vipTier ?? 0;
    }

    let multiplier = 1;
    if (params.checkDoubleCashback !== false) {
        const doubleEvent = await getActiveDoubleCashbackEvent();
        if (doubleEvent) {
            multiplier = 2;
        }
    }

    const cashbackAdded = await calculateCashbackForSpend(safeNet, vipTier, multiplier);
    if (safeGross <= 0 && cashbackAdded <= 0) {
        return { cashbackAdded: 0, rankedUp: false, newVipTier: vipTier };
    }

    const updatedUser = await User.findByIdAndUpdate(
        params.userId,
        {
            $inc: {
                totalCoinsSpent: safeGross,
                monthlySpending: safeGross,
                pendingCashback: cashbackAdded,
            },
        },
        { new: true }
    );

    if (!updatedUser) {
        return { cashbackAdded: 0, rankedUp: false, newVipTier: vipTier };
    }

    const tierBeforeRankCheck = updatedUser.vipTier ?? vipTier;
    await checkAndApplyVipRankUp(updatedUser);
    const finalTier = updatedUser.vipTier ?? tierBeforeRankCheck;

    return {
        cashbackAdded,
        rankedUp: finalTier > tierBeforeRankCheck,
        newVipTier: finalTier,
    };
};
