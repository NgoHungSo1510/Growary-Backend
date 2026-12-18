// Shared Weekly Reward Pool Types - Growary
import type { AvatarFrameRarity } from './avatarFrame';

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
