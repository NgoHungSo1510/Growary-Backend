import { Types } from 'mongoose';
import {
    AdminUserWarehouseInventoryDTO,
    InventoryItem,
    Reward,
    Voucher,
    VoucherStatus,
} from '@shared';
import { UserInventory, Voucher as VoucherModel } from '../models';

interface PopulatedMysteryBoxDoc {
    _id?: Types.ObjectId | string;
    name?: string;
    description?: string;
    rarity?: string;
    imageUrl?: string;
}

interface PopulatedSpecialItemDoc {
    _id?: Types.ObjectId | string;
    name?: string;
    description?: string;
    imageUrl?: string;
    type?: string;
    isFragmentable?: boolean;
    requiredFragments?: number;
    value?: number;
}

interface LeanInventoryEntry {
    itemType: string;
    specialItem?: PopulatedSpecialItemDoc | Types.ObjectId | string;
    mysteryBox?: PopulatedMysteryBoxDoc | Types.ObjectId | string;
    rewardForm?: string;
    quantity: number;
    lastUpdated?: Date | string;
}

interface PopulatedRewardDoc {
    _id?: Types.ObjectId | string;
    title?: string;
    description?: string;
    pointCost?: number;
    imageUrl?: string;
    isActive?: boolean;
}

interface LeanVoucherDoc {
    _id: Types.ObjectId | string;
    reward?: PopulatedRewardDoc | Types.ObjectId | string | null;
    code: string;
    pointCostSnapshot: number;
    rewardTitleSnapshot: string;
    purchaseDate?: Date | string;
    createdAt?: Date | string;
    expiresAt?: Date | string;
    status: VoucherStatus;
    usedAt?: Date | string;
    hasUnreadApproval?: boolean;
    discountAmount?: number;
    hasFreeShip?: boolean;
    fragmentType?: string;
    pendingSince?: Date | string;
    autoApproved?: boolean;
    autoApprovedAt?: Date | string;
    adminReviewedAt?: Date | string;
    adminReviewStatus?: 'pending_review' | 'confirmed' | 'flagged';
    adminReviewNote?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function isPopulatedMysteryBox(value: unknown): value is PopulatedMysteryBoxDoc {
    return isRecord(value) && ('name' in value || 'rarity' in value);
}

function isPopulatedSpecialItem(value: unknown): value is PopulatedSpecialItemDoc {
    return isRecord(value) && ('name' in value || 'type' in value);
}

function isPopulatedReward(value: unknown): value is PopulatedRewardDoc {
    return isRecord(value) && ('title' in value || 'pointCost' in value);
}

function getMysteryBoxColor(rarity: string): string {
    if (rarity === 'legend' || rarity === 'legendary') return '#F59E0B';
    if (rarity === 'epic') return '#A855F7';
    if (rarity === 'rare') return '#3B82F6';
    return '#94A3B8';
}

function toIsoString(value?: Date | string | null): string | undefined {
    if (!value) return undefined;
    if (value instanceof Date) return value.toISOString();
    return String(value);
}

function mapInventoryEntry(entry: LeanInventoryEntry): InventoryItem | null {
    if (entry.quantity <= 0) return null;
    const lastUpdated = entry.lastUpdated ?? new Date();

    if (entry.itemType === 'mystery_box') {
        const box = isPopulatedMysteryBox(entry.mysteryBox) ? entry.mysteryBox : null;
        const boxId = box?._id ? String(box._id) : entry.mysteryBox ? String(entry.mysteryBox) : undefined;
        const rarity = box?.rarity || 'normal';

        return {
            id: boxId,
            boxId,
            itemType: 'mystery_box',
            quantity: entry.quantity,
            displayName: box?.name || 'Hộp Quà Bí Ẩn',
            description: box?.description || '',
            rarity,
            imageUrl: box?.imageUrl,
            color: getMysteryBoxColor(rarity),
            canExchange: false,
            lastUpdated,
        };
    }

    if (entry.itemType === 'special_item') {
        const sp = isPopulatedSpecialItem(entry.specialItem) ? entry.specialItem : null;
        const spId = sp?._id ? String(sp._id) : entry.specialItem ? String(entry.specialItem) : undefined;
        const requiredFragments = sp?.requiredFragments;
        const canExchange =
            entry.rewardForm === 'fragment' &&
            Boolean(sp?.isFragmentable) &&
            entry.quantity >= (requiredFragments || 999);

        return {
            id: spId,
            itemType: 'special_item',
            rewardForm: entry.rewardForm,
            quantity: entry.quantity,
            displayName: entry.rewardForm === 'fragment' ? `Mảnh ${sp?.name || 'Vật phẩm'}` : sp?.name || 'Vật phẩm',
            description: sp?.description || '',
            imageUrl: sp?.imageUrl,
            color: entry.rewardForm === 'fragment' ? '#9E9E9E' : '#4CAF50',
            canExchange,
            requiredFragments,
            type: sp?.type,
            specialItem: sp
                ? {
                      _id: spId,
                      type: sp.type,
                      name: sp.name,
                      description: sp.description,
                      imageUrl: sp.imageUrl,
                      requiredFragments: sp.requiredFragments,
                      value: sp.value,
                  }
                : undefined,
            lastUpdated,
        };
    }

    return null;
}

function mapVoucherDoc(doc: LeanVoucherDoc): Voucher {
    const rewardDoc = isPopulatedReward(doc.reward) ? doc.reward : null;
    const reward: Reward = {
        _id: rewardDoc?._id ? String(rewardDoc._id) : doc.reward ? String(doc.reward) : '',
        title: rewardDoc?.title || doc.rewardTitleSnapshot,
        description: rewardDoc?.description,
        pointCost: rewardDoc?.pointCost ?? doc.pointCostSnapshot,
        imageUrl: rewardDoc?.imageUrl,
        isActive: rewardDoc?.isActive ?? true,
    };

    return {
        _id: String(doc._id),
        reward,
        code: doc.code,
        pointCostSnapshot: doc.pointCostSnapshot,
        rewardTitleSnapshot: doc.rewardTitleSnapshot,
        purchaseDate: toIsoString(doc.purchaseDate || doc.createdAt) || new Date().toISOString(),
        createdAt: toIsoString(doc.createdAt),
        expiresAt: toIsoString(doc.expiresAt),
        status: doc.status,
        usedAt: toIsoString(doc.usedAt),
        hasUnreadApproval: doc.hasUnreadApproval,
        discountAmount: doc.discountAmount,
        hasFreeShip: doc.hasFreeShip,
        fragmentType: doc.fragmentType,
        pendingSince: toIsoString(doc.pendingSince),
        autoApproved: doc.autoApproved,
        autoApprovedAt: toIsoString(doc.autoApprovedAt),
        adminReviewedAt: toIsoString(doc.adminReviewedAt),
        adminReviewStatus: doc.adminReviewStatus,
        adminReviewNote: doc.adminReviewNote,
    };
}

/**
 * Fetches a user's Special Warehouse inventory (positive-quantity items & boxes)
 * together with their unused purchased product vouchers (`active` or `pending_use`).
 *
 * @param userId - Target user ObjectId string
 * @returns Structured DTO containing filtered inventory items and unused vouchers
 */
export async function getAdminUserWarehouseInventory(
    userId: string
): Promise<AdminUserWarehouseInventoryDTO> {
    const [inventoryDoc, voucherDocs] = await Promise.all([
        UserInventory.findOne({ user: userId })
            .populate('items.specialItem items.mysteryBox')
            .lean<{ items?: LeanInventoryEntry[] } | null>(),
        VoucherModel.find({ user: userId, status: { $in: ['active', 'pending_use'] } })
            .populate('reward', 'title imageUrl pointCost category isActive')
            .sort({ createdAt: -1 })
            .lean<LeanVoucherDoc[]>(),
    ]);

    const rawItems = inventoryDoc?.items ?? [];
    const inventory: InventoryItem[] = [];
    for (const entry of rawItems) {
        const mapped = mapInventoryEntry(entry);
        if (mapped) {
            inventory.push(mapped);
        }
    }

    const unusedVouchers = (voucherDocs ?? []).map(mapVoucherDoc);

    return {
        inventory,
        unusedVouchers,
    };
}
