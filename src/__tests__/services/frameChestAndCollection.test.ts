import mongoose, { Types } from 'mongoose';
import type { Response } from 'express';

jest.mock('../../models', () => ({
    AvatarFrame: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        updateOne: jest.fn(),
        updateMany: jest.fn(),
    },
    MysteryBox: {
        findById: jest.fn(),
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn(),
    },
    SpecialItem: {
        find: jest.fn(),
        findById: jest.fn(),
    },
    User: {
        findById: jest.fn(),
        findOne: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findOneAndUpdate: jest.fn(),
        countDocuments: jest.fn(),
        aggregate: jest.fn(),
    },
    UserInventory: {
        findOne: jest.fn(),
    },
    SystemConfig: {
        findOne: jest.fn(),
    },
    BossEvent: {
        find: jest.fn(),
        countDocuments: jest.fn(),
        updateMany: jest.fn(),
    },
    BossRecord: {
        findOne: jest.fn(),
    },
    BossCollection: {
        find: jest.fn(),
        findById: jest.fn(),
        create: jest.fn(),
        findByIdAndUpdate: jest.fn(),
    },
    UserBossCollection: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
}));

jest.mock('../../models/SpecialItem', () => ({
    __esModule: true,
    default: {
        find: jest.fn(),
    },
}));

jest.mock('../../models/BossEvent', () => ({
    BossEvent: {
        find: jest.fn(),
        findOne: jest.fn(),
    },
}));

jest.mock('../../models/BossRecord', () => ({
    BossRecord: {
        findOne: jest.fn(),
    },
}));

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn().mockResolvedValue({ coins: 0, gachaTickets: 0, items: [], levelUps: [] }),
}));

jest.mock('../../services/rewardNotificationService', () => ({
    notifyRewardReceived: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/seasonPassHooks', () => ({
    onMysteryBoxOpened: jest.fn().mockResolvedValue(undefined),
}));

import SpecialItemDefault from '../../models/SpecialItem';
import {
    AvatarFrame,
    BossCollection,
    MysteryBox,
    SystemConfig,
    User,
    UserBossCollection,
    UserInventory,
} from '../../models';
import { openMysteryBox } from '../../services/warehouseService';
import { claimCollectionReward } from '../../controllers/eventController';
import { syncMysteryBoxExclusiveFrame } from '../../services/avatarFrameService';
import * as bossAdminService from '../../services/bossAdminService';
import { createMysteryBoxSchema, updateMysteryBoxSchema } from '../../validators/warehouseValidator';
import {
    assignBossCharactersSchema,
    createBossCollectionSchema,
    updateBossCollectionSchema,
} from '../../validators/avatarFrameValidator';
import { seedMysteryBoxes, MYSTERY_BOXES_DATA } from '../../seeds/seedMysteryBoxes';
import { CHEST_AVATAR_FRAMES } from '../../seeds/data/avatarFramesChest';
import { processLevelUp } from '../../services/levelService';
import { notifyRewardReceived } from '../../services/rewardNotificationService';
import { onMysteryBoxOpened } from '../../services/seasonPassHooks';
import type { AuthRequest } from '../../middleware/auth';

const makeRes = () => {
    const res = {
        statusCode: 200,
        body: undefined as unknown,
        status: jest.fn().mockImplementation((code: number) => {
            res.statusCode = code;
            return res;
        }),
        json: jest.fn().mockImplementation((payload: unknown) => {
            res.body = payload;
            return res;
        }),
    };
    return res as unknown as Response & { statusCode: number; body: Record<string, unknown> };
};

describe('V3.3 Task 5: Chest 1-1 FrameDrop, Boss Collection Frame & Exclusive Invariant', () => {
    const userId = new Types.ObjectId().toString();
    const boxId = new Types.ObjectId().toString();
    const otherBoxId = new Types.ObjectId().toString();
    const collectionId = new Types.ObjectId().toString();

    beforeEach(() => {
        jest.resetAllMocks();
        jest.restoreAllMocks();
        (processLevelUp as jest.Mock).mockResolvedValue({ coins: 0, gachaTickets: 0, items: [], levelUps: [] });
        (notifyRewardReceived as jest.Mock).mockResolvedValue(undefined);
        (onMysteryBoxOpened as jest.Mock).mockResolvedValue(undefined);
        (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
        (User.countDocuments as jest.Mock).mockResolvedValue(5);
        (User.aggregate as jest.Mock).mockResolvedValue([]);
    });

    describe('1. openMysteryBox — chest frameDrop & duplicate conversion without double payout', () => {
        it('grants new chest frame, populates frameReward, and suppresses 50-coin fallback', async () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.01);

            const inventoryDoc = {
                user: new Types.ObjectId(userId),
                items: [
                    {
                        itemType: 'mystery_box',
                        mysteryBox: new Types.ObjectId(boxId),
                        quantity: 2,
                        lastUpdated: new Date(),
                    },
                ],
                save: jest.fn().mockResolvedValue(true),
            };
            (UserInventory.findOne as jest.Mock).mockResolvedValue(inventoryDoc);

            const boxDoc = {
                _id: new Types.ObjectId(boxId),
                name: 'Rương Tân Thủ',
                rarity: 'common',
                bonusDropChance: 0,
                isActive: true,
                rewards: [],
                frameDrop: { frameId: 'frame_chest_tan_thu', dropChance: 8 },
            };
            (MysteryBox.findById as jest.Mock).mockReturnValue({
                populate: jest.fn().mockResolvedValue(boxDoc),
            });

            (AvatarFrame.findOne as jest.Mock).mockResolvedValue({
                _id: new Types.ObjectId(),
                frameId: 'frame_chest_tan_thu',
                name: 'Sắc Ngọc Bích',
                description: 'Khung Rương Tân Thủ',
                rarity: 'common',
                sourcePool: 'chest',
                visualMode: 'solid',
                colors: ['#10B981'],
                animationType: 'none',
                isActive: true,
                order: 1,
            });
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue({
                _id: userId,
                unlockedAvatarFrames: ['frame_chest_tan_thu'],
            });

            const result = await openMysteryBox(userId, boxId);

            expect(result.success).toBe(true);
            expect(result.frameReward).toBeTruthy();
            expect(result.frameReward?.frameId).toBe('frame_chest_tan_thu');
            expect(result.duplicateConversion ?? null).toBeNull();
            expect(result.rewards?.some((r) => r.type === 'avatar_frame')).toBe(true);
            expect(result.rewards?.some((r) => r.name.includes('50 Xu May Mắn'))).toBe(false);
            expect(User.findByIdAndUpdate).not.toHaveBeenCalled();
        });

        it('converts duplicate chest frame once inside grantAvatarFrameToUser without double-crediting User', async () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.05);

            const inventoryDoc = {
                user: new Types.ObjectId(userId),
                items: [
                    {
                        itemType: 'mystery_box',
                        mysteryBox: new Types.ObjectId(boxId),
                        quantity: 1,
                        lastUpdated: new Date(),
                    },
                ],
                save: jest.fn().mockResolvedValue(true),
            };
            (UserInventory.findOne as jest.Mock).mockResolvedValue(inventoryDoc);

            const boxDoc = {
                _id: new Types.ObjectId(boxId),
                name: 'Rương Báu Hoàng Gia',
                rarity: 'legendary',
                bonusDropChance: 0,
                isActive: true,
                rewards: [],
                frameDrop: { frameId: 'frame_chest_hoang_gia', dropChance: 35 },
            };
            (MysteryBox.findById as jest.Mock).mockReturnValue({
                populate: jest.fn().mockResolvedValue(boxDoc),
            });

            (AvatarFrame.findOne as jest.Mock).mockResolvedValue({
                _id: new Types.ObjectId(),
                frameId: 'frame_chest_hoang_gia',
                name: 'Vương Miện Hoàng Kim Bất Diệt',
                description: 'Khung Huyền Thoại',
                rarity: 'legend',
                sourcePool: 'chest',
                visualMode: 'animated',
                colors: ['#F59E0B', '#FDE047', '#DC2626', '#FFFBEB'],
                animationType: 'spin',
                badgeIcon: '👑',
                isActive: true,
                order: 21,
            });
            // Already owned -> $ne returns null
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue(null);
            const userDoc = {
                _id: userId,
                xp: 0,
                level: 2,
                coins: 2000,
                gachaTickets: 5,
                save: jest.fn().mockResolvedValue(true),
            };
            (User.findById as jest.Mock)
                .mockReturnValueOnce({ select: jest.fn().mockResolvedValue({ _id: userId }) })
                .mockResolvedValueOnce(userDoc);
            (User.findByIdAndUpdate as jest.Mock).mockResolvedValue(userDoc);

            const result = await openMysteryBox(userId, boxId);

            expect(result.frameReward ?? null).toBeNull();
            expect(result.duplicateConversion).toEqual({
                frameName: 'Vương Miện Hoàng Kim Bất Diệt',
                rarity: 'legend',
                reward: { coins: 2000, tickets: 5, xp: 600 },
            });
            // Must ONLY credit once via grantAvatarFrameToUser (never doubled in warehouseService)
            expect(User.findByIdAndUpdate).toHaveBeenCalledTimes(1);
            expect(User.findByIdAndUpdate).toHaveBeenCalledWith(userId, {
                $inc: {
                    coins: 2000,
                    gachaTickets: 5,
                    currentPoints: 600,
                    totalPointsEarned: 600,
                },
            });
            expect(result.rewards?.some((r) => r.name.includes('50 Xu May Mắn'))).toBe(false);
        });
    });

    describe('2. claimCollectionReward — Boss Collection frame reward & double-claim guard', () => {
        it('grants configured collection.rewardFrameId and tickets on completion', async () => {
            (BossCollection.findById as jest.Mock).mockResolvedValue({
                _id: collectionId,
                title: 'Bộ Tháng 10',
                bonusTickets: 10,
                rewardFrameId: 'frame_event_chinh_phuc_boss',
            });
            (User.findById as jest.Mock).mockReturnValue({
                select: jest.fn().mockResolvedValue({ _id: userId }),
            });
            (UserBossCollection.findOneAndUpdate as jest.Mock).mockResolvedValue({
                _id: new Types.ObjectId(),
                userId,
                collectionId,
                isCompleted: true,
                bonusTicketsClaimed: true,
            });
            (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({ _id: userId, gachaTickets: 10 });
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue({
                _id: new Types.ObjectId(),
                frameId: 'frame_event_chinh_phuc_boss',
                name: 'Chinh Phục Huyền Thoại',
                description: 'Khung hoàn thành Boss Collection',
                rarity: 'legend',
                sourcePool: 'event',
                visualMode: 'animated',
                colors: ['#991B1B', '#F97316', '#FACC15', '#1E293B'],
                animationType: 'pulse',
                badgeIcon: '⚔️',
                isActive: true,
                order: 227,
            });
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue({
                _id: userId,
                unlockedAvatarFrames: ['frame_event_chinh_phuc_boss'],
            });

            const req = { userId, params: { id: collectionId } } as unknown as AuthRequest;
            const res = makeRes();
            await claimCollectionReward(req, res);

            expect(res.statusCode).toBe(200);
            expect(res.body.success).toBe(true);
            expect(res.body.ticketsGranted).toBe(10);
            expect((res.body.frameReward as { frameId?: string })?.frameId).toBe('frame_event_chinh_phuc_boss');
            expect(UserBossCollection.findOneAndUpdate).toHaveBeenCalledWith(
                { userId, collectionId, isCompleted: true, bonusTicketsClaimed: false },
                { $set: { bonusTicketsClaimed: true } },
                { new: true }
            );
        });

        it('falls back to pickLeastOwnedEventFrame(["legend", "epic"]) when rewardFrameId is null', async () => {
            (BossCollection.findById as jest.Mock).mockResolvedValue({
                _id: collectionId,
                title: 'Bộ Không Khung Riêng',
                bonusTickets: 5,
                rewardFrameId: null,
            });
            (User.findById as jest.Mock).mockReturnValue({
                select: jest.fn().mockResolvedValue({ _id: userId }),
            });
            (UserBossCollection.findOneAndUpdate as jest.Mock).mockResolvedValue({
                _id: new Types.ObjectId(),
                userId,
                collectionId,
                isCompleted: true,
                bonusTicketsClaimed: true,
            });
            (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({ _id: userId, gachaTickets: 5 });
            (AvatarFrame.find as jest.Mock).mockResolvedValue([
                {
                    _id: new Types.ObjectId(),
                    frameId: 'frame_event_thien_ha_boss',
                    name: 'Dấu Ấn Sát Thủ Boss',
                    description: 'Event epic',
                    rarity: 'epic',
                    sourcePool: 'event',
                    visualMode: 'themed',
                    colors: ['#3B0764', '#EF4444', '#F97316'],
                    animationType: 'none',
                    isActive: true,
                    order: 223,
                },
            ]);
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue({
                _id: new Types.ObjectId(),
                frameId: 'frame_event_thien_ha_boss',
                name: 'Dấu Ấn Sát Thủ Boss',
                description: 'Event epic',
                rarity: 'epic',
                sourcePool: 'event',
                visualMode: 'themed',
                colors: ['#3B0764', '#EF4444', '#F97316'],
                animationType: 'none',
                isActive: true,
                order: 223,
            });
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue({
                _id: userId,
                unlockedAvatarFrames: ['frame_event_thien_ha_boss'],
            });

            const req = { userId, params: { id: collectionId } } as unknown as AuthRequest;
            const res = makeRes();
            await claimCollectionReward(req, res);

            expect(AvatarFrame.find).toHaveBeenCalledWith({
                sourcePool: 'event',
                isActive: true,
                rarity: { $in: ['legend', 'epic'] },
            });
            expect(res.statusCode).toBe(200);
            expect((res.body.frameReward as { frameId?: string })?.frameId).toBe('frame_event_thien_ha_boss');
        });

        it('blocks double-claim when bonusTicketsClaimed is already true', async () => {
            (BossCollection.findById as jest.Mock).mockResolvedValue({
                _id: collectionId,
                title: 'Bộ Đã Nhận',
                bonusTickets: 10,
                rewardFrameId: 'frame_event_chinh_phuc_boss',
            });
            (User.findById as jest.Mock).mockReturnValue({
                select: jest.fn().mockResolvedValue({ _id: userId }),
            });
            (UserBossCollection.findOneAndUpdate as jest.Mock).mockResolvedValue(null);
            (UserBossCollection.findOne as jest.Mock).mockResolvedValue({
                userId,
                collectionId,
                isCompleted: true,
                bonusTicketsClaimed: true,
            });

            const req = { userId, params: { id: collectionId } } as unknown as AuthRequest;
            const res = makeRes();
            await claimCollectionReward(req, res);

            expect(res.statusCode).toBe(400);
            expect(res.body.error).toBe('Reward already claimed');
            expect(User.findOneAndUpdate).not.toHaveBeenCalled();
            expect(User.findByIdAndUpdate).not.toHaveBeenCalled();
        });
    });

    describe('3. 1-to-1 Chest Frame Invariant, MysteryBox Zod & BossCollection rewardFrameId guard', () => {
        it('rejects 409 when chest frame is already exclusively bound to a different MysteryBox', async () => {
            (AvatarFrame.findOne as jest.Mock).mockResolvedValueOnce({
                _id: new Types.ObjectId(),
                frameId: 'frame_chest_tan_thu',
                name: 'Sắc Ngọc Bích',
                sourcePool: 'chest',
                exclusiveBoxId: new Types.ObjectId(otherBoxId),
            });
            (MysteryBox.findById as jest.Mock).mockResolvedValue({ _id: boxId, name: 'Rương Mới' });

            await expect(syncMysteryBoxExclusiveFrame('frame_chest_tan_thu', boxId)).rejects.toMatchObject({
                statusCode: 409,
                code: 'EXCLUSIVE_BOX_CONFLICT',
            });
        });

        it('validates MysteryBox frameDrop via Zod and preserves omitted fields on partial update', () => {
            expect(
                createMysteryBoxSchema.safeParse({
                    name: 'Rương Test',
                    itemType: 'box_test',
                    rarity: 'rare',
                    rewards: [],
                    frameDrop: { frameId: 'frame_chest_bac_sang', dropChance: 14 },
                }).success
            ).toBe(true);
            expect(
                createMysteryBoxSchema.safeParse({
                    name: 'Rương Lỗi',
                    itemType: 'box_bad',
                    rarity: 'rare',
                    rewards: [],
                    frameDrop: { frameId: 'frame_chest_bac_sang', dropChance: 150 },
                }).success
            ).toBe(false);

            const partialParsed = updateMysteryBoxSchema.parse({ name: 'Chỉ Sửa Tên' });
            expect(partialParsed).toEqual({ name: 'Chỉ Sửa Tên' });
            expect('rewards' in partialParsed).toBe(false);
            expect('description' in partialParsed).toBe(false);
            expect('frameDrop' in partialParsed).toBe(false);

            const clearedParsed = updateMysteryBoxSchema.parse({ frameDrop: { frameId: '', dropChance: 0 } });
            expect(clearedParsed.frameDrop).toBeNull();
        });

        it('validates Boss Collection Zod schemas, strips extra keys, and rejects non-chest/null unlink in sync', async () => {
            const createOk = createBossCollectionSchema.safeParse({
                title: 'Bộ Tháng 12',
                month: 12,
                year: 2026,
                bonusTickets: 10,
                rewardFrameId: '',
            });
            expect(createOk.success).toBe(true);
            if (createOk.success) expect(createOk.data.rewardFrameId).toBeNull();
            expect(createBossCollectionSchema.safeParse({ title: '' }).success).toBe(false);

            const updateStripped = updateBossCollectionSchema.parse({
                _id: collectionId,
                createdAt: '2026-12-01',
                updatedAt: '2026-12-02',
                bossCount: 5,
                title: 'Tên Mới',
                bonusTickets: 15,
            }) as Record<string, unknown>;
            expect(updateStripped).toEqual({ title: 'Tên Mới', bonusTickets: 15 });
            expect('_id' in updateStripped).toBe(false);
            expect('bossCount' in updateStripped).toBe(false);

            expect(assignBossCharactersSchema.safeParse({ bossIds: [], collectionId }).success).toBe(false);
            const assignOk = assignBossCharactersSchema.parse({ bossIds: ['b1'], collectionId: '' });
            expect(assignOk).toEqual({ bossIds: ['b1'], collectionId: null });

            (AvatarFrame.findOne as jest.Mock).mockResolvedValueOnce({
                _id: new Types.ObjectId(),
                frameId: 'frame_gacha_1',
                name: 'Khung Vòng Quay',
                sourcePool: 'gacha',
            });
            await expect(syncMysteryBoxExclusiveFrame('frame_gacha_1', boxId)).rejects.toMatchObject({
                statusCode: 400,
                code: 'INVALID_FRAME_POOL',
            });

            (AvatarFrame.updateOne as jest.Mock).mockResolvedValueOnce({ modifiedCount: 1 });
            await syncMysteryBoxExclusiveFrame('frame_chest_tan_thu', null);
            expect(AvatarFrame.updateOne).toHaveBeenCalledWith(
                { frameId: 'frame_chest_tan_thu' },
                { $unset: { exclusiveBoxId: 1 } }
            );
        });

        it('rejects non-event/non-season_pass rewardFrameId on BossCollection create/update with 400', async () => {
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue({
                frameId: 'frame_chest_tan_thu',
                sourcePool: 'chest',
            });

            await expect(
                bossAdminService.createAdminBossCollection({
                    title: 'Bộ Lỗi Pool',
                    bonusTickets: 5,
                    rewardFrameId: 'frame_chest_tan_thu',
                })
            ).rejects.toMatchObject({
                statusCode: 400,
                code: 'INVALID_FRAME_POOL',
            });

            const updateFn = (bossAdminService as Record<string, unknown>).updateAdminBossCollection as
                | ((id: string, body: Record<string, unknown>) => Promise<unknown>)
                | undefined;
            expect(updateFn).toBeDefined();
            await expect(
                updateFn!(collectionId, { rewardFrameId: 'frame_chest_tan_thu' })
            ).rejects.toMatchObject({
                statusCode: 400,
                code: 'INVALID_FRAME_POOL',
            });

            (BossCollection.findByIdAndUpdate as jest.Mock).mockResolvedValue({ _id: collectionId, rewardFrameId: null });
            await expect(updateFn!(collectionId, { rewardFrameId: '' })).resolves.toMatchObject({ rewardFrameId: null });
            expect(BossCollection.findByIdAndUpdate).toHaveBeenCalledWith(
                collectionId,
                { rewardFrameId: null },
                { new: true }
            );
        });
    });

    describe('4. seedMysteryBoxes — 24 boxes mapped 1-1 to CHEST_AVATAR_FRAMES', () => {
        it('attaches frameDrop 1-1 with rarity dropChances (8/14/22/35) to all 24 boxes', async () => {
            expect(MYSTERY_BOXES_DATA).toHaveLength(24);
            expect(CHEST_AVATAR_FRAMES).toHaveLength(24);

            (User.findOne as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });
            (SpecialItemDefault.find as jest.Mock).mockResolvedValue([]);
            (MysteryBox.findOneAndUpdate as jest.Mock).mockImplementation(async (filter: { itemType: string }) => ({
                _id: new Types.ObjectId(),
                itemType: filter.itemType,
            }));
            (AvatarFrame.updateMany as jest.Mock).mockResolvedValue({ modifiedCount: 0 });
            (AvatarFrame.updateOne as jest.Mock).mockResolvedValue({ modifiedCount: 1 });

            const report = await seedMysteryBoxes();
            expect(report.boxesUpserted).toBe(24);

            const expectedChance: Record<string, number> = {
                common: 8,
                rare: 14,
                epic: 22,
                legendary: 35,
            };
            const calls = (MysteryBox.findOneAndUpdate as jest.Mock).mock.calls;
            expect(calls).toHaveLength(24);

            const usedFrameIds = new Set<string>();
            for (const call of calls) {
                const updateDoc = call[1] as {
                    $set: { rarity: string; itemType: string; frameDrop?: { frameId: string; dropChance: number } };
                };
                const { rarity, itemType, frameDrop } = updateDoc.$set;
                const matchedSpec = CHEST_AVATAR_FRAMES.find((f) => f.exclusiveBoxItemType === itemType);
                expect(matchedSpec).toBeDefined();
                expect(frameDrop).toEqual({
                    frameId: matchedSpec!.frameId,
                    dropChance: expectedChance[rarity],
                });
                usedFrameIds.add(frameDrop!.frameId);
            }
            expect(usedFrameIds.size).toBe(24);
        });
    });
});
