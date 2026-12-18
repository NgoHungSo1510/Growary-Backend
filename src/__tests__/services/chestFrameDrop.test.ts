import { Types } from 'mongoose';

jest.mock('../../models', () => ({
    AvatarFrame: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        create: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findByIdAndDelete: jest.fn(),
        updateOne: jest.fn(),
        updateMany: jest.fn(),
    },
    MysteryBox: {
        findById: jest.fn(),
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn(),
        updateMany: jest.fn(),
    },
    GachaItem: {
        updateMany: jest.fn(),
    },
    BossCollection: {
        updateMany: jest.fn(),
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
        updateMany: jest.fn(),
        countDocuments: jest.fn(),
        aggregate: jest.fn(),
    },
    UserInventory: {
        findOne: jest.fn(),
    },
    SystemConfig: {
        findOne: jest.fn(),
    },
}));

jest.mock('../../models/SpecialItem', () => ({
    __esModule: true,
    default: {
        find: jest.fn(),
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
    GachaItem,
    MysteryBox,
    SystemConfig,
    User,
    UserInventory,
} from '../../models';
import { openMysteryBox } from '../../services/warehouseService';
import {
    createAvatarFrame,
    deleteAvatarFrame,
    syncMysteryBoxExclusiveFrame,
    syncMysteryBoxFrameDropAssignment,
    updateAvatarFrame,
} from '../../services/avatarFrameService';
import { createMysteryBoxSchema, updateMysteryBoxSchema } from '../../validators/warehouseValidator';
import { seedMysteryBoxes, MYSTERY_BOXES_DATA } from '../../seeds/seedMysteryBoxes';
import { CHEST_AVATAR_FRAMES } from '../../seeds/data/avatarFramesChest';
import { processLevelUp } from '../../services/levelService';
import { notifyRewardReceived } from '../../services/rewardNotificationService';
import { onMysteryBoxOpened } from '../../services/seasonPassHooks';

describe('Chest 1-1 FrameDrop, Bidirectional Sync & Delete Cascade', () => {
    const userId = new Types.ObjectId().toString();
    const boxId = new Types.ObjectId().toString();
    const otherBoxId = new Types.ObjectId().toString();
    const frameDocId = new Types.ObjectId().toString();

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

            (UserInventory.findOne as jest.Mock).mockResolvedValue({
                user: new Types.ObjectId(userId),
                items: [{ itemType: 'mystery_box', mysteryBox: new Types.ObjectId(boxId), quantity: 2, lastUpdated: new Date() }],
                save: jest.fn().mockResolvedValue(true),
            });
            (MysteryBox.findById as jest.Mock).mockReturnValue({
                populate: jest.fn().mockResolvedValue({
                    _id: new Types.ObjectId(boxId),
                    name: 'Rương Tân Thủ',
                    rarity: 'common',
                    bonusDropChance: 0,
                    isActive: true,
                    rewards: [],
                    frameDrop: { frameId: 'frame_chest_tan_thu', dropChance: 8 },
                }),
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
            expect(result.frameReward?.frameId).toBe('frame_chest_tan_thu');
            expect(result.duplicateConversion ?? null).toBeNull();
            expect(result.rewards?.some((r) => r.type === 'avatar_frame')).toBe(true);
            expect(result.rewards?.some((r) => r.name.includes('50 Xu May Mắn'))).toBe(false);
            expect(User.findByIdAndUpdate).not.toHaveBeenCalled();
        });

        it('converts duplicate chest frame once inside grantAvatarFrameToUser without double-crediting User', async () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.05);

            (UserInventory.findOne as jest.Mock).mockResolvedValue({
                user: new Types.ObjectId(userId),
                items: [{ itemType: 'mystery_box', mysteryBox: new Types.ObjectId(boxId), quantity: 1, lastUpdated: new Date() }],
                save: jest.fn().mockResolvedValue(true),
            });
            (MysteryBox.findById as jest.Mock).mockReturnValue({
                populate: jest.fn().mockResolvedValue({
                    _id: new Types.ObjectId(boxId),
                    name: 'Rương Báu Hoàng Gia',
                    rarity: 'legendary',
                    bonusDropChance: 0,
                    isActive: true,
                    rewards: [],
                    frameDrop: { frameId: 'frame_chest_hoang_gia', dropChance: 35 },
                }),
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
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue(null);
            const userDoc = { _id: userId, xp: 0, level: 2, coins: 2000, gachaTickets: 5, save: jest.fn().mockResolvedValue(true) };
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
            expect(User.findByIdAndUpdate).toHaveBeenCalledTimes(1);
            expect(User.findByIdAndUpdate).toHaveBeenCalledWith(userId, {
                $inc: { coins: 2000, gachaTickets: 5, currentPoints: 600, totalPointsEarned: 600 },
            });
            expect(result.rewards?.some((r) => r.name.includes('50 Xu May Mắn'))).toBe(false);
        });
    });

    describe('2. 1-to-1 Invariant, Bidirectional Sync, Validation Ordering & Delete Cascade', () => {
        it('rejects 409 when chest frame is already bound to a different box and 400 for non-chest pool', async () => {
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
        });

        it('syncs MysteryBox.frameDrop when createAvatarFrame or updateAvatarFrame links/changes exclusiveBoxId', async () => {
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue(null);
            (AvatarFrame.create as jest.Mock).mockImplementation(async (doc) => ({ _id: frameDocId, ...doc }));
            (MysteryBox.findById as jest.Mock).mockResolvedValue({
                _id: boxId,
                rarity: 'epic',
                frameDrop: null,
            });
            (MysteryBox.updateOne as jest.Mock).mockResolvedValue({ modifiedCount: 1 });

            await createAvatarFrame({
                frameId: 'frame_chest_sync_1',
                name: 'Khung Rương Sync',
                rarity: 'epic',
                sourcePool: 'chest',
                visualMode: 'themed',
                colors: ['#A855F7', '#FDE047', '#1E293B'],
                exclusiveBoxId: boxId,
            });

            expect(MysteryBox.updateOne).toHaveBeenCalledWith(
                { _id: boxId },
                { $set: { frameDrop: { frameId: 'frame_chest_sync_1', dropChance: 22 } } }
            );

            jest.clearAllMocks();
            (AvatarFrame.findById as jest.Mock).mockResolvedValue({
                _id: frameDocId,
                frameId: 'frame_chest_sync_1',
                name: 'Khung Rương Sync',
                rarity: 'epic',
                sourcePool: 'chest',
                visualMode: 'themed',
                colors: ['#A855F7', '#FDE047', '#1E293B'],
                exclusiveBoxId: new Types.ObjectId(boxId),
            });
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue(null);
            (AvatarFrame.findByIdAndUpdate as jest.Mock).mockResolvedValue({
                _id: frameDocId,
                frameId: 'frame_chest_sync_1',
                name: 'Khung Rương Sync',
                rarity: 'epic',
                sourcePool: 'chest',
                visualMode: 'themed',
                colors: ['#A855F7', '#FDE047', '#1E293B'],
                exclusiveBoxId: new Types.ObjectId(otherBoxId),
            });
            (MysteryBox.findById as jest.Mock).mockResolvedValue({
                _id: otherBoxId,
                rarity: 'legendary',
                frameDrop: { frameId: 'old', dropChance: 42 },
            });
            (MysteryBox.updateOne as jest.Mock).mockResolvedValue({ modifiedCount: 1 });

            await updateAvatarFrame(frameDocId, { exclusiveBoxId: otherBoxId });

            expect(MysteryBox.updateOne).toHaveBeenNthCalledWith(
                1,
                { _id: new Types.ObjectId(boxId), 'frameDrop.frameId': 'frame_chest_sync_1' },
                { $set: { frameDrop: null } }
            );
            expect(MysteryBox.updateOne).toHaveBeenNthCalledWith(
                2,
                { _id: otherBoxId },
                { $set: { frameDrop: { frameId: 'frame_chest_sync_1', dropChance: 42 } } }
            );
        });

        it('validates target frame with zero writes, then $unsets prior box frame strictly BEFORE $set new exclusiveBoxId', async () => {
            (AvatarFrame.findOne as jest.Mock).mockResolvedValueOnce({
                _id: frameDocId,
                frameId: 'frame_gacha_bad',
                name: 'Khung Vòng Quay',
                sourcePool: 'gacha',
            });

            await expect(syncMysteryBoxFrameDropAssignment(boxId, 'frame_gacha_bad')).rejects.toMatchObject({
                statusCode: 400,
                code: 'INVALID_FRAME_POOL',
            });
            expect(AvatarFrame.updateMany).not.toHaveBeenCalled();
            expect(AvatarFrame.updateOne).not.toHaveBeenCalled();

            (AvatarFrame.findOne as jest.Mock).mockResolvedValueOnce({
                _id: frameDocId,
                frameId: 'frame_chest_taken',
                name: 'Khung Rương Khác',
                sourcePool: 'chest',
                exclusiveBoxId: new Types.ObjectId(otherBoxId),
            });
            await expect(syncMysteryBoxFrameDropAssignment(boxId, 'frame_chest_taken')).rejects.toMatchObject({
                statusCode: 409,
                code: 'EXCLUSIVE_BOX_CONFLICT',
            });
            expect(AvatarFrame.updateMany).not.toHaveBeenCalled();
            expect(AvatarFrame.updateOne).not.toHaveBeenCalled();

            (AvatarFrame.findOne as jest.Mock).mockResolvedValueOnce({
                _id: frameDocId,
                frameId: 'frame_chest_new',
                name: 'Khung Rương Mới',
                sourcePool: 'chest',
            });
            (MysteryBox.findById as jest.Mock).mockResolvedValueOnce({ _id: boxId, name: 'Rương Test' });
            (AvatarFrame.updateMany as jest.Mock).mockResolvedValueOnce({ modifiedCount: 1 });
            (AvatarFrame.updateOne as jest.Mock).mockResolvedValueOnce({ modifiedCount: 1 });

            await syncMysteryBoxFrameDropAssignment(boxId, 'frame_chest_new');

            expect(AvatarFrame.updateMany).toHaveBeenCalledWith(
                { exclusiveBoxId: boxId, frameId: { $ne: 'frame_chest_new' } },
                { $unset: { exclusiveBoxId: 1 } }
            );
            expect(AvatarFrame.updateOne).toHaveBeenCalledWith(
                { _id: frameDocId },
                { $set: { exclusiveBoxId: boxId } }
            );
            const updateManyOrder = (AvatarFrame.updateMany as jest.Mock).mock.invocationCallOrder[0];
            const updateOneOrder = (AvatarFrame.updateOne as jest.Mock).mock.invocationCallOrder[0];
            expect(updateManyOrder).toBeLessThan(updateOneOrder);
        });

        it('deleteAvatarFrame cascades cleanup across User, MysteryBox, GachaItem, and BossCollection', async () => {
            (AvatarFrame.findByIdAndDelete as jest.Mock).mockResolvedValue({
                _id: frameDocId,
                frameId: 'frame_deleted_1',
            });
            (User.updateMany as jest.Mock).mockResolvedValue({ modifiedCount: 1 });
            (MysteryBox.updateMany as jest.Mock).mockResolvedValue({ modifiedCount: 1 });
            (GachaItem.updateMany as jest.Mock).mockResolvedValue({ modifiedCount: 1 });
            (BossCollection.updateMany as jest.Mock).mockResolvedValue({ modifiedCount: 1 });

            const res = await deleteAvatarFrame(frameDocId);

            expect(res).toEqual({ deletedFrameId: 'frame_deleted_1' });
            expect(User.updateMany).toHaveBeenCalledWith(
                { unlockedAvatarFrames: 'frame_deleted_1' },
                { $pull: { unlockedAvatarFrames: 'frame_deleted_1' } }
            );
            expect(User.updateMany).toHaveBeenCalledWith(
                { avatarFrame: 'frame_deleted_1' },
                { $set: { avatarFrame: null } }
            );
            expect(MysteryBox.updateMany).toHaveBeenCalledWith(
                { 'frameDrop.frameId': 'frame_deleted_1' },
                { $set: { frameDrop: null } }
            );
            expect(GachaItem.updateMany).toHaveBeenCalledWith(
                { rewardFrameId: 'frame_deleted_1' },
                { $unset: { rewardFrameId: 1 } }
            );
            expect(BossCollection.updateMany).toHaveBeenCalledWith(
                { rewardFrameId: 'frame_deleted_1' },
                { $unset: { rewardFrameId: 1 } }
            );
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
            expect('frameDrop' in partialParsed).toBe(false);
            expect(updateMysteryBoxSchema.parse({ frameDrop: { frameId: '', dropChance: 0 } }).frameDrop).toBeNull();
        });
    });

    describe('3. seedMysteryBoxes — 24 boxes mapped 1-1 to CHEST_AVATAR_FRAMES', () => {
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

            const expectedChance: Record<string, number> = { common: 8, rare: 14, epic: 22, legendary: 35 };
            const calls = (MysteryBox.findOneAndUpdate as jest.Mock).mock.calls;
            expect(calls).toHaveLength(24);

            const usedFrameIds = new Set<string>();
            for (const call of calls) {
                const { rarity, itemType, frameDrop } = (call[1] as {
                    $set: { rarity: string; itemType: string; frameDrop?: { frameId: string; dropChance: number } };
                }).$set;
                const matchedSpec = CHEST_AVATAR_FRAMES.find((f) => f.exclusiveBoxItemType === itemType);
                expect(matchedSpec).toBeDefined();
                expect(frameDrop).toEqual({ frameId: matchedSpec!.frameId, dropChance: expectedChance[rarity] });
                usedFrameIds.add(frameDrop!.frameId);
            }
            expect(usedFrameIds.size).toBe(24);
        });
    });
});
