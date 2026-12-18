import { Types } from 'mongoose';
import {
    AvatarFrameDTO,
    GachaItemDTO,
    GachaItemPopulatedMysteryBox,
    GachaItemPopulatedReward,
    GachaItemPopulatedSpecialItem,
    GachaItemType,
    GachaRarity,
} from '@shared';
import { AvatarFrame, GachaItem, IGachaItem, MysteryBox, Reward, SpecialItem } from '../models';
import type { IAvatarFrame } from '../models/AvatarFrame';
import { AppError } from '../middleware/errorHandler';
import type { CreateGachaItemInput, UpdateGachaItemInput } from '../validators/gachaValidator';
import { upsertOrIncrementInventoryItem } from '../utils/inventoryUpsertHelper';

interface RawPopulatedRef {
    _id?: Types.ObjectId | string;
    title?: string;
    name?: string;
    type?: string;
    imageUrl?: string;
    rarity?: string;
    description?: string;
    value?: number;
}

type GachaItemSource =
    | IGachaItem
    | {
          _id: Types.ObjectId | string;
          name: string;
          description?: string;
          type: GachaItemType;
          value?: number;
          quantity?: number;
          rewardId?: Types.ObjectId | string | RawPopulatedRef | null;
          mysteryBoxId?: Types.ObjectId | string | RawPopulatedRef | null;
          specialItemId?: Types.ObjectId | string | RawPopulatedRef | null;
          rewardForm?: 'full' | 'fragment';
          rarity: GachaRarity;
          probability: number;
          tier: number;
          imageUrl?: string;
          isTierKey?: boolean;
          rewardFrameId?: string | null;
          isActive: boolean;
      };

function isPopulatedRef(value: unknown): value is RawPopulatedRef {
    return typeof value === 'object' && value !== null && !(value instanceof Types.ObjectId) && '_id' in value;
}

function extractRefId(value: unknown): Types.ObjectId | string | undefined {
    if (!value) return undefined;
    if (value instanceof Types.ObjectId || typeof value === 'string') return value;
    if (isPopulatedRef(value) && value._id) return value._id;
    return undefined;
}

function mapPopulatedReward(value: unknown): string | GachaItemPopulatedReward | undefined {
    if (!value) return undefined;
    if (isPopulatedRef(value) && value._id) {
        return {
            _id: String(value._id),
            title: value.title || '',
            imageUrl: value.imageUrl,
        };
    }
    return String(value);
}

function mapPopulatedMysteryBox(value: unknown): string | GachaItemPopulatedMysteryBox | undefined {
    if (!value) return undefined;
    if (isPopulatedRef(value) && value._id) {
        return {
            _id: String(value._id),
            name: value.name || '',
            imageUrl: value.imageUrl,
            rarity: value.rarity,
            description: value.description,
        };
    }
    return String(value);
}

function mapPopulatedSpecialItem(value: unknown): string | GachaItemPopulatedSpecialItem | undefined {
    if (!value) return undefined;
    if (isPopulatedRef(value) && value._id) {
        return {
            _id: String(value._id),
            name: value.name || '',
            type: value.type || '',
            imageUrl: value.imageUrl,
            rarity: value.rarity,
            value: value.value,
        };
    }
    return String(value);
}

function toAvatarFrameDTO(doc: Pick<
    IAvatarFrame,
    '_id' | 'frameId' | 'name' | 'description' | 'rarity' | 'sourcePool' | 'visualMode' | 'colors' | 'animationType' | 'badgeIcon' | 'themeTag' | 'exclusiveBoxId' | 'isActive' | 'order'
>): AvatarFrameDTO {
    return {
        ...(doc._id ? { _id: String(doc._id) } : {}),
        frameId: doc.frameId,
        name: doc.name,
        description: doc.description ?? '',
        rarity: doc.rarity,
        sourcePool: doc.sourcePool,
        visualMode: doc.visualMode,
        colors: Array.isArray(doc.colors) && doc.colors.length > 0 ? doc.colors : ['#6366F1'],
        animationType: doc.animationType ?? 'none',
        ...(doc.badgeIcon ? { badgeIcon: doc.badgeIcon } : {}),
        ...(doc.themeTag ? { themeTag: doc.themeTag } : {}),
        exclusiveBoxId: doc.exclusiveBoxId ? String(doc.exclusiveBoxId) : null,
        isActive: doc.isActive ?? true,
        order: doc.order ?? 0,
    };
}

/**
 * Batch-fetches AvatarFrame records referenced by `rewardFrameId` using a single `$in` query
 * to avoid N+1 `findOne` calls inside formatting loops.
 *
 * @param items - Items carrying optional `rewardFrameId`
 * @returns Map keyed by `frameId` with serialized `AvatarFrameDTO` values
 */
export async function loadRewardFrameMap(
    items: ReadonlyArray<{ rewardFrameId?: string | null }>
): Promise<Map<string, AvatarFrameDTO>> {
    const frameIds = Array.from(
        new Set(
            items
                .map((it) => (typeof it.rewardFrameId === 'string' ? it.rewardFrameId.trim() : ''))
                .filter(Boolean)
        )
    );
    const frameMap = new Map<string, AvatarFrameDTO>();
    if (frameIds.length === 0 || !AvatarFrame || typeof AvatarFrame.find !== 'function') {
        return frameMap;
    }
    const docs = await AvatarFrame.find({ frameId: { $in: frameIds } });
    for (const doc of docs) {
        frameMap.set(doc.frameId, toAvatarFrameDTO(doc));
    }
    return frameMap;
}

async function assertValidGachaRewardFrameId(rewardFrameId?: string | null): Promise<string | null> {
    if (!rewardFrameId || !rewardFrameId.trim()) return null;
    const trimmed = rewardFrameId.trim();
    const frame = await AvatarFrame.findOne({ frameId: trimmed });
    if (!frame) {
        throw new AppError(400, `Không tìm thấy khung avatar "${trimmed}"`, 'FRAME_NOT_FOUND');
    }
    if (frame.sourcePool !== 'gacha' && frame.sourcePool !== 'event') {
        throw new AppError(
            400,
            'Ô Vòng Quay chỉ được gắn khung thuộc pool Vòng Quay (gacha) hoặc Sự kiện (event), không thể dùng khung pool Rương/Sổ mùa',
            'INVALID_FRAME_POOL'
        );
    }
    return frame.frameId;
}

/**
 * Formats a GachaItem Mongoose document or lean object into a clean GachaItemDTO
 * with resolved reference image/icon fallbacks, normalized rewardAmount, and optional rewardFrame.
 *
 * @param doc - GachaItem document or lean record
 * @param frameMap - Preloaded frame map from `loadRewardFrameMap`
 * @returns Standardized GachaItemDTO
 */
export function formatGachaItemDTO(
    doc: GachaItemSource,
    frameMap?: Map<string, AvatarFrameDTO>
): GachaItemDTO {
    const rewardId = mapPopulatedReward(doc.rewardId);
    const mysteryBoxId = mapPopulatedMysteryBox(doc.mysteryBoxId);
    const specialItemId = mapPopulatedSpecialItem(doc.specialItemId);

    const refImage =
        (typeof mysteryBoxId === 'object' ? mysteryBoxId.imageUrl : undefined) ||
        (typeof specialItemId === 'object' ? specialItemId.imageUrl : undefined) ||
        (typeof rewardId === 'object' ? rewardId.imageUrl : undefined);

    const resolvedImage = doc.imageUrl || refImage;
    const isCurrency = doc.type === 'coins' || doc.type === 'xp' || doc.type === 'tickets';
    const quantity = doc.quantity ?? 1;
    const rewardAmount = isCurrency ? doc.value : quantity;
    const rewardFrameId =
        typeof doc.rewardFrameId === 'string' && doc.rewardFrameId.trim()
            ? doc.rewardFrameId.trim()
            : null;
    const rewardFrame = rewardFrameId && frameMap ? frameMap.get(rewardFrameId) ?? null : null;

    return {
        _id: String(doc._id),
        name: doc.name,
        description: doc.description,
        type: doc.type,
        value: doc.value,
        quantity,
        rewardId,
        mysteryBoxId,
        specialItemId,
        rewardForm: doc.rewardForm ?? 'full',
        rarity: doc.rarity,
        probability: doc.probability,
        tier: doc.tier,
        imageUrl: resolvedImage,
        iconUrl: resolvedImage,
        rewardAmount,
        isTierKey: doc.isTierKey ?? false,
        rewardFrameId,
        rewardFrame,
        isActive: doc.isActive,
    };
}

async function assertReferencedTargetExists(payload: {
    type?: GachaItemType;
    rewardId?: string;
    mysteryBoxId?: string;
    specialItemId?: string;
}): Promise<void> {
    if (payload.type === 'mystery_box' && payload.mysteryBoxId) {
        const exists = await MysteryBox.findById(payload.mysteryBoxId);
        if (!exists) throw new AppError(404, 'Mystery box not found');
    } else if (payload.type === 'special_item' && payload.specialItemId) {
        const exists = await SpecialItem.findById(payload.specialItemId);
        if (!exists) throw new AppError(404, 'Special item not found');
    } else if (payload.type === 'item' && payload.rewardId) {
        const exists = await Reward.findById(payload.rewardId);
        if (!exists) throw new AppError(404, 'Reward item not found');
    }
}

/**
 * Lists all gacha wheel items (optionally filtered by tier) with populated references.
 *
 * @param tier - Optional wheel tier filter (1..12)
 * @returns Sorted list of formatted GachaItemDTOs
 */
export async function listGachaItems(tier?: number): Promise<GachaItemDTO[]> {
    const query = tier !== undefined ? { tier } : {};
    const items = await GachaItem.find(query)
        .populate('rewardId mysteryBoxId specialItemId')
        .sort({ tier: 1, probability: -1 })
        .lean();

    const frameMap = await loadRewardFrameMap(items);
    return items.map((item) => formatGachaItemDTO(item, frameMap));
}

/**
 * Creates a new gacha wheel item supporting currency, shop vouchers, mystery boxes, and special items.
 *
 * @param payload - Validated gacha item creation payload (optionally carrying createdBy)
 * @param createdBy - Admin user ID creating the item
 * @returns Newly created GachaItemDTO
 */
export async function createGachaItem(
    payload: CreateGachaItemInput & { createdBy?: string },
    createdBy?: string
): Promise<GachaItemDTO> {
    const creatorId = createdBy || payload.createdBy;
    if (!creatorId) {
        throw new AppError(400, 'createdBy user ID is required');
    }

    await assertReferencedTargetExists(payload);
    const validFrameId = await assertValidGachaRewardFrameId(payload.rewardFrameId);

    const item = new GachaItem({
        name: payload.name,
        description: payload.description,
        type: payload.type,
        value: payload.type === 'coins' || payload.type === 'xp' || payload.type === 'tickets' ? payload.value : undefined,
        quantity: payload.quantity ?? 1,
        rewardId: payload.type === 'item' ? payload.rewardId : undefined,
        mysteryBoxId: payload.type === 'mystery_box' ? payload.mysteryBoxId : undefined,
        specialItemId: payload.type === 'special_item' ? payload.specialItemId : undefined,
        rewardForm: payload.type === 'special_item' ? payload.rewardForm || 'full' : 'full',
        rarity: payload.rarity,
        probability: payload.probability,
        tier: payload.tier,
        imageUrl: payload.imageUrl,
        isTierKey: payload.isTierKey ?? false,
        rewardFrameId: validFrameId,
        isActive: payload.isActive ?? true,
        createdBy: creatorId,
    });

    await item.save();
    const populated = await GachaItem.findById(item._id)
        .populate('rewardId mysteryBoxId specialItemId')
        .lean();

    const target = populated || item;
    const frameMap = await loadRewardFrameMap([target]);
    return formatGachaItemDTO(target, frameMap);
}

/**
 * Updates an existing gacha wheel item and clears stale type-specific references when type changes.
 *
 * @param id - GachaItem document ID
 * @param payload - Validated partial update payload
 * @returns Updated GachaItemDTO
 */
export async function updateGachaItem(id: string, payload: UpdateGachaItemInput): Promise<GachaItemDTO> {
    const existing = await GachaItem.findById(id);
    if (!existing) {
        throw new AppError(404, 'Gacha item not found');
    }

    const effectiveType = payload.type ?? existing.type;
    await assertReferencedTargetExists({
        type: effectiveType,
        rewardId: payload.rewardId,
        mysteryBoxId: payload.mysteryBoxId,
        specialItemId: payload.specialItemId,
    });

    const setFields: Record<string, unknown> = { ...payload };
    const unsetFields: Record<string, 1> = {};

    if (payload.rewardFrameId !== undefined) {
        if (
            payload.rewardFrameId === null ||
            (typeof payload.rewardFrameId === 'string' && payload.rewardFrameId.trim() === '')
        ) {
            delete setFields.rewardFrameId;
            unsetFields.rewardFrameId = 1;
        } else {
            setFields.rewardFrameId = await assertValidGachaRewardFrameId(payload.rewardFrameId);
        }
    }

    if (payload.type === 'coins' || payload.type === 'xp' || payload.type === 'tickets') {
        unsetFields.rewardId = 1;
        unsetFields.mysteryBoxId = 1;
        unsetFields.specialItemId = 1;
    } else if (payload.type === 'item') {
        unsetFields.value = 1;
        unsetFields.mysteryBoxId = 1;
        unsetFields.specialItemId = 1;
    } else if (payload.type === 'mystery_box') {
        unsetFields.value = 1;
        unsetFields.rewardId = 1;
        unsetFields.specialItemId = 1;
    } else if (payload.type === 'special_item') {
        unsetFields.value = 1;
        unsetFields.rewardId = 1;
        unsetFields.mysteryBoxId = 1;
    }

    const updateQuery: Record<string, unknown> = { $set: setFields };
    if (Object.keys(unsetFields).length > 0) {
        updateQuery.$unset = unsetFields;
    }

    const updated = await GachaItem.findByIdAndUpdate(id, updateQuery, {
        new: true,
        runValidators: true,
    })
        .populate('rewardId mysteryBoxId specialItemId')
        .lean();

    if (!updated) {
        throw new AppError(404, 'Gacha item not found');
    }

    const frameMap = await loadRewardFrameMap([updated]);
    return formatGachaItemDTO(updated, frameMap);
}

/**
 * Deletes a gacha wheel item by ID.
 *
 * @param id - GachaItem document ID
 */
export async function deleteGachaItem(id: string): Promise<void> {
    const deleted = await GachaItem.findByIdAndDelete(id);
    if (!deleted) {
        throw new AppError(404, 'Gacha item not found');
    }
}

/**
 * Atomically grants a mystery box or special item (full or fragment) from a gacha spin
 * directly into the user's UserInventory, creating the inventory document if absent
 * and handling concurrent upsert races via guarded $not/$elemMatch + E11000 retry.
 *
 * @param userId - Recipient user ID
 * @param item - Winning GachaItem document
 * @returns Granted label and whether an inventory entry was added/incremented
 */
export async function grantGachaWarehouseReward(
    userId: string,
    item: IGachaItem
): Promise<{ grantedLabel: string; addedToInventory: boolean }> {
    const qty = Math.max(1, item.quantity ?? item.value ?? 1);

    if (item.type === 'mystery_box') {
        const boxId = extractRefId(item.mysteryBoxId);
        if (!boxId) {
            return { grantedLabel: item.name, addedToInventory: false };
        }

        await upsertOrIncrementInventoryItem({
            userId,
            itemType: 'mystery_box',
            mysteryBoxId: boxId,
            quantity: qty,
        });

        const populatedName = isPopulatedRef(item.mysteryBoxId) ? item.mysteryBoxId.name : undefined;
        return {
            grantedLabel: `${populatedName || item.name} x${qty}`,
            addedToInventory: true,
        };
    }

    if (item.type === 'special_item') {
        const spId = extractRefId(item.specialItemId);
        if (!spId) {
            return { grantedLabel: item.name, addedToInventory: false };
        }

        const rewardForm: 'full' | 'fragment' = item.rewardForm === 'fragment' ? 'fragment' : 'full';

        await upsertOrIncrementInventoryItem({
            userId,
            itemType: 'special_item',
            specialItemId: spId,
            rewardForm,
            quantity: qty,
        });

        const populatedName = isPopulatedRef(item.specialItemId) ? item.specialItemId.name : undefined;
        const baseName = populatedName || item.name;
        const label = rewardForm === 'fragment' ? `Mảnh ${baseName} x${qty}` : `${baseName} x${qty}`;
        return {
            grantedLabel: label,
            addedToInventory: true,
        };
    }

    return { grantedLabel: item.name, addedToInventory: false };
}
