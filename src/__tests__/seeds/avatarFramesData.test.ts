import mongoose from 'mongoose';
import { createAvatarFrameSchema } from '../../validators/avatarFrameValidator';
import { MYSTERY_BOXES_DATA } from '../../seeds/seedMysteryBoxes';
import { CHEST_AVATAR_FRAMES } from '../../seeds/data/avatarFramesChest';
import { GACHA_AVATAR_FRAMES } from '../../seeds/data/avatarFramesGacha';
import { EVENT_AVATAR_FRAMES } from '../../seeds/data/avatarFramesEvent';
import { VIP_AVATAR_FRAMES } from '../../seeds/data/avatarFramesVip';
import { ALL_AVATAR_FRAMES, seedAvatarFrames } from '../../seeds/avatarFramesSeed';
import { AvatarFrame, MysteryBox } from '../../models';

jest.mock('../../models', () => ({
    AvatarFrame: {
        findOneAndUpdate: jest.fn(),
    },
    MysteryBox: {
        find: jest.fn(),
    },
    User: {
        findOne: jest.fn(),
    },
}));

describe('Avatar Frames Catalog Seed Data (78 frames across 4 pools)', () => {
    it('contains 78 frames split cleanly into 24 chest + 12 gacha + 30 event + 12 vip with zero overlap', () => {
        expect(CHEST_AVATAR_FRAMES).toHaveLength(24);
        expect(GACHA_AVATAR_FRAMES).toHaveLength(12);
        expect(EVENT_AVATAR_FRAMES).toHaveLength(30);
        expect(VIP_AVATAR_FRAMES).toHaveLength(12);
        expect(ALL_AVATAR_FRAMES.length).toBeGreaterThanOrEqual(78);
        expect(ALL_AVATAR_FRAMES).toHaveLength(78);

        expect(CHEST_AVATAR_FRAMES.every((f) => f.sourcePool === 'chest')).toBe(true);
        expect(GACHA_AVATAR_FRAMES.every((f) => f.sourcePool === 'gacha')).toBe(true);
        expect(EVENT_AVATAR_FRAMES.every((f) => f.sourcePool === 'event')).toBe(true);
        expect(VIP_AVATAR_FRAMES.every((f) => f.sourcePool === 'vip')).toBe(true);

        const frameIds = new Set(ALL_AVATAR_FRAMES.map((f) => f.frameId));
        expect(frameIds.size).toBe(ALL_AVATAR_FRAMES.length);

        const normalizedNames = new Set(ALL_AVATAR_FRAMES.map((f) => f.name.trim().toLowerCase()));
        expect(normalizedNames.size).toBe(ALL_AVATAR_FRAMES.length);
    });

    it('matches exact rarity distribution in every pool', () => {
        const countByRarity = (items: typeof ALL_AVATAR_FRAMES) => ({
            common: items.filter((f) => f.rarity === 'common').length,
            rare: items.filter((f) => f.rarity === 'rare').length,
            epic: items.filter((f) => f.rarity === 'epic').length,
            legend: items.filter((f) => f.rarity === 'legend').length,
        });

        expect(countByRarity(CHEST_AVATAR_FRAMES)).toEqual({ common: 5, rare: 6, epic: 9, legend: 4 });
        expect(countByRarity(GACHA_AVATAR_FRAMES)).toEqual({ common: 3, rare: 3, epic: 3, legend: 3 });
        expect(countByRarity(EVENT_AVATAR_FRAMES)).toEqual({ common: 8, rare: 8, epic: 8, legend: 6 });
        expect(countByRarity(VIP_AVATAR_FRAMES)).toEqual({ common: 3, rare: 3, epic: 3, legend: 3 });
    });

    it('maps all 24 chest frames 1-to-1 to every MysteryBox itemType with exact rarity tiers', () => {
        const chestBoxTypes = CHEST_AVATAR_FRAMES.map((f) => f.exclusiveBoxItemType);
        expect(chestBoxTypes.every((t) => typeof t === 'string' && t.length > 0)).toBe(true);
        expect(new Set(chestBoxTypes).size).toBe(24);

        const expectedBoxTypes = new Set(MYSTERY_BOXES_DATA.map((b) => b.itemType));
        expect(new Set(chestBoxTypes)).toEqual(expectedBoxTypes);

        const rarityOfBox = new Map(CHEST_AVATAR_FRAMES.map((f) => [f.exclusiveBoxItemType, f.rarity]));
        const commonBoxes = ['box_common_1', 'box_common_2', 'box_common_3', 'box_common_4', 'box_season_1_common'];
        const rareBoxes = ['box_common_5', 'box_rare_1', 'box_rare_2', 'box_rare_3', 'box_rare_4', 'box_season_1_rare'];
        const epicBoxes = ['box_rare_5', 'box_rare_6', 'box_epic_1', 'box_epic_2', 'box_epic_3', 'box_epic_4', 'box_epic_5', 'box_epic_6', 'box_season_1_epic'];
        const legendBoxes = ['box_legendary_1', 'box_legendary_2', 'box_legendary_3', 'box_season_1_legendary'];

        for (const box of commonBoxes) expect(rarityOfBox.get(box)).toBe('common');
        for (const box of rareBoxes) expect(rarityOfBox.get(box)).toBe('rare');
        for (const box of epicBoxes) expect(rarityOfBox.get(box)).toBe('epic');
        for (const box of legendBoxes) expect(rarityOfBox.get(box)).toBe('legend');

        for (const nonChest of [...GACHA_AVATAR_FRAMES, ...EVENT_AVATAR_FRAMES, ...VIP_AVATAR_FRAMES]) {
            expect(nonChest.exclusiveBoxItemType).toBeUndefined();
        }
    });

    it('enforces visual mode, colors, animationType, naming rules, and Zod createAvatarFrameSchema for all 78 frames', () => {
        const hexRegex = /^#[0-9A-Fa-f]{6}$/;

        for (const frame of ALL_AVATAR_FRAMES) {
            expect(frame.name.trim().length).toBeGreaterThanOrEqual(4);
            expect(frame.name).not.toMatch(/^(khung|frame)\s*\d*$/i);
            expect(frame.name).not.toMatch(/khung\s+(common|rare|epic|legend)/i);
            expect(frame.description.trim().length).toBeGreaterThanOrEqual(6);

            for (const color of frame.colors) {
                expect(color).toMatch(hexRegex);
            }

            if (frame.rarity === 'common') {
                expect(frame.visualMode).toBe('solid');
                expect(frame.colors).toHaveLength(1);
                expect(frame.animationType).toBe('none');
            } else if (frame.rarity === 'rare') {
                expect(frame.visualMode).toBe('split');
                expect(frame.colors).toHaveLength(2);
                expect(frame.colors[0].toUpperCase()).not.toBe(frame.colors[1].toUpperCase());
                expect(frame.animationType).toBe('none');
            } else if (frame.rarity === 'epic') {
                expect(frame.visualMode).toBe('themed');
                expect(frame.colors.length).toBeGreaterThanOrEqual(3);
                expect(frame.colors.length).toBeLessThanOrEqual(4);
                expect(frame.animationType).toBe('none');
                expect(frame.themeTag?.trim().length).toBeGreaterThan(0);
                expect(frame.badgeIcon?.trim().length).toBeGreaterThan(0);
            } else if (frame.rarity === 'legend') {
                expect(frame.visualMode).toBe('animated');
                expect(frame.colors.length).toBeGreaterThanOrEqual(3);
                expect(frame.colors.length).toBeLessThanOrEqual(4);
                expect(['spin', 'pulse', 'shimmer']).toContain(frame.animationType);
                expect(frame.badgeIcon?.trim().length).toBeGreaterThan(0);
            }

            const parsed = createAvatarFrameSchema.safeParse({
                frameId: frame.frameId,
                name: frame.name,
                description: frame.description,
                rarity: frame.rarity,
                sourcePool: frame.sourcePool,
                visualMode: frame.visualMode,
                colors: frame.colors,
                animationType: frame.animationType,
                badgeIcon: frame.badgeIcon,
                themeTag: frame.themeTag,
                isActive: true,
                order: frame.order,
            });
            expect(parsed.success).toBe(true);
        }
    });
});

describe('seedAvatarFrames() sparse exclusiveBoxId handling', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('sets exclusiveBoxId only when MysteryBox resolves for chest frames and unsets it otherwise (never null)', async () => {
        const box1Id = new mongoose.Types.ObjectId();
        const box2Id = new mongoose.Types.ObjectId();
        (MysteryBox.find as jest.Mock).mockReturnValue({
            lean: jest.fn().mockResolvedValue([
                { _id: box1Id, itemType: 'box_common_1' },
                { _id: box2Id, itemType: 'box_legendary_3' },
            ]),
        });
        (AvatarFrame.findOneAndUpdate as jest.Mock).mockResolvedValue({});

        const report = await seedAvatarFrames();

        expect(report.totalUpserted).toBe(78);
        expect(report.linkedBoxes).toBe(2);
        expect(AvatarFrame.findOneAndUpdate).toHaveBeenCalledTimes(78);

        const calls = (AvatarFrame.findOneAndUpdate as jest.Mock).mock.calls;
        for (const [, updateDoc] of calls) {
            const setFields = updateDoc.$set as Record<string, unknown>;
            const unsetFields = (updateDoc.$unset ?? {}) as Record<string, unknown>;

            expect(setFields.exclusiveBoxId).not.toBeNull();
            if (setFields.exclusiveBoxId !== undefined) {
                expect(setFields.sourcePool).toBe('chest');
                expect(unsetFields.exclusiveBoxId).toBeUndefined();
            } else {
                expect(unsetFields.exclusiveBoxId).toBe(1);
            }
        }
    });
});
