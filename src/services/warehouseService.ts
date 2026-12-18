import mongoose, { Types } from 'mongoose';
import { UserInventory, MysteryBox, User, SpecialItem } from '../models';
import { InventoryMysteryBox, OpenMysteryBoxResult } from '@shared';
import * as seasonPassHooks from './seasonPassHooks';
import { grantAvatarFrameToUser } from './avatarFrameService';

interface PopulatedBoxDoc {
    _id: Types.ObjectId;
    name: string;
    description?: string;
    imageUrl?: string;
    rarity: string;
}

interface PopulatedSpecialItemDoc {
    _id: Types.ObjectId | string;
    name: string;
    description?: string;
    imageUrl?: string;
    type?: string;
}

function isPopulatedSpecialItem(item: unknown): item is PopulatedSpecialItemDoc {
    return (
        typeof item === 'object' &&
        item !== null &&
        'name' in item &&
        typeof (item as { name: unknown }).name === 'string'
    );
}

function normalizeRarity(rarity?: string): 'normal' | 'rare' | 'epic' | 'legend' {
    if (!rarity) return 'normal';
    const lower = rarity.toLowerCase();
    if (lower === 'common') return 'normal';
    if (lower === 'legendary') return 'legend';
    if (lower === 'rare' || lower === 'epic' || lower === 'legend' || lower === 'normal') {
        return lower;
    }
    return 'normal';
}

/**
 * Returns all mystery boxes in the user's inventory with remaining quantity > 0.
 * @param userId - Target user ID
 * @returns List of mystery boxes owned by the user
 */
export async function getUserMysteryBoxes(userId: string): Promise<InventoryMysteryBox[]> {
    const userObjectId = new Types.ObjectId(userId);
    const inventory = await UserInventory.findOne({ user: userObjectId }).populate<{
        'items.mysteryBox': PopulatedBoxDoc;
    }>('items.mysteryBox', 'name description imageUrl rarity');

    if (!inventory || !inventory.items) {
        return [];
    }

    const boxes: InventoryMysteryBox[] = [];

    for (const item of inventory.items) {
        if (item.itemType === 'mystery_box' && item.mysteryBox && item.quantity > 0) {
            const boxDoc = item.mysteryBox as unknown as PopulatedBoxDoc;
            boxes.push({
                boxId: boxDoc._id ? boxDoc._id.toString() : item.mysteryBox.toString(),
                name: boxDoc.name || 'Rương Thần Bí',
                description: boxDoc.description,
                rarity: normalizeRarity(boxDoc.rarity),
                quantity: item.quantity,
                iconUrl: boxDoc.imageUrl,
            });
        }
    }

    return boxes;
}

/**
 * Unpacks a mystery box owned by the user, decrements quantity, rolls rewards & exclusive chest frameDrop.
 * @param userId - Target user ID
 * @param boxId - MysteryBox ObjectId string
 * @returns Open result with rewarded items, frameReward or duplicateConversion, and remaining box count
 */
export async function openMysteryBox(userId: string, boxId: string): Promise<OpenMysteryBoxResult> {
    const userObjectId = new Types.ObjectId(userId);
    const boxObjectId = new Types.ObjectId(boxId);

    // 1. Fetch user inventory
    const inventory = await UserInventory.findOne({ user: userObjectId });
    if (!inventory) {
        throw new Error('Bạn không sở hữu rương này hoặc kho đồ trống');
    }

    const boxItemIndex = inventory.items.findIndex(
        (item) =>
            item.itemType === 'mystery_box' &&
            item.mysteryBox?.toString() === boxObjectId.toString() &&
            item.quantity > 0
    );

    if (boxItemIndex === -1) {
        throw new Error('Bạn không sở hữu rương này hoặc đã hết số lượng');
    }

    // 2. Fetch mystery box configuration with populated rewards
    const boxQuery = MysteryBox.findById(boxObjectId);
    const box = typeof (boxQuery as any)?.populate === 'function'
        ? await boxQuery.populate('rewards.specialItem')
        : await boxQuery;

    if (!box || !box.isActive) {
        throw new Error('Rương kho báu không tồn tại hoặc đã hết hiệu lực');
    }

    // 3. Decrement box quantity
    inventory.items[boxItemIndex].quantity -= 1;
    inventory.items[boxItemIndex].lastUpdated = new Date();
    const remainingBoxes = Math.max(0, inventory.items[boxItemIndex].quantity);

    // If box quantity reaches 0, remove it from inventory array so it doesn't linger
    if (inventory.items[boxItemIndex].quantity <= 0) {
        inventory.items.splice(boxItemIndex, 1);
    }

    // 4. Determine rewards & exclusive chest avatar frame drop
    const rewardedItems: NonNullable<OpenMysteryBoxResult['rewards']> = [];
    let frameReward: OpenMysteryBoxResult['frameReward'] = null;
    let duplicateConversion: OpenMysteryBoxResult['duplicateConversion'] = null;

    if (box.rewards && box.rewards.length > 0) {
        for (const reward of box.rewards) {
            const roll = Math.random() * 100;
            if (roll <= reward.probability) {
                let specialName = 'Vật phẩm';
                let rawSpecialId: Types.ObjectId;

                if (reward.specialItem && typeof reward.specialItem === 'object' && 'name' in (reward.specialItem as any)) {
                    const spDoc = reward.specialItem as unknown as PopulatedSpecialItemDoc;
                    specialName = spDoc.name || 'Vật phẩm';
                    rawSpecialId = typeof spDoc._id === 'string' ? new Types.ObjectId(spDoc._id) : spDoc._id;
                } else {
                    rawSpecialId = typeof reward.specialItem === 'string'
                        ? new Types.ObjectId(reward.specialItem)
                        : (reward.specialItem as Types.ObjectId);
                    try {
                        const found = await SpecialItem.findById(rawSpecialId);
                        if (found?.name) specialName = found.name;
                    } catch {
                        // Keep fallback
                    }
                }

                const rewardDisplayName = reward.rewardForm === 'fragment' ? `Mảnh ${specialName}` : specialName;

                rewardedItems.push({
                    type: reward.rewardForm === 'fragment' ? 'fragment' : 'item',
                    name: rewardDisplayName,
                    amount: reward.amount,
                    rarity: box.rarity,
                });

                // Add to inventory
                const existingRewardIdx = inventory.items.findIndex(
                    (it) =>
                        it.itemType === 'special_item' &&
                        it.specialItem?.toString() === rawSpecialId.toString() &&
                        it.rewardForm === reward.rewardForm
                );

                if (existingRewardIdx !== -1) {
                    inventory.items[existingRewardIdx].quantity += reward.amount;
                    inventory.items[existingRewardIdx].lastUpdated = new Date();
                } else {
                    inventory.items.push({
                        itemType: 'special_item',
                        specialItem: rawSpecialId,
                        rewardForm: reward.rewardForm,
                        quantity: reward.amount,
                        lastUpdated: new Date(),
                    });
                }
            }
        }
    }

    if (
        box.frameDrop?.frameId &&
        typeof box.frameDrop.dropChance === 'number' &&
        box.frameDrop.dropChance > 0 &&
        Math.random() * 100 <= box.frameDrop.dropChance
    ) {
        const grantRes = await grantAvatarFrameToUser(userId, box.frameDrop.frameId, box.name);
        if (grantRes.granted) {
            frameReward = grantRes.frame;
            rewardedItems.push({
                type: 'avatar_frame',
                name: `Khung Avatar: ${grantRes.frame.name}`,
                amount: 1,
                rarity: grantRes.frame.rarity,
            });
        } else if (grantRes.convertedDuplicate && grantRes.conversion) {
            duplicateConversion = {
                frameName: grantRes.frame.name,
                rarity: grantRes.frame.rarity,
                reward: grantRes.conversion,
            };
            const conv = grantRes.conversion;
            const convParts = [
                conv.coins > 0 ? `${conv.coins} Xu` : '',
                conv.tickets > 0 ? `${conv.tickets} Vé` : '',
                conv.xp > 0 ? `${conv.xp} EXP` : '',
            ].filter(Boolean);
            rewardedItems.push({
                type: 'avatar_frame',
                name: `Khung trùng (${grantRes.frame.name}) → ${convParts.join(' + ') || '0 Xu'}`,
                amount: 1,
                rarity: grantRes.frame.rarity,
            });
        }
    }

    // Guarantees at least a fallback reward if none rolled
    if (rewardedItems.length === 0) {
        const fallbackCoins = 50;
        rewardedItems.push({
            type: 'coins',
            name: `${fallbackCoins} Xu May Mắn`,
            amount: fallbackCoins,
        });

        await User.findByIdAndUpdate(userObjectId, { $inc: { coins: fallbackCoins } });
    }

    // Check bonus drop chance
    if (box.bonusDropChance && Math.random() * 100 <= box.bonusDropChance) {
        const bonusCoins = 100;
        rewardedItems.push({
            type: 'coins',
            name: `${bonusCoins} Xu Thưởng Bí Mật`,
            amount: bonusCoins,
        });
        await User.findByIdAndUpdate(userObjectId, { $inc: { coins: bonusCoins } });
    }

    // 5. Save updated inventory
    await inventory.save();
    await seasonPassHooks.onMysteryBoxOpened(userId);

    const primaryReward = rewardedItems[0];
    const resolvedRewardType: OpenMysteryBoxResult['rewardType'] =
        primaryReward.type === 'avatar_frame'
            ? 'special_item'
            : ((primaryReward.type as OpenMysteryBoxResult['rewardType']) || 'coins');

    return {
        success: true,
        boxId: box._id.toString(),
        boxName: box.name,
        rewardType: resolvedRewardType,
        rewardName: primaryReward.name,
        amount: primaryReward.amount,
        remainingBoxes,
        userInventoryUpdated: {
            remainingBoxes,
        },
        rewards: rewardedItems,
        frameReward,
        duplicateConversion,
    };
}
