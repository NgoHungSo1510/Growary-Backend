import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { AvatarFrame, MysteryBox } from '../models';
import { CHEST_AVATAR_FRAMES, type AvatarFrameSeedSpec } from './data/avatarFramesChest';
import { GACHA_AVATAR_FRAMES } from './data/avatarFramesGacha';
import { EVENT_AVATAR_FRAMES } from './data/avatarFramesEvent';
import { VIP_AVATAR_FRAMES } from './data/avatarFramesVip';

dotenv.config();

/** Full 78-frame AvatarFrame catalog across chest (24), gacha (12), event (30), and vip (12) pools. */
export const ALL_AVATAR_FRAMES: AvatarFrameSeedSpec[] = [
    ...CHEST_AVATAR_FRAMES,
    ...GACHA_AVATAR_FRAMES,
    ...EVENT_AVATAR_FRAMES,
    ...VIP_AVATAR_FRAMES,
];

export interface AvatarFrameSeedReport {
    totalUpserted: number;
    linkedBoxes: number;
}

/**
 * Idempotently seeds the 78-frame AvatarFrame catalog across chest, gacha, event, and vip pools.
 * Preserves the sparse unique index on exclusiveBoxId by using $unset when no box is linked.
 */
export async function seedAvatarFrames(): Promise<AvatarFrameSeedReport> {
    const boxes = await MysteryBox.find({}, { _id: 1, itemType: 1 }).lean();
    const boxIdByItemType = new Map<string, mongoose.Types.ObjectId>();
    for (const box of boxes) {
        if (box.itemType) {
            boxIdByItemType.set(box.itemType, box._id as mongoose.Types.ObjectId);
        }
    }

    let totalUpserted = 0;
    let linkedBoxes = 0;

    for (const spec of ALL_AVATAR_FRAMES) {
        const setFields: Record<string, unknown> = {
            frameId: spec.frameId,
            name: spec.name,
            description: spec.description,
            rarity: spec.rarity,
            sourcePool: spec.sourcePool,
            visualMode: spec.visualMode,
            colors: spec.colors,
            animationType: spec.animationType,
            isActive: true,
            order: spec.order,
        };
        const unsetFields: Record<string, 1> = {};

        if (spec.badgeIcon) setFields.badgeIcon = spec.badgeIcon;
        else unsetFields.badgeIcon = 1;

        if (spec.themeTag) setFields.themeTag = spec.themeTag;
        else unsetFields.themeTag = 1;

        const resolvedBoxId =
            spec.sourcePool === 'chest' && spec.exclusiveBoxItemType
                ? boxIdByItemType.get(spec.exclusiveBoxItemType)
                : undefined;

        if (resolvedBoxId) {
            setFields.exclusiveBoxId = resolvedBoxId;
            linkedBoxes++;
        } else {
            unsetFields.exclusiveBoxId = 1;
        }

        const updateQuery: Record<string, unknown> = { $set: setFields };
        if (Object.keys(unsetFields).length > 0) {
            updateQuery.$unset = unsetFields;
        }

        await AvatarFrame.findOneAndUpdate(
            { frameId: spec.frameId },
            updateQuery,
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
        totalUpserted++;
    }

    return { totalUpserted, linkedBoxes };
}

if (require.main === module) {
    const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/growary';
    mongoose
        .connect(uri)
        .then(async () => {
            const report = await seedAvatarFrames();
            console.log(
                `✅ AvatarFrames seeded: ${report.totalUpserted} frames (linked MysteryBoxes: ${report.linkedBoxes})`
            );
        })
        .catch((err) => {
            console.error('❌ Failed to seed AvatarFrames:', err);
            process.exitCode = 1;
        })
        .finally(async () => {
            await mongoose.disconnect();
        });
}
