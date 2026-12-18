import mongoose from 'mongoose';
import {
    DEFAULT_DUPLICATE_CONVERSION_CONFIG,
    getDuplicateConversionConfig,
    updateDuplicateConversionConfig,
    pickLeastOwnedEventFrame,
    grantAvatarFrameToUser,
    adminGrantAvatarFrame,
    revokeAvatarFrameFromUser,
    equipAvatarFrame,
    createAvatarFrame,
    updateAvatarFrame,
    syncMysteryBoxExclusiveFrame,
} from '../../services/avatarFrameService';
import {
    createAvatarFrameSchema,
    updateAvatarFrameSchema,
    updateDuplicateConfigSchema,
    adminFrameActionSchema,
    equipAvatarFrameSchema,
} from '../../validators/avatarFrameValidator';

jest.mock('../../models', () => ({
    AvatarFrame: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        create: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findByIdAndDelete: jest.fn(),
        updateOne: jest.fn(),
    },
    User: {
        findById: jest.fn(),
        findOne: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn(),
        updateMany: jest.fn(),
        countDocuments: jest.fn(),
        aggregate: jest.fn(),
    },
    MysteryBox: {
        findById: jest.fn(),
        find: jest.fn(),
        updateOne: jest.fn(),
    },
    SystemConfig: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
}));

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn().mockResolvedValue({ coins: 0, gachaTickets: 0, items: [], levelUps: [] }),
}));

jest.mock('../../services/rewardNotificationService', () => ({
    notifyRewardReceived: jest.fn().mockResolvedValue(undefined),
}));

import { AvatarFrame, User, MysteryBox, SystemConfig } from '../../models';
import { processLevelUp } from '../../services/levelService';
import { notifyRewardReceived } from '../../services/rewardNotificationService';

const userId = new mongoose.Types.ObjectId().toString();
const boxId = new mongoose.Types.ObjectId().toString();
const frameDocId = new mongoose.Types.ObjectId().toString();

const makeFrame = (overrides: Record<string, unknown> = {}) => ({
    _id: new mongoose.Types.ObjectId(),
    frameId: 'frame_event_1_test',
    name: 'Song Sắc Lam – Vàng',
    description: 'Khung test',
    rarity: 'rare',
    sourcePool: 'event',
    visualMode: 'split',
    colors: ['#3B82F6', '#FACC15'],
    animationType: 'none',
    isActive: true,
    order: 1,
    ...overrides,
});

describe('avatarFrameService & avatarFrameValidator (V3.3 Task 2)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('grantAvatarFrameToUser — atomic $ne grant & duplicate conversion', () => {
        it('grants newly unlocked frame atomically and sends mailbox notification', async () => {
            const frame = makeFrame({ frameId: 'frame_chest_1', name: 'Sắc Ngọc Bích', rarity: 'common', sourcePool: 'chest', visualMode: 'solid', colors: ['#10B981'] });
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue(frame);
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue({
                _id: userId,
                unlockedAvatarFrames: ['frame_chest_1'],
            });

            const res = await grantAvatarFrameToUser(userId, 'frame_chest_1', 'Rương Ngọc Bích');

            expect(User.findOneAndUpdate).toHaveBeenCalledWith(
                { _id: userId, unlockedAvatarFrames: { $ne: 'frame_chest_1' } },
                { $addToSet: { unlockedAvatarFrames: 'frame_chest_1' } },
                { new: true }
            );
            expect(res.granted).toBe(true);
            expect(res.convertedDuplicate).toBe(false);
            expect(res.frame.frameId).toBe('frame_chest_1');
            expect(notifyRewardReceived).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId,
                    title: expect.stringContaining('Khung Avatar'),
                })
            );
        });

        it('converts duplicate frame using rarity config, runs processLevelUp + save, and sends mailbox notice', async () => {
            const epicFrame = makeFrame({
                frameId: 'frame_gacha_9_epic',
                name: 'Hào Khí Cờ Đỏ Sao Vàng',
                rarity: 'epic',
                sourcePool: 'gacha',
                visualMode: 'themed',
                colors: ['#DC2626', '#FACC15', '#991B1B'],
            });
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue(epicFrame);
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue(null); // already owned

            const saveMock = jest.fn().mockResolvedValue(true);
            const userDoc = {
                _id: userId,
                xp: 0,
                level: 3,
                coins: 900,
                gachaTickets: 2,
                save: saveMock,
            };
            (User.findById as jest.Mock)
                .mockReturnValueOnce({ select: jest.fn().mockResolvedValue({ _id: userId }) })
                .mockResolvedValueOnce(userDoc);

            const customConfig = {
                ...DEFAULT_DUPLICATE_CONVERSION_CONFIG,
                epic: { coins: 950, tickets: 3, xp: 300 },
            };
            (SystemConfig.findOne as jest.Mock).mockResolvedValue({
                key: 'avatar_frame_duplicate_config',
                value: JSON.stringify(customConfig),
            });
            (User.findByIdAndUpdate as jest.Mock).mockResolvedValue(userDoc);

            const res = await grantAvatarFrameToUser(userId, 'frame_gacha_9_epic', 'Vòng Quay Tầng 9');

            expect(res.granted).toBe(false);
            expect(res.convertedDuplicate).toBe(true);
            expect(res.conversion).toEqual({ coins: 950, tickets: 3, xp: 300 });
            expect(User.findByIdAndUpdate).toHaveBeenCalledWith(userId, {
                $inc: {
                    coins: 950,
                    gachaTickets: 3,
                    currentPoints: 300,
                    totalPointsEarned: 300,
                },
            });
            expect(processLevelUp).toHaveBeenCalledWith(userDoc, 300);
            expect(saveMock).toHaveBeenCalled();
            expect(notifyRewardReceived).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId,
                    message: expect.stringContaining('950 Xu'),
                })
            );
        });
    });

    describe('pickLeastOwnedEventFrame — pool isolation & zero-owner priority', () => {
        it('queries only sourcePool="event" & isActive=true and prioritizes frames with 0 owners', async () => {
            const fZero = makeFrame({ frameId: 'frame_evt_zero', rarity: 'epic' });
            const fPopular = makeFrame({ frameId: 'frame_evt_popular', rarity: 'epic' });

            (AvatarFrame.find as jest.Mock).mockResolvedValue([fPopular, fZero]);
            (User.countDocuments as jest.Mock).mockResolvedValue(10);
            (User.aggregate as jest.Mock).mockResolvedValue([
                { _id: 'frame_evt_popular', count: 6 },
            ]);

            const picked = await pickLeastOwnedEventFrame(['epic', 'legend'], ['frame_excluded']);

            expect(AvatarFrame.find).toHaveBeenCalledWith({
                sourcePool: 'event',
                isActive: true,
                rarity: { $in: ['epic', 'legend'] },
                frameId: { $nin: ['frame_excluded'] },
            });
            expect(picked).not.toBeNull();
            expect(picked?.frameId).toBe('frame_evt_zero');
            expect(picked?.ownerCount).toBe(0);
        });
    });

    describe('exclusiveBoxId 409/400 guard & sparse unique safety', () => {
        it('throws 400 when attaching non-chest frame to a MysteryBox and 409 on conflict', async () => {
            const gachaFrame = makeFrame({ frameId: 'frame_gacha_3', sourcePool: 'gacha' });
            (AvatarFrame.findOne as jest.Mock).mockResolvedValueOnce(gachaFrame);

            await expect(syncMysteryBoxExclusiveFrame('frame_gacha_3', boxId)).rejects.toMatchObject({
                statusCode: 400,
                code: 'INVALID_FRAME_POOL',
            });

            const chestFrame = makeFrame({ _id: frameDocId, frameId: 'frame_chest_1', sourcePool: 'chest' });
            const otherFrame = makeFrame({ frameId: 'frame_chest_other', name: 'Khung Rương Khác', sourcePool: 'chest', exclusiveBoxId: boxId });
            (AvatarFrame.findOne as jest.Mock)
                .mockResolvedValueOnce(chestFrame)
                .mockResolvedValueOnce(otherFrame);
            (MysteryBox.findById as jest.Mock).mockResolvedValue({ _id: boxId, name: 'Rương Vàng' });

            await expect(syncMysteryBoxExclusiveFrame('frame_chest_1', boxId)).rejects.toMatchObject({
                statusCode: 409,
                code: 'EXCLUSIVE_BOX_CONFLICT',
            });
        });

        it('omits exclusiveBoxId on create and uses $unset (never null) when clearing exclusiveBoxId', async () => {
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue(null);
            (AvatarFrame.create as jest.Mock).mockImplementation(async (doc) => ({
                _id: frameDocId,
                ...doc,
            }));

            await createAvatarFrame({
                frameId: 'frame_event_new',
                name: 'Sắc Thiên Thanh',
                description: 'Khung mới',
                rarity: 'common',
                sourcePool: 'event',
                visualMode: 'solid',
                colors: ['#38BDF8'],
                animationType: 'none',
                exclusiveBoxId: null,
                isActive: true,
                order: 1,
            });

            const createArg = (AvatarFrame.create as jest.Mock).mock.calls[0][0];
            expect('exclusiveBoxId' in createArg).toBe(false);

            (AvatarFrame.findById as jest.Mock).mockResolvedValue(makeFrame({ _id: frameDocId, sourcePool: 'chest', exclusiveBoxId: boxId }));
            (AvatarFrame.findByIdAndUpdate as jest.Mock).mockResolvedValue(makeFrame({ _id: frameDocId, sourcePool: 'chest' }));

            await updateAvatarFrame(frameDocId, { exclusiveBoxId: null });
            expect(AvatarFrame.findByIdAndUpdate).toHaveBeenCalledWith(
                frameDocId,
                expect.objectContaining({ $unset: { exclusiveBoxId: 1 } }),
                expect.any(Object)
            );
            expect(MysteryBox.updateOne).toHaveBeenCalledWith(
                { _id: boxId, 'frameDrop.frameId': 'frame_event_1_test' },
                { $set: { frameDrop: null } }
            );

            jest.clearAllMocks();
            (AvatarFrame.findById as jest.Mock).mockResolvedValue(
                makeFrame({ _id: frameDocId, frameId: 'frame_chest_moved', sourcePool: 'chest', exclusiveBoxId: boxId })
            );
            (AvatarFrame.findByIdAndUpdate as jest.Mock).mockResolvedValue(
                makeFrame({ _id: frameDocId, frameId: 'frame_chest_moved', sourcePool: 'event' })
            );
            await updateAvatarFrame(frameDocId, { sourcePool: 'event' });
            expect(AvatarFrame.findByIdAndUpdate).toHaveBeenCalledWith(
                frameDocId,
                expect.objectContaining({ $unset: { exclusiveBoxId: 1 } }),
                expect.any(Object)
            );
            expect(MysteryBox.updateOne).toHaveBeenCalledWith(
                { _id: boxId, 'frameDrop.frameId': 'frame_chest_moved' },
                { $set: { frameDrop: null } }
            );
        });

        it('$unsets badgeIcon and themeTag on updateAvatarFrame when passed null or empty string', async () => {
            (AvatarFrame.findById as jest.Mock).mockResolvedValue(
                makeFrame({ _id: frameDocId, frameId: 'frame_clear_meta', badgeIcon: '👑', themeTag: 'royal' })
            );
            (AvatarFrame.findByIdAndUpdate as jest.Mock).mockResolvedValue(
                makeFrame({ _id: frameDocId, frameId: 'frame_clear_meta' })
            );

            await updateAvatarFrame(frameDocId, { badgeIcon: null, themeTag: '   ' });
            expect(AvatarFrame.findByIdAndUpdate).toHaveBeenCalledWith(
                frameDocId,
                { $unset: { badgeIcon: 1, themeTag: 1 } },
                expect.objectContaining({ new: true, runValidators: true })
            );
        });
    });

    describe('equipAvatarFrame, adminGrantAvatarFrame & revokeAvatarFrameFromUser', () => {
        it('rejects locked frame with 403 FRAME_LOCKED and allows legacy frame_season_*', async () => {
            (User.findById as jest.Mock).mockResolvedValue({
                _id: userId,
                unlockedAvatarFrames: ['frame_season_1_elite'],
            });

            await expect(equipAvatarFrame(userId, 'frame_locked')).rejects.toMatchObject({
                statusCode: 403,
                code: 'FRAME_LOCKED',
            });

            (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({
                _id: userId,
                avatarFrame: 'frame_season_1_elite',
            });
            const equipped = await equipAvatarFrame(userId, 'frame_season_1_elite');
            expect(equipped).toEqual({ avatarFrame: 'frame_season_1_elite' });
        });

        it('adminGrantAvatarFrame finds user by email (test123@gmail.com) and revoke unsets equipped frame', async () => {
            const targetUser = {
                _id: userId,
                username: 'test123',
                email: 'test123@gmail.com',
                avatarFrame: 'frame_event_1_test',
            };
            (User.findOne as jest.Mock).mockResolvedValue(targetUser);
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue(makeFrame());
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue({
                ...targetUser,
                unlockedAvatarFrames: ['frame_event_1_test'],
            });

            const grantRes = await adminGrantAvatarFrame({
                userIdOrEmail: 'TEST123@gmail.com',
                frameId: 'frame_event_1_test',
            });
            expect(User.findOne).toHaveBeenCalledWith({
                $or: [{ email: 'test123@gmail.com' }, { username: expect.any(RegExp) }],
            });
            expect(grantRes.result.granted).toBe(true);

            (User.updateOne as jest.Mock)
                .mockResolvedValueOnce({ modifiedCount: 1 })
                .mockResolvedValueOnce({ modifiedCount: 1 });
            const revokeRes = await revokeAvatarFrameFromUser({
                userIdOrEmail: 'test123@gmail.com',
                frameId: 'frame_event_1_test',
            });
            expect(revokeRes.unequipped).toBe(true);
            expect(User.updateOne).toHaveBeenNthCalledWith(
                1,
                { _id: userId },
                { $pull: { unlockedAvatarFrames: 'frame_event_1_test' } }
            );
            expect(User.updateOne).toHaveBeenNthCalledWith(
                2,
                { _id: userId, avatarFrame: 'frame_event_1_test' },
                { $set: { avatarFrame: null } }
            );
        });

        it('gets and updates duplicate conversion config', async () => {
            (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
            const fallback = await getDuplicateConversionConfig();
            expect(fallback).toEqual(DEFAULT_DUPLICATE_CONVERSION_CONFIG);

            const updatedPayload = {
                ...DEFAULT_DUPLICATE_CONVERSION_CONFIG,
                legend: { coins: 2500, tickets: 6, xp: 800 },
            };
            (SystemConfig.findOneAndUpdate as jest.Mock).mockResolvedValue({
                key: 'avatar_frame_duplicate_config',
                value: JSON.stringify(updatedPayload),
            });
            const saved = await updateDuplicateConversionConfig(updatedPayload);
            expect(saved.legend.coins).toBe(2500);
        });
    });

    describe('Zod validators', () => {
        it('enforces HEX colors, rare split >= 2 colors, non-negative conversion numbers, and userIdOrEmail/userId', () => {
            expect(
                createAvatarFrameSchema.safeParse({
                    frameId: 'bad_hex',
                    name: 'Bad Hex',
                    rarity: 'common',
                    sourcePool: 'event',
                    visualMode: 'solid',
                    colors: ['red'],
                }).success
            ).toBe(false);

            expect(
                createAvatarFrameSchema.safeParse({
                    frameId: 'bad_split',
                    name: 'Bad Split',
                    rarity: 'rare',
                    sourcePool: 'event',
                    visualMode: 'split',
                    colors: ['#3B82F6'],
                }).success
            ).toBe(false);

            expect(
                createAvatarFrameSchema.safeParse({
                    frameId: 'good_split',
                    name: 'Song Sắc Lam – Vàng',
                    rarity: 'rare',
                    sourcePool: 'event',
                    visualMode: 'split',
                    colors: ['#3B82F6', '#FACC15'],
                }).success
            ).toBe(true);

            expect(
                updateDuplicateConfigSchema.safeParse({
                    ...DEFAULT_DUPLICATE_CONVERSION_CONFIG,
                    common: { coins: -1, tickets: 0, xp: 50 },
                }).success
            ).toBe(false);

            expect(
                adminFrameActionSchema.safeParse({ userIdOrEmail: 'test123@gmail.com', frameId: 'f1' }).success
            ).toBe(true);
            expect(
                adminFrameActionSchema.safeParse({ userId: userId, frameId: 'f1' }).success
            ).toBe(true);
            expect(
                equipAvatarFrameSchema.safeParse({ frameId: null }).success
            ).toBe(true);

            const emptyBoxParsed = createAvatarFrameSchema.safeParse({
                frameId: 'good_empty_box',
                name: 'Sắc Lam Ngọc',
                rarity: 'common',
                sourcePool: 'event',
                visualMode: 'solid',
                colors: ['#3B82F6'],
                exclusiveBoxId: '',
            });
            expect(emptyBoxParsed.success).toBe(true);
            if (emptyBoxParsed.success) {
                expect(emptyBoxParsed.data.exclusiveBoxId).toBeNull();
            }

            expect(
                updateAvatarFrameSchema.safeParse({
                    visualMode: 'themed',
                    colors: ['#3B82F6', '#FACC15'],
                }).success
            ).toBe(false);

            expect(
                updateAvatarFrameSchema.safeParse({
                    badgeIcon: null,
                    themeTag: '',
                }).success
            ).toBe(true);
        });
    });
});
