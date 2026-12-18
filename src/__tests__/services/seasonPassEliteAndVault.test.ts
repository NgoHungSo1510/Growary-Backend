import mongoose from 'mongoose';
import type { Response } from 'express';
import { getMyProgress } from '../../services/seasonPassService';
import { unlockElitePass, withdrawVault } from '../../services/seasonPassClaimService';
import { claimQuestReward } from '../../services/seasonPassProgressionService';
import { processQuarterTransition } from '../../services/seasonPassSettlementService';
import { processSingleOfflineAction } from '../../services/offlineBatchProcessor';
import { syncOfflineBatch } from '../../controllers/syncController';
import { syncOfflineBatchSchema } from '../../validators/syncValidator';
import type { AuthRequest } from '../../middleware/auth';
import {
    buildDefaultSeasonQuests,
    buildDefaultSeasonTiers,
} from '../../utils/seasonPassConfig';

const RealNotification = jest.requireActual('../../models/Notification').Notification;

jest.mock('../../models', () => ({
    SeasonPass: {
        findOneAndUpdate: jest.fn(),
        findById: jest.fn(),
        find: jest.fn(),
        updateOne: jest.fn(),
    },
    UserPassProgress: {
        findOneAndUpdate: jest.fn(),
        findOne: jest.fn(),
        updateOne: jest.fn(),
        find: jest.fn(),
        updateMany: jest.fn(),
    },
    User: {
        findById: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findOneAndUpdate: jest.fn(),
        bulkWrite: jest.fn(),
    },
    MysteryBox: {
        findById: jest.fn(),
        findOne: jest.fn(),
    },
    UserInventory: {
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn(),
    },
    Notification: {
        insertMany: jest.fn(),
    },
    DailyPlan: {
        findOne: jest.fn(),
    },
    Journal: {
        findOneAndUpdate: jest.fn(),
    },
    Reward: {
        findById: jest.fn(),
    },
    ProcessedAction: {
        findOne: jest.fn(),
        create: jest.fn(),
        deleteOne: jest.fn(),
    },
}));

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn().mockResolvedValue({ coins: 0, gachaTickets: 0, items: [], levelUps: [] }),
}));

import {
    SeasonPass,
    UserPassProgress,
    User,
    Notification,
    DailyPlan,
    ProcessedAction,
} from '../../models';

const userId = new mongoose.Types.ObjectId().toString();
const seasonId = new mongoose.Types.ObjectId();

const makeCustomTiers = (xpRequired: number) =>
    buildDefaultSeasonTiers('frame_season_1_elite').map((t) => ({
        ...t,
        xpRequired,
    }));

const makeCustomSeason = (overrides: Record<string, unknown> = {}) => ({
    _id: seasonId,
    seasonCode: 'Q4-2026',
    seasonNumber: 1,
    title: 'Mùa 1: Custom Config',
    quarter: 4 as const,
    year: 2026,
    startDate: new Date('2026-09-30T17:00:00.000Z'),
    endDate: new Date('2026-12-31T16:59:59.999Z'),
    themeColor: '#6366F1',
    eliteAvatarFrameId: 'frame_season_1_elite',
    tiers: makeCustomTiers(250),
    quests: buildDefaultSeasonQuests(),
    isSettled: false,
    eliteUnlockCost: 2200,
    eliteFreeVipTier: 6,
    eliteBonusXp: 750,
    vaultMaxDeposit: 500,
    vaultWithdrawLevel: 5,
    vaultLastDays: 3,
    ...overrides,
});

describe('Season Pass Elite Balance, Dynamic Config, Vault & Settlement Fixes', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('should respect custom season.eliteUnlockCost, eliteFreeVipTier, and eliteBonusXp and return exact remainingCoins', async () => {
        const customSeason = makeCustomSeason({
            eliteUnlockCost: 2200,
            eliteFreeVipTier: 6,
            eliteBonusXp: 750,
            tiers: makeCustomTiers(250),
        });
        (SeasonPass.findOneAndUpdate as jest.Mock).mockResolvedValue(customSeason);

        const progressId = new mongoose.Types.ObjectId();
        const unlockedDoc = {
            _id: progressId,
            user: userId,
            seasonPass: seasonId,
            totalPassXp: 0,
            highestLevelReached: 1,
            isEliteUnlocked: true,
            claimedFreeLevels: [],
            claimedEliteLevels: [],
            claimedOverflowChests: 0,
            vaultCoins: 0,
            vaultDepositedTotal: 0,
            vaultWithdrawnTotal: 0,
        };
        const afterXpDoc = {
            ...unlockedDoc,
            totalPassXp: 750,
            highestLevelReached: 4,
            eliteUnlockedVia: 'coins',
        };

        // Paid path (vipTier = 5 < custom eliteFreeVipTier 6)
        (UserPassProgress.findOneAndUpdate as jest.Mock)
            .mockResolvedValueOnce(unlockedDoc) // unlockElitePass ensure
            .mockResolvedValueOnce(unlockedDoc) // unlockElitePass lock
            .mockResolvedValueOnce(unlockedDoc) // awardPassXp ensure
            .mockResolvedValueOnce(afterXpDoc); // awardPassXp pipeline
        (UserPassProgress.updateOne as jest.Mock).mockResolvedValue({ modifiedCount: 1 });
        (User.findById as jest.Mock).mockResolvedValue({ _id: userId, vipTier: 5, coins: 3000 });
        (User.findOneAndUpdate as jest.Mock).mockResolvedValue({ _id: userId, vipTier: 5, coins: 800 });
        (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({ _id: userId, coins: 800 });

        const paidRes = await unlockElitePass(userId);
        expect(User.findOneAndUpdate).toHaveBeenCalledWith(
            { _id: userId, coins: { $gte: 2200 } },
            expect.objectContaining({
                $inc: expect.objectContaining({ coins: -2200 }),
            }),
            { new: true }
        );
        expect(paidRes.remainingCoins).toBe(800);
        expect(paidRes.grantedRewards.passXpAdded).toBe(750);
        expect(paidRes.progress.currentLevel).toBe(4);
        expect(paidRes.progress.xpForNextLevel).toBe(250);

        // VIP free path (vipTier = 6 >= custom eliteFreeVipTier 6)
        jest.clearAllMocks();
        (SeasonPass.findOneAndUpdate as jest.Mock).mockResolvedValue(customSeason);
        (UserPassProgress.findOneAndUpdate as jest.Mock)
            .mockResolvedValueOnce(unlockedDoc)
            .mockResolvedValueOnce(unlockedDoc)
            .mockResolvedValueOnce(unlockedDoc)
            .mockResolvedValueOnce({ ...afterXpDoc, eliteUnlockedVia: 'vip' });
        (UserPassProgress.updateOne as jest.Mock).mockResolvedValue({ modifiedCount: 1 });
        (User.findById as jest.Mock).mockResolvedValue({ _id: userId, vipTier: 6, coins: 1200 });
        (User.findOneAndUpdate as jest.Mock).mockResolvedValueOnce({
            _id: userId,
            unlockedAvatarFrames: ['frame_season_1_elite'],
        });
        (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({ _id: userId, coins: 1200 });

        const vipRes = await unlockElitePass(userId);
        expect(User.findOneAndUpdate).not.toHaveBeenCalledWith(
            expect.objectContaining({ coins: expect.anything() }),
            expect.anything(),
            expect.anything()
        );
        expect(vipRes.remainingCoins).toBe(1200);
        expect(vipRes.grantedRewards.passXpAdded).toBe(750);
    });

    it('should use season.eliteFreeVipTier in getMyProgress so canUnlockEliteFreeByVip matches unlockElitePass', async () => {
        const customSeason = makeCustomSeason({ eliteFreeVipTier: 6 });
        (SeasonPass.findOneAndUpdate as jest.Mock).mockResolvedValue(customSeason);
        (UserPassProgress.findOneAndUpdate as jest.Mock).mockResolvedValue({
            _id: new mongoose.Types.ObjectId(),
            totalPassXp: 0,
            highestLevelReached: 1,
            isEliteUnlocked: false,
            claimedFreeLevels: [],
            claimedEliteLevels: [],
            claimedOverflowChests: 0,
            vaultCoins: 0,
            vaultDepositedTotal: 0,
            vaultWithdrawnTotal: 0,
            questStates: [],
        });

        (User.findById as jest.Mock).mockReturnValueOnce({
            select: jest.fn().mockResolvedValue({ vipTier: 4 }),
        });
        const resVip4 = await getMyProgress(userId, new Date('2026-10-18T10:00:00.000Z'));
        expect(resVip4.canUnlockEliteFreeByVip).toBe(false);

        (User.findById as jest.Mock).mockReturnValueOnce({
            select: jest.fn().mockResolvedValue({ vipTier: 6 }),
        });
        const resVip6 = await getMyProgress(userId, new Date('2026-10-18T10:00:00.000Z'));
        expect(resVip6.canUnlockEliteFreeByVip).toBe(true);
    });

    it('should deposit quest rewardVaultCoins into vaultCoins & vaultDepositedTotal up to custom vaultMaxDeposit and allow withdrawVault at withdrawLevel returning exact remainingCoins', async () => {
        const now = new Date('2026-10-18T10:00:00.000Z');
        const customSeason = makeCustomSeason({
            vaultMaxDeposit: 500,
            vaultWithdrawLevel: 5,
            vaultLastDays: 3,
            tiers: makeCustomTiers(200),
            quests: [
                {
                    questCode: 'custom_vault_quest',
                    title: 'Vault Quest',
                    description: 'Test vault deposit',
                    period: 'daily',
                    activityType: 'task_complete',
                    progressMode: 'inc',
                    targetCount: 1,
                    rewardPassXp: 200,
                    rewardVaultCoins: 300,
                },
            ],
        });
        (SeasonPass.findOneAndUpdate as jest.Mock).mockResolvedValue(customSeason);

        const lockedDoc = {
            _id: new mongoose.Types.ObjectId(),
            totalPassXp: 600, // level 4 with 200 xp/tier
            highestLevelReached: 4,
            vaultCoins: 350,
            vaultDepositedTotal: 350,
            vaultWithdrawnTotal: 0,
            claimedFreeLevels: [],
            claimedEliteLevels: [],
            claimedOverflowChests: 0,
            isEliteUnlocked: false,
            questStates: [{ questCode: 'custom_vault_quest', periodKey: '2026-10-18', progress: 1, isClaimed: true }],
        };
        const afterXpDoc = {
            ...lockedDoc,
            totalPassXp: 800, // level 5 with 200 xp/tier
            highestLevelReached: 5,
        };
        const afterVaultDoc = {
            ...afterXpDoc,
            vaultCoins: 500,
            vaultDepositedTotal: 500,
        };

        (UserPassProgress.findOneAndUpdate as jest.Mock)
            .mockResolvedValueOnce(lockedDoc) // claimQuestReward ensure
            .mockResolvedValueOnce(lockedDoc) // claimQuestReward lock
            .mockResolvedValueOnce(lockedDoc) // awardPassXp ensure
            .mockResolvedValueOnce(afterXpDoc) // awardPassXp pipeline
            .mockResolvedValueOnce(afterVaultDoc); // depositVault pipeline

        const claimRes = await claimQuestReward(userId, 'custom_vault_quest', now);
        expect(claimRes.grantedRewards.vaultCoinsAdded).toBe(150);
        expect(claimRes.progress.vaultCoins).toBe(500);
        expect(claimRes.progress.vaultDepositedTotal).toBe(500);
        expect(claimRes.progress.currentLevel).toBe(5);
        expect(claimRes.progress.xpForNextLevel).toBe(200);

        // Verify awardPassXp pipeline uses custom tier thresholds (200 XP/level), not hardcoded PASS_XP_PER_LEVEL
        const awardPipeline = (UserPassProgress.findOneAndUpdate as jest.Mock).mock.calls[3][1];
        expect(JSON.stringify(awardPipeline)).not.toContain('"$divide":["$totalPassXp",100]');

        // Now withdrawVault at custom withdrawLevel 5 (not in last 3 days)
        (UserPassProgress.findOneAndUpdate as jest.Mock)
            .mockResolvedValueOnce(afterVaultDoc) // withdrawVault ensure
            .mockResolvedValueOnce(afterVaultDoc); // withdrawVault atomic empty-out (new: false)
        (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({ _id: userId, coins: 1500 });

        const withdrawRes = await withdrawVault(userId, now);
        expect(withdrawRes.grantedRewards.coins).toBe(500);
        expect(withdrawRes.remainingCoins).toBe(1500);
        expect(withdrawRes.progress.vaultCoins).toBe(0);
        expect(withdrawRes.progress.vaultWithdrawnTotal).toBe(500);
        expect(withdrawRes.progress.vaultDepositedTotal).toBe(500);
        expect(withdrawRes.progress.xpForNextLevel).toBe(200);
    });

    it('should settle ended season vault without crashing Notification userId validation', async () => {
        const oldSeasonId = new mongoose.Types.ObjectId();
        const u1 = new mongoose.Types.ObjectId();
        const p1 = new mongoose.Types.ObjectId();

        (SeasonPass.find as jest.Mock).mockResolvedValue([
            {
                _id: oldSeasonId,
                seasonCode: 'Q4-2026',
                seasonNumber: 1,
                quarter: 4,
                year: 2026,
                title: 'Mùa 1: Q4/2026',
                endDate: new Date('2026-12-31T16:59:59.999Z'),
                tiers: makeCustomTiers(200),
                isSettled: false,
            },
        ]);
        (SeasonPass.findOneAndUpdate as jest.Mock).mockResolvedValue({ seasonCode: 'Q1-2027' });

        const batch1 = [
            {
                _id: p1,
                user: u1,
                totalPassXp: 1000,
                highestLevelReached: 6,
                isEliteUnlocked: true,
                vaultCoins: 420,
            },
        ];
        (UserPassProgress.find as jest.Mock)
            .mockReturnValueOnce({ limit: jest.fn().mockResolvedValue(batch1) })
            .mockReturnValueOnce({ limit: jest.fn().mockResolvedValue([]) });

        const now = new Date('2027-01-01T00:05:00.000Z');
        await processQuarterTransition(now);

        expect(Notification.insertMany).toHaveBeenCalledTimes(1);
        const insertedNotifs = (Notification.insertMany as jest.Mock).mock.calls[0][0] as Array<Record<string, unknown>>;
        expect(insertedNotifs).toHaveLength(1);
        expect(insertedNotifs[0].userId).toEqual(u1);
        expect(insertedNotifs[0].user).toBeUndefined();

        const validationErr = new RealNotification(insertedNotifs[0]).validateSync();
        expect(validationErr).toBeUndefined();
    });

    it('should support WITHDRAW_VAULT in offlineBatchProcessor idempotently', async () => {
        const now = new Date('2026-12-28T10:00:00.000Z'); // within last 3 days of quarter
        const customSeason = makeCustomSeason({ vaultLastDays: 7 });
        (SeasonPass.findOneAndUpdate as jest.Mock).mockResolvedValue(customSeason);

        const vaultDoc = {
            _id: new mongoose.Types.ObjectId(),
            totalPassXp: 1200, // Level 5 >= custom vaultWithdrawLevel 5
            highestLevelReached: 5,
            isEliteUnlocked: false,
            claimedFreeLevels: [],
            claimedEliteLevels: [],
            claimedOverflowChests: 0,
            vaultCoins: 250,
            vaultDepositedTotal: 250,
            vaultWithdrawnTotal: 0,
        };
        (UserPassProgress.findOneAndUpdate as jest.Mock)
            .mockResolvedValueOnce(vaultDoc)
            .mockResolvedValueOnce(vaultDoc);
        (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({ _id: userId, coins: 750 });

        // 1) Validator accepts WITHDRAW_VAULT
        const parsed = syncOfflineBatchSchema.safeParse({
            actions: [
                {
                    idempotencyKey: 'vault-sync-1',
                    type: 'WITHDRAW_VAULT',
                    clientTimestamp: now.toISOString(),
                    payload: {},
                },
            ],
        });
        expect(parsed.success).toBe(true);

        // 2) Direct processor executes WITHDRAW_VAULT
        await processSingleOfflineAction(
            userId,
            'tester',
            {
                idempotencyKey: 'vault-sync-1',
                type: 'WITHDRAW_VAULT',
                payload: {},
                clientTimestamp: now.toISOString(),
            },
            now
        );
        expect(User.findByIdAndUpdate).toHaveBeenCalledWith(
            userId,
            { $inc: { coins: 250 } },
            { new: true }
        );

        // 3) Controller idempotency skips duplicate idempotencyKey without re-running withdrawVault
        (User.findByIdAndUpdate as jest.Mock).mockClear();
        (ProcessedAction.findOne as jest.Mock).mockResolvedValueOnce({ idempotencyKey: 'vault-sync-1' });
        (DailyPlan.findOne as jest.Mock).mockResolvedValue(null);
        (User.findById as jest.Mock).mockReturnValue({
            select: jest.fn().mockResolvedValue({ _id: userId, coins: 750 }),
        });

        const req = {
            userId,
            user: { username: 'tester' },
            body: {
                actions: [
                    {
                        idempotencyKey: 'vault-sync-1',
                        type: 'WITHDRAW_VAULT',
                        clientTimestamp: now.toISOString(),
                        payload: {},
                    },
                ],
            },
        } as unknown as AuthRequest;
        const jsonMock = jest.fn();
        const res = { json: jsonMock, status: jest.fn().mockReturnThis() } as unknown as Response;

        await syncOfflineBatch(req, res);
        expect(jsonMock).toHaveBeenCalledWith(
            expect.objectContaining({
                results: [{ idempotencyKey: 'vault-sync-1', status: 'duplicate_skipped' }],
            })
        );
        expect(User.findByIdAndUpdate).not.toHaveBeenCalled();
    });
});
