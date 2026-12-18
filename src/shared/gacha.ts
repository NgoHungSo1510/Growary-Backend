// Shared Gacha Types - Growary
import type {
    AvatarFrameDTO,
    GrantAvatarFrameResultDTO,
    WeeklyRewardFrameDTO,
} from './avatarFrame';

export type GachaRarity = 'normal' | 'rare' | 'epic' | 'legend';
export type GachaItemRarity = GachaRarity;

export type GachaItemType =
    | 'coins'
    | 'xp'
    | 'tickets'
    | 'item'
    | 'mystery_box'
    | 'special_item';

export interface GachaItemPopulatedReward {
    _id: string;
    title: string;
    imageUrl?: string;
}

export interface GachaItemPopulatedMysteryBox {
    _id: string;
    name: string;
    imageUrl?: string;
    rarity?: string;
    description?: string;
}

export interface GachaItemPopulatedSpecialItem {
    _id: string;
    name: string;
    type: string;
    imageUrl?: string;
    rarity?: string;
    value?: number;
}

export interface GachaItemDTO {
    _id: string;
    name: string;
    description?: string;
    type: GachaItemType;
    value?: number;
    quantity?: number;
    rewardId?: string | GachaItemPopulatedReward;
    mysteryBoxId?: string | GachaItemPopulatedMysteryBox;
    specialItemId?: string | GachaItemPopulatedSpecialItem;
    rewardForm?: 'full' | 'fragment';
    rarity: GachaRarity;
    probability: number;
    tier: number;
    imageUrl?: string;
    iconUrl?: string;
    rewardAmount?: number;
    isTierKey?: boolean;
    isActive: boolean;
    rewardFrameId?: string | null;
    rewardFrame?: AvatarFrameDTO | null;
}

export interface GachaItem {
    _id: string;
    name: string;
    description?: string;
    type: GachaItemType | 'ticket' | 'voucher' | 'exp';
    rarity: GachaItemRarity;
    probability: number;
    tier?: number;
    value?: number;
    quantity?: number;
    rewardId?: string | GachaItemPopulatedReward;
    mysteryBoxId?: string | GachaItemPopulatedMysteryBox;
    specialItemId?: string | GachaItemPopulatedSpecialItem;
    rewardForm?: 'full' | 'fragment';
    rewardAmount?: number;
    imageUrl?: string;
    iconUrl?: string;
    isTierKey?: boolean;
    isActive: boolean;
    rewardFrameId?: string | null;
    rewardFrame?: AvatarFrameDTO | null;
}

export interface GachaSpinResponse {
    success: boolean;
    wonItem: GachaItemDTO;
    grantedItemDetails?: unknown;
    tierUpgraded?: boolean;
    triggeredPity?: boolean;
    newGachaTier?: number;
    scoreGained?: number;
    keyProgress?: GachaKeyProgressDTO;
    frameGrant?: GrantAvatarFrameResultDTO | null;
    newStats?: {
        coins: number;
        xp: number;
        gachaTickets: number;
        gachaTier: number;
        gachaSpinsInTier?: number;
    };
}

export interface GachaTierKeyRuleDTO {
    tier: number;
    minSpinsRequired: number;
    hardPitySpins: number;
}

export interface GachaTierKeyConfigDTO {
    maxTier: number;
    rules: GachaTierKeyRuleDTO[];
}

export interface GachaKeyProgressDTO {
    currentTier: number;
    maxTier: number;
    spinsInTier: number;
    minSpinsRequired: number;
    hardPitySpins: number;
    isKeyUnlocked: boolean;
    spinsRemainingToUnlock: number;
    isMaxTier: boolean;
}

export interface GachaTierDecayCandidateDTO {
    userId: string;
    username: string;
    email: string;
    currentTier: number;
    nextTier: number;
    daysInTier: number;
    enteredAt: string | null;
}

export interface GachaTierDecayRunResultDTO {
    checkedUsers: number;
    decayedCount: number;
    backfilledCount: number;
    decayedUsers: GachaTierDecayCandidateDTO[];
}

export interface GachaReelItem {
    id: string;
    name: string;
    rarity: GachaItemRarity;
    iconUrl?: string;
    rewardAmount?: number;
}

export interface WeeklyRewardTier {
    box: {
        boxId?: string;
        name: string;
        rarity: GachaItemRarity;
        color?: string;
    };
    coins: number;
    xp: number;
    tickets: number;
    frame?: WeeklyRewardFrameDTO | null;
}

export interface WeeklyRewardsConfig {
    top1: WeeklyRewardTier;
    top2: WeeklyRewardTier;
    top3: WeeklyRewardTier;
}

export interface GachaWeeklyEvent {
    _id: string;
    weekStart: string;
    weekEnd: string;
    featuredItems: GachaItem[];
    featuredBoxes?: { _id: string; name: string; rarity: GachaItemRarity }[];
    weeklyRewards?: WeeklyRewardsConfig;
    isActive: boolean;
    createdAt?: string;
}

export interface CommunityAchievement {
    id: string;
    userId: string;
    username: string;
    avatarUrl?: string;
    avatarFrame?: string | null;
    type: 'tier_up' | 'rare_drop' | 'score_milestone';
    title: string;
    description: string;
    highlightText?: string;
    rarity?: GachaItemRarity;
    createdAt: string;
}

export interface GachaLeaderboardEntry {
    userId: string;
    username: string;
    avatarUrl?: string;
    avatarFrame?: string | null;
    totalScore: number;
    spinCount: number;
    bestRarity: GachaItemRarity;
    tierUps: number;
    rank: number;
}

export interface GachaLeaderboardResponse {
    currentWeek: {
        weekStart: string;
        weekEnd: string;
        topUsers: GachaLeaderboardEntry[];
        currentUser?: GachaLeaderboardEntry;
    };
    hallOfFame?: {
        lastWeekWinner?: GachaLeaderboardEntry;
        lastWeekTopTierUp?: GachaLeaderboardEntry;
    };
    communityAchievements?: CommunityAchievement[];
}

export interface GachaHistoryEntry {
    _id: string;
    userId: string;
    itemName: string;
    rarity: GachaItemRarity;
    spinCost: number;
    tierAtSpin: number;
    scoreGained: number;
    createdAt: string;
}

export interface GachaHistoryResponse {
    history: GachaHistoryEntry[];
    totalCount: number;
    page: number;
    hasMore: boolean;
}
