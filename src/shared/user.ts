// Shared User & Auth Types

export interface UserSettings {
    pushNotifications: boolean;
    timezone: string;
}

export interface LevelConfigDTO {
    level: number;
    xpRequired: number;
    title?: string;
    coinReward?: number;
    gachaTickets?: number;
}

export interface PendingPenalty {
    questId?: string;
    questTitle?: string;
    penaltyAmount: number;
    reason: 'missed' | 'late';
    createdAt: string;
}

export interface UserSeasonBadge {
    seasonCode: string;
    seasonNumber: number;
    quarter: 1 | 2 | 3 | 4;
    year: number;
    highestLevel: number;
    rankTitle: string;
    rankIcon: string;
    isEliteUnlocked: boolean;
    settledAt: string | Date;
}

export interface StreakShieldConfigDTO {
    monthlyFreeShields: number;
    rescueWindowDays: number;
    coinCostMode: 'per_streak_day' | 'flat';
    coinCostAmount: number;
}

export interface UserStreakShieldInfo {
    remaining: number;
    limit: number;
    used: number;
    inRescueWindow: boolean;
    rescueDeadline: string | null;
    rescueCost: number;
    lastShieldUsedDate: string | null;
}

export interface User {
    id?: string;
    _id?: string;
    username: string;
    email: string;
    avatar?: string;
    avatarFrame?: string | null;
    unlockedAvatarFrames?: string[];
    seasonBadges?: UserSeasonBadge[];
    role: 'admin' | 'user';
    coins: number;
    xp: number;
    level: number;
    currentPoints: number;
    totalPointsEarned: number;
    totalCoinsSpent?: number;
    gachaTickets?: number;
    gachaTier?: number;
    gachaSpinsInTier?: number;
    gachaTierEnteredAt?: string | Date;
    vipTier?: number;
    claimedVipTiers?: number[];
    monthlySpending?: number;
    pendingCashback?: number;
    lastCashbackProcessed?: string;
    currentStreak: number;
    longestStreak: number;
    streakRestoresThisMonth?: number;
    lastStreakRestoreMonth?: string;
    streakGracePeriod?: boolean;
    missedStreakDate?: string | Date | null;
    streakRescueDeadline?: string | null;
    streakShieldLastUsedDate?: string | null;
    streakShieldInfo?: UserStreakShieldInfo;
    settings: UserSettings;
    pendingPenalties?: PendingPenalty[];
    createdAt?: string | Date;
    updatedAt?: string | Date;
}

export interface VipTierInfo {
    tier: number;
    name: string;
    minSpending: number;
    cashbackPercent: number;
    discountPercent: number;
    color: string;
    icon?: string;
}

export interface VipStatus {
    currentTier: VipTierInfo;
    nextTier: VipTierInfo | null;
    totalCoinsSpent: number;
    monthlySpending: number;
    pendingCashback: number;
    coinsToNextTier: number | null;
}

export interface VipStatusResponse {
    status: VipStatus;
    allTiers: VipTierInfo[];
    history: { tierName: string; date: string }[];
}

export interface GrantedRewards {
    coins: number;
    gachaTickets: number;
    items: string[];
    levelUps: number[];
    isTierUnlock?: boolean;
    message?: string;
    xp?: number;
    questCoins?: number;
    questXp?: number;
    isLate?: boolean;
    latePercentage?: number;
}

export interface AuthResponse {
    message: string;
    token: string;
    user: User;
}

export interface AdminUserProfileShopVipSection {
    vipTier: number;
    vipTierName: string;
    vipColor: string;
    cashbackPercent: number;
    discountPercent: number;
    totalCoinsSpent: number;
    monthlySpending: number;
    pendingCashback: number;
    coinsToNextTier: number | null;
    voucherCounts: {
        active: number;
        pending_use: number;
        used: number;
        expired: number;
        total: number;
    };
    recentVouchers: Array<{
        _id: string;
        code: string;
        rewardTitle: string;
        pointCostSnapshot: number;
        status: 'active' | 'pending_use' | 'used' | 'expired';
        purchaseDate: string;
        usedAt?: string | null;
    }>;
}

export interface AdminUserProfileSeasonPassSection {
    seasonCode: string | null;
    seasonTitle: string | null;
    currentLevel: number;
    totalPassXp: number;
    highestLevelReached: number;
    isEliteUnlocked: boolean;
    eliteUnlockedVia: 'coins' | 'vip' | null;
    vaultCoins: number;
    vaultDepositedTotal: number;
    vaultWithdrawnTotal: number;
    claimedFreeCount: number;
    claimedEliteCount: number;
    claimedOverflowChests: number;
}

export interface AdminUserProfileStreakSection {
    currentStreak: number;
    longestStreak: number;
    streakShieldInfo: UserStreakShieldInfo;
    streakGracePeriod: boolean;
    missedStreakDate: string | null;
    pendingPenaltiesCount: number;
    pendingPenaltiesTotalAmount: number;
    claimedMilestonesCount: number;
}

export interface AdminUserProfileGachaSection {
    gachaTier: number;
    gachaTickets: number;
    gachaTierEnteredAt: string | null;
    daysInCurrentTier: number;
    daysUntilDecay: number | null;
    totalSpinsAllTime: number;
    currentWeekScore: number;
    currentWeekSpins: number;
    currentWeekBestRarity: string | null;
    recentSpins: Array<{
        _id: string;
        itemName: string;
        type: string;
        rarity: string;
        tier: number;
        createdAt: string;
    }>;
}

export interface AdminUserProfileEventsQuestsSection {
    activeBoss: {
        eventId: string;
        bossTitle: string;
        totalDamageDealt: number;
        accumulatedCoins: number;
        attackPoints: number;
    } | null;
    bossCollectionsUnlocked: number;
    bossCollectionsCompleted: number;
    quizAttemptsTotal: number;
    quizBestScore: number;
    quizTotalCoinsEarned: number;
    todayPlan: {
        date: string | null;
        totalTasks: number;
        completedTasks: number;
        totalPointsEarned: number;
    };
}

export interface AdminUserProfileDetailDTO {
    user: User;
    shopVip: AdminUserProfileShopVipSection;
    seasonPass: AdminUserProfileSeasonPassSection;
    streak: AdminUserProfileStreakSection;
    gacha: AdminUserProfileGachaSection;
    eventsAndQuests: AdminUserProfileEventsQuestsSection;
}
