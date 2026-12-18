// Shared Reward & Shop Types
import type {
    AvatarFrameConversionRewardDTO,
    AvatarFrameDTO,
    AvatarFrameRarity,
} from './avatarFrame';

export type VoucherStatus = 'active' | 'pending_use' | 'used' | 'expired';

export interface Reward {
    _id: string;
    title: string;
    description?: string;
    pointCost: number;
    imageUrl?: string;
    stock?: number;
    shippingFee?: number;
    isActive: boolean;
    isFeatured?: boolean;
}

export interface Voucher {
    _id: string;
    reward: Reward;
    user?: { _id: string; username: string; email: string };
    code: string;
    pointCostSnapshot: number;
    rewardTitleSnapshot: string;
    purchaseDate: string;
    createdAt?: string;
    expiresAt?: string;
    status: VoucherStatus;
    isOfflinePending?: boolean;
    usedAt?: string;
    hasUnreadApproval?: boolean;
    discountAmount?: number;
    hasFreeShip?: boolean;
    fragmentType?: string;
    userId?: string;
    userName?: string;
    pendingSince?: string;
    autoApproved?: boolean;
    autoApprovedAt?: string;
    adminReviewedAt?: string;
    adminReviewStatus?: 'pending_review' | 'confirmed' | 'flagged';
    adminReviewNote?: string;
}

export interface MysteryBoxReward {
    type: 'coins' | 'gacha_ticket' | 'fragment' | 'special_item';
    itemType?: string;
    amount: number;
    displayName: string;
}

export interface InventoryItem {
    id?: string;
    boxId?: string;
    itemType: 'special_item' | 'mystery_box' | string;
    quantity: number;
    displayName: string;
    description?: string;
    color: string;
    canExchange: boolean;
    lastUpdated: string | Date;
    rewardForm?: 'full' | 'fragment' | string;
    rarity?: string;
    type?: string;
    imageUrl?: string;
    requiredFragments?: number;
    specialItem?: {
        _id?: string;
        type?: string;
        name?: string;
        description?: string;
        imageUrl?: string;
        requiredFragments?: number;
        [key: string]: unknown;
    };
}

export interface SpecialItemConfig {
    _id: string;
    reward: Reward | string;
    fragmentType: string;
    isActive: boolean;
    addedToBoxPool: boolean;
    createdBy?: string;
    createdAt?: string;
}

export interface InventoryMysteryBox {
    boxId: string;
    name: string;
    description?: string;
    rarity: 'normal' | 'rare' | 'epic' | 'legend';
    quantity: number;
    iconUrl?: string;
}

export interface AdminUserWarehouseInventoryDTO {
    inventory: InventoryItem[];
    unusedVouchers: Voucher[];
}

export interface OpenMysteryBoxResult {
    success: boolean;
    rewardType: 'coins' | 'gacha_ticket' | 'fragment' | 'voucher' | 'special_item';
    rewardName: string;
    amount: number;
    voucherCode?: string;
    iconUrl?: string;
    boxId?: string;
    boxName?: string;
    remainingBoxes?: number;
    userInventoryUpdated?: {
        remainingBoxes: number;
    };
    rewards?: {
        type: 'coins' | 'gacha_ticket' | 'fragment' | 'voucher' | 'special_item' | 'avatar_frame' | string;
        name: string;
        amount: number;
        rarity?: string;
        iconUrl?: string;
    }[];
    frameReward?: AvatarFrameDTO | null;
    duplicateConversion?: {
        frameName: string;
        rarity: AvatarFrameRarity;
        reward: AvatarFrameConversionRewardDTO;
    } | null;
}
