import mongoose, { Types } from 'mongoose';
import dotenv from 'dotenv';
import { GachaItem, MysteryBox, Reward, SpecialItem, User } from '../models';
import type { GachaItemType } from '../shared/gacha';
import { GACHA_TIERS_LOW, type GachaSeedSpec } from './data/gachaTiersLow';
import { GACHA_TIERS_HIGH } from './data/gachaTiersHigh';

dotenv.config();

export type { GachaSeedSpec };

export const GACHA_WHEEL_SPECS: GachaSeedSpec[] = [
    ...GACHA_TIERS_LOW,
    ...GACHA_TIERS_HIGH,
];

interface ResolvedRef {
    _id: Types.ObjectId;
    imageUrl?: string;
}

/**
 * Idempotently seeds all 12 Gacha wheel tiers (10 items/tier = 120 items, each tier summing to 100%)
 * linked directly to existing MysteryBox, SpecialItem, and Shop Reward records in the database.
 *
 * @returns Number of upserted gacha wheel items
 */
export async function seedGachaWheel(): Promise<number> {
    const adminUser = await User.findOne({ role: 'admin' });
    if (!adminUser) {
        throw new Error('No admin user found. Please run main seed first.');
    }

    // Fetch all Rewards without filtering isActive so inactive shop items (e.g. Tai Nghe Bluetooth) resolve
    const [boxes, specialItems, rewards] = await Promise.all([
        MysteryBox.find(),
        SpecialItem.find(),
        Reward.find(),
    ]);

    const findBox = (itemType?: string, fallbackRarity?: string): ResolvedRef | undefined => {
        if (itemType) {
            const bySlug = boxes.find((b) => b.itemType === itemType);
            if (bySlug) return { _id: bySlug._id as Types.ObjectId, imageUrl: bySlug.imageUrl || undefined };
        }
        if (fallbackRarity) {
            const byRarity = boxes.find((b) => b.rarity === fallbackRarity);
            if (byRarity) return { _id: byRarity._id as Types.ObjectId, imageUrl: byRarity.imageUrl || undefined };
        }
        return boxes[0] ? { _id: boxes[0]._id as Types.ObjectId, imageUrl: boxes[0].imageUrl || undefined } : undefined;
    };

    const findSpecial = (type?: string, value?: number): ResolvedRef | undefined => {
        if (!type) return undefined;
        const match =
            specialItems.find((s) => s.type === type && (value === undefined || s.value === value)) ||
            specialItems.find((s) => s.type === type);
        return match ? { _id: match._id as Types.ObjectId, imageUrl: match.imageUrl || undefined } : undefined;
    };

    const findReward = (title?: string): ResolvedRef | undefined => {
        if (!title) return undefined;
        const target = title.trim().toLowerCase();
        const match = rewards.find((r) => r.title.trim().toLowerCase() === target);
        return match ? { _id: match._id as Types.ObjectId, imageUrl: match.imageUrl || undefined } : undefined;
    };

    let upserted = 0;
    const activeNamesByTier = new Map<number, string[]>();

    for (const spec of GACHA_WHEEL_SPECS) {
        let resolvedType: GachaItemType = spec.type;
        let rewardId: Types.ObjectId | undefined;
        let mysteryBoxId: Types.ObjectId | undefined;
        let specialItemId: Types.ObjectId | undefined;
        let imageUrl: string | undefined;
        let value = spec.value;

        if (spec.type === 'mystery_box') {
            const box = findBox(spec.boxItemType, spec.boxFallbackRarity);
            if (box) {
                mysteryBoxId = box._id;
                imageUrl = box.imageUrl;
            } else {
                resolvedType = 'coins';
                value = spec.tier * 50;
            }
        } else if (spec.type === 'special_item') {
            const sp = findSpecial(spec.specialType, spec.specialValue);
            if (sp) {
                specialItemId = sp._id;
                imageUrl = sp.imageUrl;
            } else {
                resolvedType = 'xp';
                value = spec.tier * 30;
            }
        } else if (spec.type === 'item') {
            const reward = findReward(spec.rewardTitle);
            if (reward) {
                rewardId = reward._id;
                imageUrl = reward.imageUrl;
            } else {
                resolvedType = 'coins';
                value = spec.tier * 100;
            }
        }

        const setFields: Record<string, unknown> = {
            name: spec.name,
            description: spec.description,
            type: resolvedType,
            quantity: spec.quantity ?? 1,
            rewardForm: resolvedType === 'special_item' ? spec.rewardForm ?? 'full' : 'full',
            rarity: spec.rarity,
            probability: spec.probability,
            tier: spec.tier,
            isTierKey: Boolean(spec.isTierKey),
            isActive: true,
            createdBy: adminUser._id,
        };
        const unsetFields: Record<string, 1> = {};

        if (value !== undefined) setFields.value = value;
        else unsetFields.value = 1;

        if (rewardId) setFields.rewardId = rewardId;
        else unsetFields.rewardId = 1;

        if (mysteryBoxId) setFields.mysteryBoxId = mysteryBoxId;
        else unsetFields.mysteryBoxId = 1;

        if (specialItemId) setFields.specialItemId = specialItemId;
        else unsetFields.specialItemId = 1;

        if (imageUrl) setFields.imageUrl = imageUrl;
        else unsetFields.imageUrl = 1;

        if (spec.rewardFrameId) setFields.rewardFrameId = spec.rewardFrameId;
        else unsetFields.rewardFrameId = 1;

        const updateQuery: Record<string, unknown> = { $set: setFields };
        if (Object.keys(unsetFields).length > 0) {
            updateQuery.$unset = unsetFields;
        }

        await GachaItem.findOneAndUpdate(
            { tier: spec.tier, name: spec.name },
            updateQuery,
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );

        const list = activeNamesByTier.get(spec.tier) ?? [];
        list.push(spec.name);
        activeNamesByTier.set(spec.tier, list);
        upserted++;
    }

    for (const [tier, names] of activeNamesByTier.entries()) {
        await GachaItem.deleteMany({ tier, name: { $nin: names } });
    }
    await GachaItem.deleteMany({ $or: [{ tier: { $lt: 1 } }, { tier: { $gt: 12 } }] });

    return upserted;
}

if (require.main === module) {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
        console.error('❌ MONGODB_URI is not defined in .env');
        process.exit(1);
    }
    mongoose
        .connect(uri)
        .then(async () => {
            const count = await seedGachaWheel();
            console.log(`✅ Successfully seeded ${count} Gacha Items across 12 tiers!`);
        })
        .catch((err) => {
            console.error('❌ Error seeding gacha data:', err);
            process.exitCode = 1;
        })
        .finally(async () => {
            await mongoose.disconnect();
        });
}
