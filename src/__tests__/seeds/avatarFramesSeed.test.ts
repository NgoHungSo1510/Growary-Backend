import mongoose from 'mongoose';
import { ALL_AVATAR_FRAMES, seedAvatarFrames } from '../../seeds/avatarFramesSeed';
import { MYSTERY_BOXES_DATA } from '../../seeds/seedMysteryBoxes';
import { DEFAULT_VIP_TIERS } from '../../utils/vipUtils';
import { pickLeastOwnedEventFrame } from '../../services/avatarFrameService';
import { createAvatarFrameSchema } from '../../validators/avatarFrameValidator';
import { AvatarFrame, MysteryBox, User } from '../../models';

jest.mock('../../models', () => ({
    AvatarFrame: {
        find: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    MysteryBox: {
        find: jest.fn(),
    },
    User: {
        countDocuments: jest.fn(),
        aggregate: jest.fn(),
    },
}));

const EXPECTED_VIP_FRAMES = [
    { tier: 0, frameId: 'frame_vip_0_lu_khach', name: 'Khung Lữ Khách', rarity: 'common', visualMode: 'solid', animationType: 'none', colors: ['#9E9E9E'], badgeIcon: '🚶', order: 701 },
    { tier: 1, frameId: 'frame_vip_1_thuong_nhan', name: 'Khung Thương Nhân', rarity: 'common', visualMode: 'solid', animationType: 'none', colors: ['#8D6E63'], badgeIcon: '💼', order: 702 },
    { tier: 2, frameId: 'frame_vip_2_thuong_nhan_giau', name: 'Khung Thương Nhân Giàu', rarity: 'common', visualMode: 'solid', animationType: 'none', colors: ['#795548'], badgeIcon: '💰', order: 703 },
    { tier: 3, frameId: 'frame_vip_3_hao_phu', name: 'Khung Hào Phú', rarity: 'rare', visualMode: 'split', animationType: 'none', colors: ['#78909C', '#CFD8DC'], badgeIcon: '🎩', order: 704 },
    { tier: 4, frameId: 'frame_vip_4_quy_toc', name: 'Khung Quý Tộc', rarity: 'rare', visualMode: 'split', animationType: 'none', colors: ['#90A4AE', '#ECEFF1'], badgeIcon: '🏅', order: 705 },
    { tier: 5, frameId: 'frame_vip_5_ba_tuoc', name: 'Khung Bá Tước', rarity: 'rare', visualMode: 'split', animationType: 'none', colors: ['#FFD54F', '#B45309'], badgeIcon: '🥉', order: 706 },
    { tier: 6, frameId: 'frame_vip_6_hau_tuoc', name: 'Khung Hầu Tước', rarity: 'epic', visualMode: 'themed', animationType: 'none', colors: ['#FFC107', '#FF8F00', '#FFF8E1'], badgeIcon: '🥈', order: 707 },
    { tier: 7, frameId: 'frame_vip_7_cong_tuoc', name: 'Khung Công Tước', rarity: 'epic', visualMode: 'themed', animationType: 'none', colors: ['#00BCD4', '#006064', '#E0F7FA'], badgeIcon: '🥇', order: 708 },
    { tier: 8, frameId: 'frame_vip_8_vuong_ton', name: 'Khung Vương Tôn', rarity: 'epic', visualMode: 'themed', animationType: 'none', colors: ['#26C6DA', '#1565C0', '#E1F5FE'], badgeIcon: '🌟', order: 709 },
    { tier: 9, frameId: 'frame_vip_9_lanh_chua', name: 'Khung Lãnh Chúa', rarity: 'legend', visualMode: 'animated', animationType: 'pulse', colors: ['#E91E63', '#880E4F', '#FCE4EC'], badgeIcon: '🏰', order: 710 },
    { tier: 10, frameId: 'frame_vip_10_hoang_than', name: 'Khung Hoàng Thân', rarity: 'legend', visualMode: 'animated', animationType: 'shimmer', colors: ['#AB47BC', '#4A148C', '#F3E5F5'], badgeIcon: '👑', order: 711 },
    { tier: 11, frameId: 'frame_vip_11_hoang_gia', name: 'Khung Hoàng Gia', rarity: 'legend', visualMode: 'animated', animationType: 'spin', colors: ['#F9A825', '#FF6F00', '#FFFDE7'], badgeIcon: '💎', order: 712 },
] as const;

describe('Avatar Frames Seed — 78 Frames & 12 VIP Merchant Rank Frames', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('contains 78 frames total including 12 vip frames matching all 12 DEFAULT_VIP_TIERS', () => {
        expect(ALL_AVATAR_FRAMES).toHaveLength(78);

        const vipFrames = ALL_AVATAR_FRAMES.filter((f) => f.sourcePool === 'vip');
        expect(vipFrames).toHaveLength(12);
        expect(DEFAULT_VIP_TIERS).toHaveLength(12);

        const frameIds = new Set(ALL_AVATAR_FRAMES.map((f) => f.frameId));
        expect(frameIds.size).toBe(78);

        const normalizedNames = new Set(ALL_AVATAR_FRAMES.map((f) => f.name.trim().toLowerCase()));
        expect(normalizedNames.size).toBe(78);

        for (const expected of EXPECTED_VIP_FRAMES) {
            const tierCfg = DEFAULT_VIP_TIERS[expected.tier];
            const frame = vipFrames.find((f) => f.frameId === expected.frameId);
            expect(frame).toBeDefined();
            expect(frame?.name).toBe(expected.name);
            expect(frame?.name).toBe(`Khung ${tierCfg.name}`);
            expect(frame?.rarity).toBe(expected.rarity);
            expect(frame?.visualMode).toBe(expected.visualMode);
            expect(frame?.animationType).toBe(expected.animationType);
            expect(frame?.colors).toEqual([...expected.colors]);
            expect(frame?.colors[0].toUpperCase()).toBe(tierCfg.color.toUpperCase());
            expect(frame?.badgeIcon).toBe(expected.badgeIcon);
            expect(frame?.badgeIcon).toBe(tierCfg.icon);
            expect(frame?.order).toBe(expected.order);
            expect(frame?.exclusiveBoxItemType).toBeUndefined();

            const parsed = createAvatarFrameSchema.safeParse({
                frameId: frame?.frameId,
                name: frame?.name,
                description: frame?.description,
                rarity: frame?.rarity,
                sourcePool: frame?.sourcePool,
                visualMode: frame?.visualMode,
                colors: frame?.colors,
                animationType: frame?.animationType,
                badgeIcon: frame?.badgeIcon,
                themeTag: frame?.themeTag,
                isActive: true,
                order: frame?.order,
            });
            expect(parsed.success).toBe(true);
        }
    });

    it('seedAvatarFrames() idempotently upserts 78 frames with 24 linked boxes and zero exclusiveBoxId on vip frames', async () => {
        const boxDocs = MYSTERY_BOXES_DATA.map((b) => ({
            _id: new mongoose.Types.ObjectId(),
            itemType: b.itemType,
        }));
        (MysteryBox.find as jest.Mock).mockReturnValue({
            lean: jest.fn().mockResolvedValue(boxDocs),
        });

        const dbStore = new Map<string, Record<string, unknown>>();
        (AvatarFrame.findOneAndUpdate as jest.Mock).mockImplementation(
            async (filter: { frameId: string }, update: { $set?: Record<string, unknown>; $unset?: Record<string, 1> }) => {
                const current = { ...(dbStore.get(filter.frameId) ?? { _id: new mongoose.Types.ObjectId() }) };
                if (update.$set) Object.assign(current, update.$set);
                if (update.$unset) {
                    for (const key of Object.keys(update.$unset)) delete current[key];
                }
                dbStore.set(filter.frameId, current);
                return current;
            }
        );

        const firstRun = await seedAvatarFrames();
        const secondRun = await seedAvatarFrames();

        expect(firstRun).toEqual({ totalUpserted: 78, linkedBoxes: 24 });
        expect(secondRun).toEqual({ totalUpserted: 78, linkedBoxes: 24 });
        expect(dbStore.size).toBe(78);

        const storedVipFrames = Array.from(dbStore.values()).filter((doc) => doc.sourcePool === 'vip');
        expect(storedVipFrames).toHaveLength(12);
        for (const vipDoc of storedVipFrames) {
            expect(vipDoc.exclusiveBoxId).toBeUndefined();
        }
    });

    it('VIP isolation guard: pickLeastOwnedEventFrame never returns a sourcePool "vip" frame even when vip frames have 0 owners', async () => {
        const seededDocs = ALL_AVATAR_FRAMES.map((spec) => ({
            _id: new mongoose.Types.ObjectId(),
            ...spec,
            isActive: true,
            exclusiveBoxId: null,
        }));

        const vipDocs = seededDocs.filter((d) => d.sourcePool === 'vip');
        expect(vipDocs).toHaveLength(12);

        // Simulate real Mongoose query filtering on the full catalog (chest + gacha + event + vip)
        (AvatarFrame.find as jest.Mock).mockImplementation(async (query: Record<string, unknown>) => {
            return seededDocs.filter((doc) => {
                if (query.sourcePool !== undefined && doc.sourcePool !== query.sourcePool) return false;
                if (query.isActive !== undefined && doc.isActive !== query.isActive) return false;
                const rarityCond = query.rarity as { $in?: string[] } | undefined;
                if (rarityCond?.$in && !rarityCond.$in.includes(doc.rarity)) return false;
                const frameIdCond = query.frameId as { $nin?: string[] } | undefined;
                if (frameIdCond?.$nin && frameIdCond.$nin.includes(doc.frameId)) return false;
                return true;
            });
        });

        // Give every event frame 50 owners while every vip frame has 0 owners
        const eventOwnershipRows = seededDocs
            .filter((d) => d.sourcePool === 'event')
            .map((d) => ({ _id: d.frameId, count: 50 }));

        (User.countDocuments as jest.Mock).mockResolvedValue(100);
        (User.aggregate as jest.Mock).mockResolvedValue(eventOwnershipRows);

        for (let i = 0; i < 20; i++) {
            const picked = await pickLeastOwnedEventFrame(['common', 'rare', 'epic', 'legend']);
            expect(picked).not.toBeNull();
            expect(picked?.sourcePool).toBe('event');
            expect(picked?.sourcePool).not.toBe('vip');
            expect(picked?.frameId).not.toMatch(/^frame_vip_/);
        }
    });
});
