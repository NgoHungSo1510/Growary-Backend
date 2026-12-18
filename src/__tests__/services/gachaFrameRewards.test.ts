import { Types } from 'mongoose';
import type { NextFunction, Response } from 'express';

jest.mock('../../models', () => ({
    AvatarFrame: {
        find: jest.fn(),
        findOne: jest.fn(),
    },
    GachaItem: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        create: jest.fn(),
    },
    GachaHistory: {
        create: jest.fn(),
    },
    MysteryBox: {
        findById: jest.fn(),
    },
    Notification: {
        create: jest.fn(),
        insertMany: jest.fn(),
    },
    Reward: {
        findById: jest.fn(),
    },
    SpecialItem: {
        findById: jest.fn(),
    },
    SystemConfig: {
        findOne: jest.fn(),
    },
    User: {
        findById: jest.fn(),
        findOneAndUpdate: jest.fn(),
        findByIdAndUpdate: jest.fn(),
    },
    UserInventory: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    Voucher: {
        create: jest.fn(),
    },
}));

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn().mockResolvedValue({ coins: 0, gachaTickets: 0, items: [], levelUps: [] }),
}));

jest.mock('../../services/gachaRevampService', () => ({
    calculateGachaPoints: jest.fn().mockReturnValue(25),
    recordSpinScore: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/seasonPassHooks', () => ({
    onGachaSpun: jest.fn().mockResolvedValue(undefined),
}));

import {
    AvatarFrame,
    GachaHistory,
    GachaItem,
    Notification,
    SystemConfig,
    User,
    UserInventory,
} from '../../models';
import { getGachaItems, spinGacha } from '../../controllers/gachaController';
import {
    createGachaItem,
    listGachaItems,
    updateGachaItem,
} from '../../services/gachaWheelAdminService';
import { createGachaItemSchema, updateGachaItemSchema } from '../../validators/gachaValidator';
import type { AuthRequest } from '../../middleware/auth';
import type { IGachaItem } from '../../models/GachaItem';

function makeMockRes() {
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
}

function makeFrameDoc(overrides: Record<string, unknown>) {
    return {
        _id: new Types.ObjectId(),
        frameId: 'frame_gacha_3_spark',
        name: 'Sắc Tia Lửa Khởi Đầu',
        description: 'Mốc Chìa Tầng 3 Vòng Quay',
        rarity: 'common',
        sourcePool: 'gacha',
        visualMode: 'solid',
        colors: ['#F97316'],
        animationType: 'none',
        isActive: true,
        order: 101,
        ...overrides,
    };
}

function makeGachaItemDoc(overrides: Omit<Partial<IGachaItem>, '_id'> & Record<string, unknown>) {
    return {
        _id: new Types.ObjectId(),
        name: 'Chìa Khóa Tầng 4',
        description: 'Lên Tầng 4 + Khung Avatar',
        type: 'coins',
        value: 500,
        quantity: 1,
        rewardForm: 'full',
        rarity: 'legend',
        probability: 100,
        tier: 3,
        isTierKey: true,
        rewardFrameId: 'frame_gacha_3_spark',
        isActive: true,
        createdBy: new Types.ObjectId(),
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides,
    };
}

describe('V3.3 Task 6: Gacha Wheel 12-Tier Frame Rewards & Duplicate Conversion', () => {
    const userId = new Types.ObjectId().toString();
    const adminId = new Types.ObjectId().toString();

    beforeEach(() => {
        jest.resetAllMocks();
        (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
        (GachaHistory.create as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });
        (Notification.create as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });
        (UserInventory.findOneAndUpdate as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });
    });

    describe('1. spinGacha — Tier 3/6/9 Key+Frame upgrade & Tier 12 Apex frame grant', () => {
        it.each([
            { tier: 3, nextTier: 4, frameId: 'frame_gacha_3_spark', rarity: 'common', name: 'Sắc Tia Lửa Khởi Đầu' },
            { tier: 6, nextTier: 7, frameId: 'frame_gacha_6_twin', rarity: 'rare', name: 'Song Sắc Băng – Hỏa' },
            { tier: 9, nextTier: 10, frameId: 'frame_gacha_9_astral', rarity: 'epic', name: 'Dấu Ấn Tinh Tú Tầng Chín' },
        ])(
            'upgrades Tier $tier -> $nextTier AND grants $frameId on winning Key+Frame slot',
            async ({ tier, nextTier, frameId, rarity, name }) => {
                const userDoc = {
                    _id: userId,
                    username: 'climber',
                    email: 'climber@growary.test',
                    gachaTier: tier,
                    gachaSpinsInTier: 80,
                    gachaTierEnteredAt: new Date(),
                    gachaTickets: 3,
                    coins: 100,
                    xp: 10,
                    currentPoints: 10,
                    totalPointsEarned: 10,
                    unlockedAvatarFrames: [] as string[],
                    save: jest.fn().mockResolvedValue(true),
                };
                const keyFrameItem = makeGachaItemDoc({
                    name: `Chìa Khóa Tầng ${nextTier}`,
                    tier,
                    isTierKey: true,
                    rarity: 'legend',
                    probability: 100,
                    rewardFrameId: frameId,
                });
                const frameDoc = makeFrameDoc({ frameId, rarity, name, sourcePool: 'gacha' });

                (User.findById as jest.Mock).mockResolvedValue(userDoc);
                (GachaItem.find as jest.Mock).mockReturnValue({
                    populate: jest.fn().mockResolvedValue([keyFrameItem]),
                });
                (AvatarFrame.findOne as jest.Mock).mockResolvedValue(frameDoc);
                (User.findOneAndUpdate as jest.Mock).mockResolvedValue({
                    _id: userId,
                    unlockedAvatarFrames: [frameId],
                });

                const req = { userId } as unknown as AuthRequest;
                const res = makeMockRes();
                const next = jest.fn() as NextFunction;

                await spinGacha(req, res, next);

                expect(next).not.toHaveBeenCalled();
                expect(res.statusCode).toBe(200);
                expect(userDoc.gachaTier).toBe(nextTier);
                expect(userDoc.gachaSpinsInTier).toBe(0);
                expect(userDoc.save).toHaveBeenCalledTimes(1);
                expect(User.findOneAndUpdate).toHaveBeenCalledWith(
                    { _id: userId, unlockedAvatarFrames: { $ne: frameId } },
                    { $addToSet: { unlockedAvatarFrames: frameId } },
                    { new: true }
                );
                expect(res.body.tierUpgraded).toBe(true);
                expect(res.body.frameGrant).toMatchObject({
                    granted: true,
                    convertedDuplicate: false,
                    frame: expect.objectContaining({ frameId, name, sourcePool: 'gacha' }),
                });
                expect((res.body.wonItem as { rewardFrame?: { frameId?: string } }).rewardFrame?.frameId).toBe(frameId);
                expect(Notification.create).toHaveBeenCalledTimes(1);
            }
        );

        it('grants Tier 12 Apex legend frame without exceeding maxTier 12', async () => {
            const userDoc = {
                _id: userId,
                username: 'apex_user',
                email: 'apex@growary.test',
                gachaTier: 12,
                gachaSpinsInTier: 5,
                gachaTierEnteredAt: new Date(),
                gachaTickets: 2,
                coins: 500,
                xp: 0,
                currentPoints: 0,
                totalPointsEarned: 0,
                unlockedAvatarFrames: ['frame_gacha_3_spark', 'frame_gacha_6_twin', 'frame_gacha_9_astral'],
                save: jest.fn().mockResolvedValue(true),
            };
            const apexItem = makeGachaItemDoc({
                name: 'Kho Báu Rồng Thần (Apex)',
                tier: 12,
                isTierKey: false,
                rarity: 'legend',
                probability: 100,
                rewardFrameId: 'frame_gacha_12_apex',
            });
            const apexFrame = makeFrameDoc({
                frameId: 'frame_gacha_12_apex',
                name: 'Vương Miện Đỉnh Tháp Mười Hai',
                rarity: 'legend',
                sourcePool: 'gacha',
                visualMode: 'animated',
                animationType: 'spin',
                badgeIcon: '👑',
            });

            (User.findById as jest.Mock).mockResolvedValue(userDoc);
            (GachaItem.find as jest.Mock).mockReturnValue({
                populate: jest.fn().mockResolvedValue([apexItem]),
            });
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue(apexFrame);
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue({
                _id: userId,
                unlockedAvatarFrames: [...userDoc.unlockedAvatarFrames, 'frame_gacha_12_apex'],
            });

            const req = { userId } as unknown as AuthRequest;
            const res = makeMockRes();
            const next = jest.fn() as NextFunction;

            await spinGacha(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(userDoc.gachaTier).toBe(12);
            expect(res.body.tierUpgraded).toBe(false);
            expect(res.body.frameGrant).toMatchObject({
                granted: true,
                convertedDuplicate: false,
                frame: expect.objectContaining({ frameId: 'frame_gacha_12_apex', rarity: 'legend' }),
            });
        });
    });

    describe('2. Post-decay re-climb duplicate conversion without double-credit', () => {
        it('converts already-owned frame on re-winning Tier 3 Key after 14-day decay using duplicate config', async () => {
            const userDoc = {
                _id: userId,
                username: 'decayed_climber',
                email: 'decayed@growary.test',
                gachaTier: 3,
                gachaSpinsInTier: 80,
                gachaTierEnteredAt: new Date(),
                gachaTickets: 2,
                coins: 100,
                xp: 20,
                level: 2,
                currentPoints: 20,
                totalPointsEarned: 20,
                unlockedAvatarFrames: ['frame_gacha_3_spark'],
                save: jest.fn().mockResolvedValue(true),
            };
            const keyItem = makeGachaItemDoc({
                name: 'Chìa Khóa Tầng 4',
                type: 'coins',
                value: 200,
                tier: 3,
                isTierKey: true,
                rarity: 'legend',
                probability: 100,
                rewardFrameId: 'frame_gacha_3_spark',
            });
            const frameDoc = makeFrameDoc({
                frameId: 'frame_gacha_3_spark',
                name: 'Sắc Tia Lửa Khởi Đầu',
                rarity: 'common',
                sourcePool: 'gacha',
            });

            // Custom duplicate conversion config for common frame
            (SystemConfig.findOne as jest.Mock).mockImplementation(async (query: { key?: string }) => {
                if (query?.key === 'avatar_frame_duplicate_config') {
                    return {
                        key: 'avatar_frame_duplicate_config',
                        value: JSON.stringify({
                            common: { coins: 150, tickets: 1, xp: 50 },
                            rare: { coins: 350, tickets: 1, xp: 100 },
                            epic: { coins: 800, tickets: 2, xp: 250 },
                            legend: { coins: 2000, tickets: 5, xp: 600 },
                        }),
                    };
                }
                return null;
            });

            const postXpUserDoc = {
                _id: userId,
                xp: 20,
                level: 2,
                coins: 450,
                gachaTickets: 2,
                save: jest.fn().mockResolvedValue(true),
            };
            (User.findById as jest.Mock)
                .mockResolvedValueOnce(userDoc) // spinGacha initial fetch
                .mockReturnValueOnce({ select: jest.fn().mockResolvedValue({ _id: userId }) }) // grantAvatarFrameToUser exists check
                .mockResolvedValueOnce(postXpUserDoc); // grantAvatarFrameToUser processLevelUp
            (GachaItem.find as jest.Mock).mockReturnValue({
                populate: jest.fn().mockResolvedValue([keyItem]),
            });
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue(frameDoc);
            // Already owned -> $ne returns null
            (User.findOneAndUpdate as jest.Mock).mockResolvedValue(null);
            (User.findByIdAndUpdate as jest.Mock).mockResolvedValue(postXpUserDoc);

            const req = { userId } as unknown as AuthRequest;
            const res = makeMockRes();
            const next = jest.fn() as NextFunction;

            await spinGacha(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(userDoc.gachaTier).toBe(4);
            expect(userDoc.gachaSpinsInTier).toBe(0);
            // user.save() happens once before grantAvatarFrameToUser so stale doc does not overwrite $inc
            expect(userDoc.save).toHaveBeenCalledTimes(1);
            // grantAvatarFrameToUser credits duplicate reward ONCE via $inc
            expect(User.findByIdAndUpdate).toHaveBeenCalledTimes(1);
            expect(User.findByIdAndUpdate).toHaveBeenCalledWith(userId, {
                $inc: {
                    coins: 150,
                    gachaTickets: 1,
                    currentPoints: 50,
                    totalPointsEarned: 50,
                },
            });
            expect(res.body.tierUpgraded).toBe(true);
            expect(res.body.frameGrant).toMatchObject({
                granted: false,
                convertedDuplicate: true,
                conversion: { coins: 150, tickets: 1, xp: 50 },
            });
            expect(res.body.newStats).toMatchObject({
                coins: 100 + 200 + 150,
                gachaTickets: 2 - 1 + 1,
                gachaTier: 4,
            });
            expect(Notification.create).toHaveBeenCalledTimes(1);
            expect(Notification.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId,
                    type: 'reward',
                    relatedId: 'frame_gacha_3_spark',
                })
            );
        });
    });

    describe('3. Admin & Validator guards + Batch rewardFrame DTO hydration', () => {
        it('rejects assigning chest or season_pass frames to GachaItem with 400 INVALID_FRAME_POOL', async () => {
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue({
                frameId: 'frame_chest_tan_thu',
                sourcePool: 'chest',
            });

            await expect(
                createGachaItem(
                    {
                        name: 'Slot Lỗi',
                        type: 'coins',
                        value: 100,
                        rarity: 'rare',
                        probability: 10,
                        tier: 1,
                        isActive: true,
                        rewardFrameId: 'frame_chest_tan_thu',
                    },
                    adminId
                )
            ).rejects.toMatchObject({
                statusCode: 400,
                code: 'INVALID_FRAME_POOL',
            });

            const existingId = new Types.ObjectId().toString();
            (GachaItem.findById as jest.Mock).mockResolvedValue(makeGachaItemDoc({ _id: existingId }));

            await expect(
                updateGachaItem(existingId, { rewardFrameId: 'frame_chest_tan_thu' })
            ).rejects.toMatchObject({
                statusCode: 400,
                code: 'INVALID_FRAME_POOL',
            });
        });

        it('normalizes empty rewardFrameId to null in Zod and $unsets rewardFrameId on update', async () => {
            const parsedCreate = createGachaItemSchema.parse({
                name: 'Ô có khung',
                type: 'coins',
                value: 100,
                rarity: 'epic',
                probability: 5,
                tier: 9,
                rewardFrameId: 'frame_gacha_9_astral',
            });
            expect(parsedCreate.rewardFrameId).toBe('frame_gacha_9_astral');

            const parsedClear = updateGachaItemSchema.parse({ rewardFrameId: '   ' });
            expect(parsedClear.rewardFrameId).toBeNull();

            const itemId = new Types.ObjectId().toString();
            (GachaItem.findById as jest.Mock).mockResolvedValue(
                makeGachaItemDoc({ _id: itemId, rewardFrameId: 'frame_gacha_3_spark' })
            );
            (GachaItem.findByIdAndUpdate as jest.Mock).mockReturnValue({
                populate: jest.fn().mockReturnValue({
                    lean: jest.fn().mockResolvedValue(makeGachaItemDoc({ _id: itemId, rewardFrameId: null })),
                }),
            });

            const dto = await updateGachaItem(itemId, parsedClear);
            expect(GachaItem.findByIdAndUpdate).toHaveBeenCalledWith(
                itemId,
                expect.objectContaining({
                    $unset: expect.objectContaining({ rewardFrameId: 1 }),
                }),
                expect.any(Object)
            );
            expect(dto.rewardFrameId).toBeNull();
            expect(dto.rewardFrame).toBeNull();

            // Direct empty/whitespace string bypasses Zod -> must still $unset cleanly
            await updateGachaItem(itemId, { rewardFrameId: '   ' });
            expect(GachaItem.findByIdAndUpdate).toHaveBeenLastCalledWith(
                itemId,
                expect.objectContaining({
                    $unset: expect.objectContaining({ rewardFrameId: 1 }),
                }),
                expect.any(Object)
            );
        });

        it('batch-fetches AvatarFrame via $in (never findOne in loop) for listGachaItems & getGachaItems', async () => {
            const items = [
                makeGachaItemDoc({ name: 'A', tier: 3, rewardFrameId: 'frame_gacha_3_spark' }),
                makeGachaItemDoc({ name: 'B', tier: 3, rewardFrameId: null }),
                makeGachaItemDoc({ name: 'C', tier: 6, rewardFrameId: 'frame_gacha_6_twin' }),
            ];
            (GachaItem.find as jest.Mock).mockReturnValue({
                populate: jest.fn().mockReturnValue({
                    sort: jest.fn().mockReturnValue({
                        lean: jest.fn().mockResolvedValue(items),
                    }),
                }),
            });
            (AvatarFrame.find as jest.Mock).mockResolvedValue([
                makeFrameDoc({ frameId: 'frame_gacha_3_spark', name: 'Sắc Tia Lửa Khởi Đầu' }),
                makeFrameDoc({ frameId: 'frame_gacha_6_twin', name: 'Song Sắc Băng – Hỏa', rarity: 'rare' }),
            ]);

            const dtos = await listGachaItems();

            expect(AvatarFrame.findOne).not.toHaveBeenCalled();
            expect(AvatarFrame.find).toHaveBeenCalledTimes(1);
            expect(AvatarFrame.find).toHaveBeenCalledWith({
                frameId: { $in: ['frame_gacha_3_spark', 'frame_gacha_6_twin'] },
            });
            expect(dtos.find((d) => d.name === 'A')?.rewardFrame?.frameId).toBe('frame_gacha_3_spark');
            expect(dtos.find((d) => d.name === 'B')?.rewardFrame).toBeNull();
            expect(dtos.find((d) => d.name === 'C')?.rewardFrame?.frameId).toBe('frame_gacha_6_twin');

            jest.clearAllMocks();
            (User.findById as jest.Mock).mockResolvedValue({
                _id: userId,
                gachaTier: 3,
                gachaSpinsInTier: 0,
                gachaTierEnteredAt: new Date(),
                save: jest.fn().mockResolvedValue(true),
            });
            (GachaItem.find as jest.Mock).mockReturnValue({
                populate: jest.fn().mockReturnValue({
                    lean: jest.fn().mockResolvedValue([items[0], items[1]]),
                }),
            });
            (AvatarFrame.find as jest.Mock).mockResolvedValue([
                makeFrameDoc({ frameId: 'frame_gacha_3_spark', name: 'Sắc Tia Lửa Khởi Đầu' }),
            ]);

            const req = { userId } as unknown as AuthRequest;
            const res = makeMockRes();
            const next = jest.fn() as NextFunction;

            await getGachaItems(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(AvatarFrame.findOne).not.toHaveBeenCalled();
            expect(AvatarFrame.find).toHaveBeenCalledTimes(1);
            const resItems = res.body.items as Array<{ name: string; rewardFrame?: { frameId?: string } | null }>;
            expect(resItems.find((i) => i.name === 'A')?.rewardFrame?.frameId).toBe('frame_gacha_3_spark');
            expect(resItems.find((i) => i.name === 'B')?.rewardFrame).toBeNull();
        });
    });
});
