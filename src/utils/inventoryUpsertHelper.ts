import mongoose from 'mongoose';
import { UserInventory } from '../models';

export interface InventoryUpsertParams {
    userId: string | mongoose.Types.ObjectId;
    itemType: 'mystery_box' | 'special_item';
    mysteryBoxId?: string | mongoose.Types.ObjectId;
    specialItemId?: string | mongoose.Types.ObjectId;
    rewardForm?: 'full' | 'fragment';
    quantity: number;
}

/**
 * Atomically inserts or increments a mystery box or special item entry inside a user's
 * UserInventory document. Uses a guarded `$not: { $elemMatch }` upsert and retries `$inc`
 * on MongoDB duplicate key (`E11000`) races when concurrent writers create the inventory
 * document at the same time.
 *
 * @param params - Target user, item discriminator, reference ID, reward form, and quantity to add
 * @returns Resolves once the inventory item has been created or incremented
 */
export async function upsertOrIncrementInventoryItem(params: InventoryUpsertParams): Promise<void> {
    const { userId, itemType, mysteryBoxId, specialItemId, quantity } = params;
    const qty = Math.max(1, quantity);
    const now = new Date();

    let itemElemMatch: Record<string, unknown>;
    let newItem: Record<string, unknown>;

    if (itemType === 'mystery_box') {
        if (!mysteryBoxId) {
            throw new Error('mysteryBoxId is required when itemType is mystery_box');
        }
        itemElemMatch = { itemType: 'mystery_box', mysteryBox: mysteryBoxId };
        newItem = { itemType: 'mystery_box', mysteryBox: mysteryBoxId, quantity: qty, lastUpdated: now };
    } else {
        if (!specialItemId) {
            throw new Error('specialItemId is required when itemType is special_item');
        }
        const rewardForm: 'full' | 'fragment' = params.rewardForm === 'fragment' ? 'fragment' : 'full';
        itemElemMatch = { itemType: 'special_item', specialItem: specialItemId, rewardForm };
        newItem = { itemType: 'special_item', specialItem: specialItemId, rewardForm, quantity: qty, lastUpdated: now };
    }

    const incRes = await UserInventory.findOneAndUpdate(
        { user: userId, items: { $elemMatch: itemElemMatch } },
        {
            $inc: { 'items.$.quantity': qty },
            $set: { 'items.$.lastUpdated': now },
        },
        { new: true }
    );
    if (incRes) return;

    let needRetryInc = false;
    try {
        const pushRes = await UserInventory.findOneAndUpdate(
            { user: userId, items: { $not: { $elemMatch: itemElemMatch } } },
            {
                $push: { items: newItem },
                $setOnInsert: { user: userId },
            },
            { upsert: true, new: true }
        );
        if (!pushRes) {
            needRetryInc = true;
        }
    } catch (error: unknown) {
        const rawCode = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
        if (rawCode !== 11000) throw error;
        needRetryInc = true;
    }

    if (needRetryInc) {
        await UserInventory.findOneAndUpdate(
            { user: userId, items: { $elemMatch: itemElemMatch } },
            {
                $inc: { 'items.$.quantity': qty },
                $set: { 'items.$.lastUpdated': now },
            },
            { new: true }
        );
    }
}
