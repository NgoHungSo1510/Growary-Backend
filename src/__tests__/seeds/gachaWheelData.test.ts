import mongoose, { Types } from 'mongoose';
import { GACHA_TIERS_LOW } from '../../seeds/data/gachaTiersLow';
import { GACHA_TIERS_HIGH } from '../../seeds/data/gachaTiersHigh';
import { GACHA_AVATAR_FRAMES } from '../../seeds/data/avatarFramesGacha';
import { GACHA_WHEEL_SPECS, seedGachaWheel, type GachaSeedSpec } from '../../seeds/seed_gacha';
import { BASE_SPECIAL_ITEMS, SHOP_FRAGMENT_SPECIAL_ITEMS } from '../../seeds/seedEconomyItems';
import { MYSTERY_BOXES_DATA } from '../../seeds/seedMysteryBoxes';
import { createGachaItemSchema } from '../../validators/gachaValidator';
import { GachaItem, MysteryBox, Reward, SpecialItem, User } from '../../models';

const EXPECTED_SHOP_REWARD_TITLES = [
    'Sticker Gấu Bông',
    'Voucher Trà Sữa 30k',
    'Sổ Tay Premium',
    'Áo Thun Growary',
    'Tai Nghe Bluetooth',
];

function groupByTier(specs: GachaSeedSpec[]): Map<number, GachaSeedSpec[]> {
    const map = new Map<number, GachaSeedSpec[]>();
    for (const spec of specs) {
        const list = map.get(spec.tier) ?? [];
        list.push(spec);
        map.set(spec.tier, list);
    }
    return map;
}

describe('Gacha 12-Tier 120-Item Wheel Seed Data', () => {
    it('contains exactly 12 tiers with 10 items each (120 items total)', () => {
        expect(GACHA_TIERS_LOW).toHaveLength(60);
        expect(GACHA_TIERS_HIGH).toHaveLength(60);
        expect(GACHA_WHEEL_SPECS).toHaveLength(120);

        const byTier = groupByTier(GACHA_WHEEL_SPECS);
        expect(byTier.size).toBe(12);

        for (let tier = 1; tier <= 12; tier++) {
            const tierItems = byTier.get(tier) ?? [];
            expect(tierItems).toHaveLength(10);
        }
    });

    it('every tier probability sum equals exactly 100 and matches rarity distribution', () => {
        const byTier = groupByTier(GACHA_WHEEL_SPECS);

        for (let tier = 1; tier <= 12; tier++) {
            const tierItems = byTier.get(tier) ?? [];
            const totalProb = tierItems.reduce((sum, item) => sum + item.probability, 0);
            expect(totalProb).toBe(100);

            const normal = tierItems.filter((i) => i.rarity === 'normal');
            const rare = tierItems.filter((i) => i.rarity === 'rare');
            const epic = tierItems.filter((i) => i.rarity === 'epic');
            const legend = tierItems.filter((i) => i.rarity === 'legend');

            if (tier <= 11) {
                expect(normal).toHaveLength(4);
                expect(rare).toHaveLength(3);
                expect(epic).toHaveLength(2);
                expect(legend).toHaveLength(1);
                expect(normal.reduce((s, i) => s + i.probability, 0)).toBe(55);
                expect(rare.reduce((s, i) => s + i.probability, 0)).toBe(27);
                expect(epic.reduce((s, i) => s + i.probability, 0)).toBe(15);
                expect(legend.reduce((s, i) => s + i.probability, 0)).toBe(3);
            } else {
                expect(normal).toHaveLength(3);
                expect(rare).toHaveLength(3);
                expect(epic).toHaveLength(2);
                expect(legend).toHaveLength(2);
                expect(normal.reduce((s, i) => s + i.probability, 0)).toBe(46);
                expect(rare.reduce((s, i) => s + i.probability, 0)).toBe(28);
                expect(epic.reduce((s, i) => s + i.probability, 0)).toBe(18);
                expect(legend.reduce((s, i) => s + i.probability, 0)).toBe(8);
            }
        }
    });

    it('tiers 1..11 each have exactly 1 isTierKey=true item (rarity=legend), and tier 12 has 0 isTierKey items', () => {
        const byTier = groupByTier(GACHA_WHEEL_SPECS);

        for (let tier = 1; tier <= 11; tier++) {
            const tierItems = byTier.get(tier) ?? [];
            const keys = tierItems.filter((item) => item.isTierKey === true);
            expect(keys).toHaveLength(1);
            expect(keys[0].rarity).toBe('legend');
        }

        const tier12Items = byTier.get(12) ?? [];
        const tier12Keys = tier12Items.filter((item) => item.isTierKey === true);
        expect(tier12Keys).toHaveLength(0);
    });

    it('attaches valid gacha-pool rewardFrameId to milestone Tiers 3, 6, 9 (isTierKey) and Tier 12 Apex', () => {
        const gachaFrameMap = new Map(GACHA_AVATAR_FRAMES.map((f) => [f.frameId, f]));
        const byTier = groupByTier(GACHA_WHEEL_SPECS);

        for (const tier of [3, 6, 9]) {
            const keySlot = (byTier.get(tier) ?? []).find((item) => item.isTierKey === true);
            expect(keySlot?.rewardFrameId).toBeTruthy();
            const frame = gachaFrameMap.get(keySlot!.rewardFrameId!);
            expect(frame).toBeDefined();
            expect(frame?.sourcePool).toBe('gacha');
        }

        expect((byTier.get(3) ?? []).find((i) => i.isTierKey)?.rewardFrameId).toBe('frame_gacha_3_spark');
        expect((byTier.get(6) ?? []).find((i) => i.isTierKey)?.rewardFrameId).toBe('frame_gacha_6_twin');
        expect((byTier.get(9) ?? []).find((i) => i.isTierKey)?.rewardFrameId).toBe('frame_gacha_9_astral');

        const tier12FrameSlots = (byTier.get(12) ?? []).filter((item) => Boolean(item.rewardFrameId));
        expect(tier12FrameSlots).toHaveLength(1);
        expect(tier12FrameSlots[0].rarity).toBe('legend');
        expect(tier12FrameSlots[0].isTierKey).toBeFalsy();
        const apexFrame = gachaFrameMap.get(tier12FrameSlots[0].rewardFrameId!);
        expect(apexFrame).toBeDefined();
        expect(apexFrame?.sourcePool).toBe('gacha');
        expect(apexFrame?.rarity).toBe('legend');
    });

    it('covers all 24 MysteryBox itemTypes from seedMysteryBoxes, all 26 SpecialItem (type/value) pairs from seedEconomyItems, and shop Rewards', () => {
        const referencedBoxTypes = new Set(
            GACHA_WHEEL_SPECS.filter((i) => i.type === 'mystery_box').map((i) => i.boxItemType)
        );
        for (const box of MYSTERY_BOXES_DATA) {
            expect(referencedBoxTypes.has(box.itemType)).toBe(true);
        }
        expect(referencedBoxTypes.size).toBe(24);

        const allSpecialItems = [...BASE_SPECIAL_ITEMS, ...SHOP_FRAGMENT_SPECIAL_ITEMS];
        expect(allSpecialItems).toHaveLength(26);

        const referencedSpecialPairs = new Set(
            GACHA_WHEEL_SPECS.filter((i) => i.type === 'special_item').map(
                (i) => `${i.specialType}:${i.specialValue ?? ''}`
            )
        );
        for (const sp of allSpecialItems) {
            const key = `${sp.type}:${sp.value ?? ''}`;
            expect(referencedSpecialPairs.has(key)).toBe(true);
        }

        const referencedRewardTitles = new Set(
            GACHA_WHEEL_SPECS.filter((i) => i.type === 'item').map((i) => i.rewardTitle)
        );
        for (const title of EXPECTED_SHOP_REWARD_TITLES) {
            expect(referencedRewardTitles.has(title)).toBe(true);
        }
        expect(referencedRewardTitles.size).toBe(5);
    });

    it('all item names within each tier are unique and every spec conforms to createGachaItemSchema constraints', () => {
        const fakeId = new mongoose.Types.ObjectId().toString();
        const byTier = groupByTier(GACHA_WHEEL_SPECS);

        for (let tier = 1; tier <= 12; tier++) {
            const tierItems = byTier.get(tier) ?? [];
            const names = new Set(tierItems.map((i) => i.name.trim().toLowerCase()));
            expect(names.size).toBe(tierItems.length);
        }

        for (const spec of GACHA_WHEEL_SPECS) {
            const payload = {
                name: spec.name,
                description: spec.description,
                type: spec.type,
                value: spec.value,
                quantity: spec.quantity,
                rewardId: spec.type === 'item' ? fakeId : undefined,
                mysteryBoxId: spec.type === 'mystery_box' ? fakeId : undefined,
                specialItemId: spec.type === 'special_item' ? fakeId : undefined,
                rewardForm: spec.type === 'special_item' ? spec.rewardForm : undefined,
                rarity: spec.rarity,
                probability: spec.probability,
                tier: spec.tier,
                isTierKey: spec.isTierKey,
                rewardFrameId: spec.rewardFrameId,
            };

            const parsed = createGachaItemSchema.safeParse(payload);
            if (!parsed.success) {
                throw new Error(
                    `Spec failed validation [Tier ${spec.tier} - ${spec.name}]: ${JSON.stringify(
                        parsed.error.format()
                    )}`
                );
            }
            expect(parsed.success).toBe(true);
        }
    });

    it('seedGachaWheel resolves all 24 boxes, 26 special items, and 5 rewards (including inactive) without fallback', async () => {
        const adminId = new Types.ObjectId();
        const mockBoxes = MYSTERY_BOXES_DATA.map((b) => ({
            _id: new Types.ObjectId(),
            itemType: b.itemType,
            rarity: b.rarity,
            imageUrl: '',
        }));
        const mockSpecials = [...BASE_SPECIAL_ITEMS, ...SHOP_FRAGMENT_SPECIAL_ITEMS].map((s) => ({
            _id: new Types.ObjectId(),
            type: s.type,
            value: s.value,
            imageUrl: s.imageUrl,
        }));
        const mockRewards = EXPECTED_SHOP_REWARD_TITLES.map((title) => ({
            _id: new Types.ObjectId(),
            title,
            imageUrl: '',
            isActive: title !== 'Tai Nghe Bluetooth',
        }));

        jest.spyOn(User, 'findOne').mockResolvedValue({ _id: adminId } as never);
        const boxFindSpy = jest.spyOn(MysteryBox, 'find').mockResolvedValue(mockBoxes as never);
        const spFindSpy = jest.spyOn(SpecialItem, 'find').mockResolvedValue(mockSpecials as never);
        const rewardFindSpy = jest.spyOn(Reward, 'find').mockResolvedValue(mockRewards as never);
        const upsertSpy = jest.spyOn(GachaItem, 'findOneAndUpdate').mockResolvedValue({} as never);
        const deleteSpy = jest.spyOn(GachaItem, 'deleteMany').mockResolvedValue({ deletedCount: 0 } as never);

        try {
            const count = await seedGachaWheel();
            expect(count).toBe(120);
            expect(boxFindSpy).toHaveBeenCalledWith();
            expect(spFindSpy).toHaveBeenCalledWith();
            expect(rewardFindSpy).toHaveBeenCalledWith();
            expect(upsertSpy).toHaveBeenCalledTimes(120);

            const updateQueries = upsertSpy.mock.calls.map(
                (call) => call[1] as { $set: Record<string, unknown>; $unset?: Record<string, unknown> }
            );
            const payloads = updateQueries.map((q) => q.$set);
            const keyItems = payloads.filter((p) => p.isTierKey === true);
            expect(keyItems).toHaveLength(11);

            const frameLinkedQueries = updateQueries.filter(
                (q) => typeof q.$set.rewardFrameId === 'string' && q.$set.rewardFrameId.length > 0
            );
            expect(frameLinkedQueries).toHaveLength(4);
            expect(frameLinkedQueries.map((q) => [q.$set.tier, q.$set.rewardFrameId])).toEqual([
                [3, 'frame_gacha_3_spark'],
                [6, 'frame_gacha_6_twin'],
                [9, 'frame_gacha_9_astral'],
                [12, 'frame_gacha_12_apex'],
            ]);
            for (const q of frameLinkedQueries) {
                expect(q.$unset?.rewardFrameId).toBeUndefined();
            }

            const nonFrameQueries = updateQueries.filter((q) => q.$set.rewardFrameId === undefined);
            expect(nonFrameQueries).toHaveLength(116);
            for (const q of nonFrameQueries) {
                expect(q.$unset?.rewardFrameId).toBe(1);
            }

            const resolvedRewardCount = payloads.filter((p) => p.type === 'item' && p.rewardId).length;
            expect(resolvedRewardCount).toBe(5);

            const resolvedBoxCount = payloads.filter((p) => p.type === 'mystery_box' && p.mysteryBoxId).length;
            expect(resolvedBoxCount).toBe(25);

            const expectedSpecialCount = GACHA_WHEEL_SPECS.filter((s) => s.type === 'special_item').length;
            const resolvedSpecialCount = payloads.filter((p) => p.type === 'special_item' && p.specialItemId).length;
            expect(resolvedSpecialCount).toBe(expectedSpecialCount);

            expect(deleteSpy).toHaveBeenCalledWith({ $or: [{ tier: { $lt: 1 } }, { tier: { $gt: 12 } }] });
        } finally {
            jest.restoreAllMocks();
        }
    });
});
