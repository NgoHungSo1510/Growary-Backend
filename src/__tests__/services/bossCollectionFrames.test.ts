import { Types } from 'mongoose';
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
        updateOne: jest.fn(),
    },
    User: {
        findById: jest.fn(),
        findOne: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findOneAndUpdate: jest.fn(),
        countDocuments: jest.fn(),
        aggregate: jest.fn(),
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

import {
    AvatarFrame,
    BossCollection,
    SystemConfig,
    User,
    UserBossCollection,
} from '../../models';
import { claimCollectionReward } from '../../controllers/eventController';
import * as bossAdminService from '../../services/bossAdminService';
import {
    assignBossCharactersSchema,
    createBossCollectionSchema,
    updateBossCollectionSchema,
} from '../../validators/avatarFrameValidator';
import { processLevelUp } from '../../services/levelService';
import { notifyRewardReceived } from '../../services/rewardNotificationService';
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

describe('Boss Collection Frame Rewards, Zod & Admin Pool Guard', () => {
    const userId = new Types.ObjectId().toString();
    const collectionId = new Types.ObjectId().toString();

    beforeEach(() => {
        jest.resetAllMocks();
        jest.restoreAllMocks();
        (processLevelUp as jest.Mock).mockResolvedValue({ coins: 0, gachaTickets: 0, items: [], levelUps: [] });
        (notifyRewardReceived as jest.Mock).mockResolvedValue(undefined);
        (SystemConfig.findOne as jest.Mock).mockResolvedValue(null);
        (User.countDocuments as jest.Mock).mockResolvedValue(5);
        (User.aggregate as jest.Mock).mockResolvedValue([]);
    });

    describe('1. claimCollectionReward — Boss Collection frame reward & double-claim guard', () => {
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
            const eventEpicFrame = {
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
            };
            (AvatarFrame.find as jest.Mock).mockResolvedValue([eventEpicFrame]);
            (AvatarFrame.findOne as jest.Mock).mockResolvedValue(eventEpicFrame);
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

    describe('2. Boss Collection Zod schemas & Admin CRUD pool guard', () => {
        it('validates Boss Collection Zod schemas and strips unknown/extra keys', () => {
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
            expect(assignBossCharactersSchema.parse({ bossIds: ['b1'], collectionId: '' })).toEqual({
                bossIds: ['b1'],
                collectionId: null,
            });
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

            await expect(
                bossAdminService.updateAdminBossCollection(collectionId, { rewardFrameId: 'frame_chest_tan_thu' })
            ).rejects.toMatchObject({
                statusCode: 400,
                code: 'INVALID_FRAME_POOL',
            });

            (BossCollection.findByIdAndUpdate as jest.Mock).mockResolvedValue({ _id: collectionId, rewardFrameId: null });
            await expect(
                bossAdminService.updateAdminBossCollection(collectionId, { rewardFrameId: '' })
            ).resolves.toMatchObject({ rewardFrameId: null });
            expect(BossCollection.findByIdAndUpdate).toHaveBeenCalledWith(
                collectionId,
                { rewardFrameId: null },
                { new: true }
            );
        });
    });
});
