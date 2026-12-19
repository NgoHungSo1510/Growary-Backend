// Shared Weekly Reward Pool Types - Growary
import type { AvatarFrameRarity } from './avatarFrame';
import type { QuizEventStatus, QuizWeeklyRewardsDTO } from './quiz';

export type WeeklyPoolBoxRarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface WeeklyRewardRangeDTO {
    min: number;
    max: number;
}

export interface WeeklyRarityWeightsDTO {
    common: number;
    rare: number;
    epic: number;
    legendary: number;
}

export interface WeeklyTierPoolConfigDTO {
    rarityWeights: WeeklyRarityWeightsDTO;
    candidateBoxIds?: string[];
    coins: WeeklyRewardRangeDTO;
    xp: WeeklyRewardRangeDTO;
    tickets: WeeklyRewardRangeDTO;
    frameDropChance: number;
    frameRarities: AvatarFrameRarity[];
}

export interface WeeklyRewardPoolConfigDTO {
    top1: WeeklyTierPoolConfigDTO;
    top2: WeeklyTierPoolConfigDTO;
    top3: WeeklyTierPoolConfigDTO;
    ownerAlertThresholdPercent: number;
}

/** Summary of a Top 1–3 winner recorded when weekly Gacha or Quiz rewards are distributed. */
export interface WeeklyWinnerSummaryDTO {
    rank: 1 | 2 | 3;
    userId: string;
    username: string;
    score: number;
}

/** Single Gacha weekly event schedule or history entry for the Admin rewards tab. */
export interface GachaWeeklyScheduleItemDTO {
    _id: string;
    weekStart: string;
    weekEnd: string;
    status: 'upcoming' | 'active' | 'distributed' | 'ended';
    weeklyRewards: QuizWeeklyRewardsDTO;
    isDistributed: boolean;
    distributedAt?: string | null;
    winners: WeeklyWinnerSummaryDTO[];
}

/** Response payload for Admin Gacha weekly reward preview, current week, and history. */
export interface GachaWeeklyScheduleResponseDTO {
    currentWeekStart: string;
    nextWeekStart: string;
    nextWeek: GachaWeeklyScheduleItemDTO | null;
    currentWeek: GachaWeeklyScheduleItemDTO | null;
    history: GachaWeeklyScheduleItemDTO[];
}

/** Randomized or explicit contest profile paired with a pending Quiz reward slot. */
export interface QuizContestProfileDTO {
    questionsPerAttempt: number;
    rewardPerCorrect: number;
    topicIds: string[];
    topicNames: string[];
}

/** Lifecycle state of a Quiz weekly reward queue slot. */
export type QuizRewardQueueStatus = 'queued' | 'pending_confirm' | 'consumed';

/** Origin source that created a Quiz reward queue slot. */
export type QuizRewardQueueSource = 'auto_weekly' | 'manual_fast_create' | 'manual_queue';

/** Single slot inside the Admin Quiz 3-slot FIFO reward queue (or pending confirmation). */
export interface QuizRewardQueueSlotDTO {
    _id: string;
    status: QuizRewardQueueStatus;
    source: QuizRewardQueueSource;
    weeklyRewards: QuizWeeklyRewardsDTO;
    pendingProfile?: QuizContestProfileDTO | null;
    quizEventId?: string | null;
    quizEventTitle?: string | null;
    createdAt: string;
    consumedAt?: string | null;
}

/** Historical Quiz contest entry with its Top 1–3 rewards and distributed winners. */
export interface QuizWeeklyHistoryItemDTO {
    _id: string;
    title: string;
    status: QuizEventStatus;
    isWeekly: boolean;
    weekStart?: string;
    weekEnd?: string;
    startTime: string;
    endTime: string;
    questionsPerAttempt: number;
    rewardPerCorrect: number;
    topicIds?: string[];
    topicNames?: string[];
    weeklyRewards: QuizWeeklyRewardsDTO;
    isDistributed: boolean;
    distributedAt?: string | null;
    winners: WeeklyWinnerSummaryDTO[];
}

/** Response payload for the Admin Quiz reward queue (max 3 FIFO slots) and history tab. */
export interface QuizRewardQueueAndHistoryResponseDTO {
    maxQueueSize: 3;
    pendingSlot: QuizRewardQueueSlotDTO | null;
    queuedSlots: QuizRewardQueueSlotDTO[];
    history: QuizWeeklyHistoryItemDTO[];
}
