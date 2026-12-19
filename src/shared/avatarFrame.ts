// Shared Avatar Frame Types - Growary

export type AvatarFrameRarity = 'common' | 'rare' | 'epic' | 'legend';
export type AvatarFrameSourcePool = 'chest' | 'gacha' | 'event' | 'season_pass' | 'vip';
export type AvatarFrameVisualMode = 'solid' | 'split' | 'themed' | 'animated';
export type AvatarFrameAnimationType = 'none' | 'spin' | 'pulse' | 'shimmer';

export interface AvatarFrameDTO {
    _id?: string;
    frameId: string;
    name: string;
    description: string;
    rarity: AvatarFrameRarity;
    sourcePool: AvatarFrameSourcePool;
    visualMode: AvatarFrameVisualMode;
    colors: string[];
    animationType: AvatarFrameAnimationType;
    badgeIcon?: string;
    themeTag?: string;
    exclusiveBoxId?: string | null;
    exclusiveBoxName?: string | null;
    isActive: boolean;
    order: number;
    ownerCount?: number;
    ownerPercent?: number;
    isOwned?: boolean;
}

export interface WeeklyRewardFrameDTO {
    frameId: string;
    name: string;
    rarity: AvatarFrameRarity;
    visualMode?: AvatarFrameVisualMode;
    colors?: string[];
    animationType?: AvatarFrameAnimationType;
    badgeIcon?: string;
}

export interface AvatarFrameConversionRewardDTO {
    coins: number;
    tickets: number;
    xp: number;
}

export type AvatarFrameDuplicateConfigDTO = Record<
    AvatarFrameRarity,
    AvatarFrameConversionRewardDTO
>;

export interface GrantAvatarFrameResultDTO {
    frame: AvatarFrameDTO;
    granted: boolean;
    convertedDuplicate: boolean;
    conversion?: AvatarFrameConversionRewardDTO;
}
