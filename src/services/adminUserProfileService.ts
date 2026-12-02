import { Types } from 'mongoose';
import {
    AdminUserProfileDetailDTO,
    AdminUserProfileEventsQuestsSection,
    AdminUserProfileGachaSection,
    AdminUserProfileSeasonPassSection,
    AdminUserProfileShopVipSection,
    AdminUserProfileStreakSection,
    SeasonPassTier,
    StreakShieldConfigDTO,
    User,
    UserStreakShieldInfo,
    VoucherStatus,
} from '@shared';
import {
    BossEvent, BossRecord, DailyPlan, GachaHistory, GachaLeaderboard,
    QuizAttempt, SystemConfig, UserBossCollection, UserPassProgress,
    Voucher, User as UserModel,
} from '../models';
import { AppError } from '../middleware/errorHandler';
import { getStartOfDay } from '../constants';
import { getVipTiersConfig, VipTierConfig } from '../utils/vipUtils';
import { calculateLevelMetrics } from '../utils/seasonPassConfig';
import { getVnMonthString } from './planService';
import { getCurrentWeekRange } from './gachaRevampService';
import { GACHA_SAFE_LOCK_TIER, GACHA_TIER_DECAY_DAYS } from './gachaTierService';

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SHIELD_CFG: StreakShieldConfigDTO = {
    monthlyFreeShields: 3, rescueWindowDays: 3, coinCostMode: 'per_streak_day', coinCostAmount: 50,
};

interface LeanUserDoc {
    _id: Types.ObjectId | string;
    username: string;
    email: string;
    avatar?: string;
    avatarFrame?: string | null;
    unlockedAvatarFrames?: string[];
    seasonBadges?: User['seasonBadges'];
    role: 'admin' | 'user';
    coins?: number;
    xp?: number;
    level?: number;
    currentPoints?: number;
    totalPointsEarned?: number;
    totalCoinsSpent?: number;
    gachaTickets?: number;
    gachaTier?: number;
    gachaTierEnteredAt?: Date | string;
    vipTier?: number;
    claimedVipTiers?: number[];
    monthlySpending?: number;
    pendingCashback?: number;
    lastCashbackProcessed?: string;
    currentStreak?: number;
    longestStreak?: number;
    claimedMilestones?: Array<Types.ObjectId | string>;
    streakRestoresThisMonth?: number;
    lastStreakRestoreMonth?: string | null;
    streakGracePeriod?: boolean;
    missedStreakDate?: Date | string | null;
    streakRescueDeadline?: Date | string | null;
    streakShieldLastUsedDate?: Date | string | null;
    settings?: { pushNotifications: boolean; timezone: string };
    pendingPenalties?: Array<{
        questId?: Types.ObjectId | string;
        questTitle?: string;
        penaltyAmount: number;
        reason: 'missed' | 'late';
        createdAt: Date | string;
    }>;
    createdAt?: Date | string;
    updatedAt?: Date | string;
}

interface LeanVoucherSummaryDoc {
    _id: Types.ObjectId | string;
    code: string;
    rewardTitleSnapshot: string;
    pointCostSnapshot: number;
    status: VoucherStatus;
    purchaseDate?: Date | string;
    createdAt?: Date | string;
    usedAt?: Date | string | null;
}

interface LeanPassProgressDoc {
    seasonPass?: { seasonCode?: string; title?: string; tiers?: SeasonPassTier[] } | null;
    totalPassXp?: number;
    highestLevelReached?: number;
    isEliteUnlocked?: boolean;
    eliteUnlockedVia?: 'coins' | 'vip';
    vaultCoins?: number;
    vaultDepositedTotal?: number;
    vaultWithdrawnTotal?: number;
    claimedFreeLevels?: number[];
    claimedEliteLevels?: number[];
    claimedOverflowChests?: number;
}

interface LeanGachaHistoryDoc {
    _id: Types.ObjectId | string;
    itemDetails?: { name?: string; type?: string; rarity?: string; tier?: number };
    createdAt?: Date | string;
}

interface LeanGachaLbDoc { totalScore?: number; spinCount?: number; bestRarity?: string; }
interface LeanBossColDoc { unlockedBosses?: Array<Types.ObjectId | string>; isCompleted?: boolean; }
interface LeanBossEventDoc { _id: Types.ObjectId | string; title: string; }
interface LeanBossRecordDoc { totalDamageDealt?: number; accumulatedCoins?: number; attackPoints?: number; }
interface LeanQuizAttemptDoc { score?: number; coinsEarned?: number; }
interface LeanDailyPlanDoc { date?: Date | string; tasks?: Array<{ isCompleted?: boolean }>; totalPointsEarned?: number; }

function toIsoOrNull(value?: Date | string | null): string | null {
    if (!value) return null;
    return value instanceof Date ? value.toISOString() : String(value);
}

function parseStreakShieldConfig(rawValue?: string): StreakShieldConfigDTO {
    if (!rawValue) return DEFAULT_SHIELD_CFG;
    try {
        const p = JSON.parse(rawValue) as Partial<StreakShieldConfigDTO>;
        return {
            monthlyFreeShields: typeof p.monthlyFreeShields === 'number' && p.monthlyFreeShields >= 0 ? p.monthlyFreeShields : DEFAULT_SHIELD_CFG.monthlyFreeShields,
            rescueWindowDays: typeof p.rescueWindowDays === 'number' && p.rescueWindowDays >= 1 ? p.rescueWindowDays : DEFAULT_SHIELD_CFG.rescueWindowDays,
            coinCostMode: p.coinCostMode === 'flat' || p.coinCostMode === 'per_streak_day' ? p.coinCostMode : DEFAULT_SHIELD_CFG.coinCostMode,
            coinCostAmount: typeof p.coinCostAmount === 'number' && p.coinCostAmount >= 0 ? p.coinCostAmount : DEFAULT_SHIELD_CFG.coinCostAmount,
        };
    } catch {
        return DEFAULT_SHIELD_CFG;
    }
}

function buildStreakShieldInfo(userDoc: LeanUserDoc, cfg: StreakShieldConfigDTO, now: Date): UserStreakShieldInfo {
    const currentMonth = getVnMonthString(now);
    const used = userDoc.lastStreakRestoreMonth === currentMonth ? (userDoc.streakRestoresThisMonth ?? 0) : 0;
    const limit = cfg.monthlyFreeShields;
    const deadlineDate = userDoc.streakRescueDeadline ? new Date(userDoc.streakRescueDeadline) : null;
    const inRescueWindow = Boolean(userDoc.streakGracePeriod) && (!deadlineDate || deadlineDate.getTime() >= now.getTime());
    const rescueCost = cfg.coinCostMode === 'flat' ? cfg.coinCostAmount : (userDoc.currentStreak ?? 0) * cfg.coinCostAmount;

    return {
        remaining: Math.max(0, limit - used),
        limit,
        used,
        inRescueWindow,
        rescueDeadline: toIsoOrNull(userDoc.streakRescueDeadline),
        rescueCost,
        lastShieldUsedDate: toIsoOrNull(userDoc.streakShieldLastUsedDate),
    };
}

function buildUserDto(u: LeanUserDoc, streakShieldInfo: UserStreakShieldInfo): User {
    return {
        id: String(u._id), _id: String(u._id), username: u.username, email: u.email,
        avatar: u.avatar, avatarFrame: u.avatarFrame ?? null,
        unlockedAvatarFrames: u.unlockedAvatarFrames ?? [], seasonBadges: u.seasonBadges ?? [],
        role: u.role, coins: u.coins ?? 0, xp: u.xp ?? 0, level: u.level ?? 1,
        currentPoints: u.currentPoints ?? 0, totalPointsEarned: u.totalPointsEarned ?? 0,
        totalCoinsSpent: u.totalCoinsSpent ?? 0, gachaTickets: u.gachaTickets ?? 0,
        gachaTier: u.gachaTier ?? 1, gachaTierEnteredAt: toIsoOrNull(u.gachaTierEnteredAt) ?? undefined,
        vipTier: u.vipTier ?? 0, claimedVipTiers: u.claimedVipTiers ?? [],
        monthlySpending: u.monthlySpending ?? 0, pendingCashback: u.pendingCashback ?? 0,
        lastCashbackProcessed: u.lastCashbackProcessed,
        currentStreak: u.currentStreak ?? 0, longestStreak: u.longestStreak ?? 0,
        streakRestoresThisMonth: u.streakRestoresThisMonth ?? 0,
        lastStreakRestoreMonth: u.lastStreakRestoreMonth ?? undefined,
        streakGracePeriod: Boolean(u.streakGracePeriod),
        missedStreakDate: toIsoOrNull(u.missedStreakDate),
        streakRescueDeadline: toIsoOrNull(u.streakRescueDeadline),
        streakShieldLastUsedDate: toIsoOrNull(u.streakShieldLastUsedDate),
        streakShieldInfo,
        settings: u.settings ?? { pushNotifications: true, timezone: 'Asia/Ho_Chi_Minh' },
        pendingPenalties: (u.pendingPenalties ?? []).map((p) => ({
            questId: p.questId ? String(p.questId) : undefined, questTitle: p.questTitle,
            penaltyAmount: p.penaltyAmount, reason: p.reason,
            createdAt: toIsoOrNull(p.createdAt) || new Date().toISOString(),
        })),
        createdAt: toIsoOrNull(u.createdAt) ?? undefined,
        updatedAt: toIsoOrNull(u.updatedAt) ?? undefined,
    };
}

function buildShopVipSection(u: LeanUserDoc, vipTiers: VipTierConfig[], vouchers: LeanVoucherSummaryDoc[]): AdminUserProfileShopVipSection {
    const vipTier = u.vipTier ?? 0;
    const totalCoinsSpent = u.totalCoinsSpent ?? 0;
    const curCfg = vipTiers[Math.max(0, Math.min(vipTiers.length - 1, vipTier))] || vipTiers[0];
    const nextCfg = vipTier + 1 < vipTiers.length ? vipTiers[vipTier + 1] : null;
    const discountPercent = 'discountPercent' in curCfg && typeof (curCfg as { discountPercent?: unknown }).discountPercent === 'number'
        ? (curCfg as { discountPercent: number }).discountPercent : 0;

    const voucherCounts = { active: 0, pending_use: 0, used: 0, expired: 0, total: vouchers.length };
    for (const v of vouchers) {
        if (v.status === 'active') voucherCounts.active += 1;
        else if (v.status === 'pending_use') voucherCounts.pending_use += 1;
        else if (v.status === 'used') voucherCounts.used += 1;
        else if (v.status === 'expired') voucherCounts.expired += 1;
    }

    return {
        vipTier, vipTierName: curCfg?.name || 'Lữ Khách', vipColor: curCfg?.color || '#9E9E9E',
        cashbackPercent: curCfg?.cashbackPercent ?? 0, discountPercent, totalCoinsSpent,
        monthlySpending: u.monthlySpending ?? 0, pendingCashback: u.pendingCashback ?? 0,
        coinsToNextTier: nextCfg ? Math.max(0, nextCfg.minSpending - totalCoinsSpent) : null,
        voucherCounts,
        recentVouchers: vouchers.slice(0, 10).map((v) => ({
            _id: String(v._id), code: v.code, rewardTitle: v.rewardTitleSnapshot,
            pointCostSnapshot: v.pointCostSnapshot, status: v.status,
            purchaseDate: toIsoOrNull(v.purchaseDate || v.createdAt) || new Date().toISOString(),
            usedAt: toIsoOrNull(v.usedAt),
        })),
    };
}

function buildSeasonPassSection(progressDoc: LeanPassProgressDoc | null): AdminUserProfileSeasonPassSection {
    if (!progressDoc) {
        return {
            seasonCode: null, seasonTitle: null, currentLevel: 0, totalPassXp: 0, highestLevelReached: 0,
            isEliteUnlocked: false, eliteUnlockedVia: null, vaultCoins: 0, vaultDepositedTotal: 0,
            vaultWithdrawnTotal: 0, claimedFreeCount: 0, claimedEliteCount: 0, claimedOverflowChests: 0,
        };
    }
    const totalPassXp = progressDoc.totalPassXp ?? 0;
    const metrics = calculateLevelMetrics(totalPassXp, progressDoc.seasonPass?.tiers);
    return {
        seasonCode: progressDoc.seasonPass?.seasonCode ?? null,
        seasonTitle: progressDoc.seasonPass?.title ?? null,
        currentLevel: metrics.currentLevel, totalPassXp,
        highestLevelReached: Math.max(metrics.currentLevel, progressDoc.highestLevelReached ?? 1),
        isEliteUnlocked: Boolean(progressDoc.isEliteUnlocked),
        eliteUnlockedVia: progressDoc.eliteUnlockedVia ?? null,
        vaultCoins: progressDoc.vaultCoins ?? 0,
        vaultDepositedTotal: progressDoc.vaultDepositedTotal ?? 0,
        vaultWithdrawnTotal: progressDoc.vaultWithdrawnTotal ?? 0,
        claimedFreeCount: (progressDoc.claimedFreeLevels ?? []).length,
        claimedEliteCount: (progressDoc.claimedEliteLevels ?? []).length,
        claimedOverflowChests: progressDoc.claimedOverflowChests ?? 0,
    };
}

function buildGachaSection(
    u: LeanUserDoc, totalSpinsAllTime: number, history: LeanGachaHistoryDoc[], lb: LeanGachaLbDoc | null, now: Date
): AdminUserProfileGachaSection {
    const gachaTier = u.gachaTier ?? 1;
    const enteredAt = u.gachaTierEnteredAt ? new Date(u.gachaTierEnteredAt) : null;
    const daysInCurrentTier = enteredAt ? Math.max(0, Math.floor((now.getTime() - enteredAt.getTime()) / DAY_MS)) : 0;
    const canDecay = gachaTier > 1 && gachaTier !== GACHA_SAFE_LOCK_TIER && enteredAt !== null;

    return {
        gachaTier, gachaTickets: u.gachaTickets ?? 0,
        gachaTierEnteredAt: toIsoOrNull(u.gachaTierEnteredAt),
        daysInCurrentTier,
        daysUntilDecay: canDecay ? Math.max(0, GACHA_TIER_DECAY_DAYS - daysInCurrentTier) : null,
        totalSpinsAllTime,
        currentWeekScore: lb?.totalScore ?? 0,
        currentWeekSpins: lb?.spinCount ?? 0,
        currentWeekBestRarity: lb?.bestRarity ?? null,
        recentSpins: history.map((h) => ({
            _id: String(h._id), itemName: h.itemDetails?.name || 'Unknown',
            type: h.itemDetails?.type || 'item', rarity: h.itemDetails?.rarity || 'normal',
            tier: h.itemDetails?.tier ?? 1, createdAt: toIsoOrNull(h.createdAt) || new Date().toISOString(),
        })),
    };
}

function buildEventsQuestsSection(
    bossEvent: LeanBossEventDoc | null, bossRecord: LeanBossRecordDoc | null,
    bossCols: LeanBossColDoc[], quizAttempts: LeanQuizAttemptDoc[], todayPlan: LeanDailyPlanDoc | null
): AdminUserProfileEventsQuestsSection {
    const tasks = todayPlan?.tasks ?? [];
    return {
        activeBoss: bossEvent && bossRecord ? {
            eventId: String(bossEvent._id), bossTitle: bossEvent.title,
            totalDamageDealt: bossRecord.totalDamageDealt ?? 0,
            accumulatedCoins: bossRecord.accumulatedCoins ?? 0,
            attackPoints: bossRecord.attackPoints ?? 0,
        } : null,
        bossCollectionsUnlocked: bossCols.filter((c) => (c.unlockedBosses?.length ?? 0) > 0).length,
        bossCollectionsCompleted: bossCols.filter((c) => Boolean(c.isCompleted)).length,
        quizAttemptsTotal: quizAttempts.length,
        quizBestScore: quizAttempts.reduce((max, a) => Math.max(max, a.score ?? 0), 0),
        quizTotalCoinsEarned: quizAttempts.reduce((sum, a) => sum + (a.coinsEarned ?? 0), 0),
        todayPlan: {
            date: toIsoOrNull(todayPlan?.date),
            totalTasks: tasks.length,
            completedTasks: tasks.filter((t) => Boolean(t.isCompleted)).length,
            totalPointsEarned: todayPlan?.totalPointsEarned ?? 0,
        },
    };
}

/**
 * Aggregates a player's full 6-section Admin Profile detail from User, Shop/VIP,
 * Season Pass, Streak & Shield, Gacha, and Events/Quests collections.
 *
 * @param userId - Target user ObjectId string
 * @returns Comprehensive 6-section player profile DTO
 */
export async function getAdminUserProfileDetail(userId: string): Promise<AdminUserProfileDetailDTO> {
    const userDoc = await UserModel.findById(userId).select('-password').lean<LeanUserDoc | null>();
    if (!userDoc) throw new AppError(404, 'User not found');

    const now = new Date();
    const { weekStart } = getCurrentWeekRange(now);
    const today = getStartOfDay(now);

    const [
        vipTiers, shieldCfgDoc, vouchers, passProgress, totalSpinsAllTime,
        recentGacha, gachaLb, bossCols, activeBossEvent, quizAttempts, todayPlan,
    ] = await Promise.all([
        getVipTiersConfig(),
        SystemConfig.findOne({ key: 'streak_shield_config' }),
        Voucher.find({ user: userId }).select('code rewardTitleSnapshot pointCostSnapshot status purchaseDate createdAt usedAt').sort({ createdAt: -1 }).lean<LeanVoucherSummaryDoc[]>(),
        UserPassProgress.findOne({ user: userId }).sort({ createdAt: -1 }).populate('seasonPass', 'seasonCode title tiers').lean<LeanPassProgressDoc | null>(),
        GachaHistory.countDocuments({ userId }),
        GachaHistory.find({ userId }).sort({ createdAt: -1 }).limit(10).lean<LeanGachaHistoryDoc[]>(),
        GachaLeaderboard.findOne({ userId, weekStart }).lean<LeanGachaLbDoc | null>(),
        UserBossCollection.find({ userId }).select('unlockedBosses isCompleted').lean<LeanBossColDoc[]>(),
        BossEvent.findOne({ status: 'active' }).select('title').lean<LeanBossEventDoc | null>(),
        QuizAttempt.find({ user: userId }).select('score coinsEarned').lean<LeanQuizAttemptDoc[]>(),
        DailyPlan.findOne({ user: userId, date: today }).select('date tasks totalPointsEarned').lean<LeanDailyPlanDoc | null>(),
    ]);

    const bossRecord = activeBossEvent
        ? await BossRecord.findOne({ userId, eventId: activeBossEvent._id }).lean<LeanBossRecordDoc | null>()
        : null;

    const streakShieldInfo = buildStreakShieldInfo(userDoc, parseStreakShieldConfig(shieldCfgDoc?.value), now);
    const pendingPenalties = userDoc.pendingPenalties ?? [];
    const streak: AdminUserProfileStreakSection = {
        currentStreak: userDoc.currentStreak ?? 0,
        longestStreak: userDoc.longestStreak ?? 0,
        streakShieldInfo,
        streakGracePeriod: Boolean(userDoc.streakGracePeriod),
        missedStreakDate: toIsoOrNull(userDoc.missedStreakDate),
        pendingPenaltiesCount: pendingPenalties.length,
        pendingPenaltiesTotalAmount: pendingPenalties.reduce((sum, p) => sum + (p.penaltyAmount ?? 0), 0),
        claimedMilestonesCount: (userDoc.claimedMilestones ?? []).length,
    };

    return {
        user: buildUserDto(userDoc, streakShieldInfo),
        shopVip: buildShopVipSection(userDoc, vipTiers, vouchers ?? []),
        seasonPass: buildSeasonPassSection(passProgress ?? null),
        streak,
        gacha: buildGachaSection(userDoc, totalSpinsAllTime ?? 0, recentGacha ?? [], gachaLb ?? null, now),
        eventsAndQuests: buildEventsQuestsSection(activeBossEvent ?? null, bossRecord ?? null, bossCols ?? [], quizAttempts ?? [], todayPlan ?? null),
    };
}
