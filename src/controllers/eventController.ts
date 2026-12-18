import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { checkWeeklyRotation, getStartOfWeek, getMiniGameCatalog } from '../services/bossService';
import { executeBossAttackWithOverflow } from '../services/bossDamageService';
import { AppError } from '../middleware/errorHandler';
import { BossEvent } from '../models/BossEvent';
import { BossRecord } from '../models/BossRecord';
import { BossCollection, UserBossCollection } from '../models';
import { User } from '../models';
import { grantAvatarFrameToUser, pickLeastOwnedEventFrame } from '../services/avatarFrameService';
import type { GrantAvatarFrameResultDTO } from '../shared/avatarFrame';

export const getActiveBosses = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        await checkWeeklyRotation(); // Lazy rotation

        const currentWeekStart = getStartOfWeek();
        const activeBossDocs = await BossEvent.find({
            $or: [
                { status: 'active' },
                { status: 'completed', weekActivatedAt: { $gte: currentWeekStart } },
            ],
        }).populate('collectionId', 'themeColor title iconEmoji');

        const miniGames = await getMiniGameCatalog();
        const enabledMiniGames = miniGames.filter((g) => g.enabled).map((g) => g.key);

        if (activeBossDocs.length === 0) {
            res.json({ activeBosses: [], userRecords: [], enabledMiniGames });
            return;
        }

        const result = await Promise.all(activeBossDocs.map(async (bossDoc) => {
            const boss = bossDoc.toObject() as any;
            if (bossDoc.collectionId && (bossDoc.collectionId as any).themeColor) {
                boss.colorBg = (bossDoc.collectionId as any).themeColor;
                boss.collectionInfo = bossDoc.collectionId;
            }

            let userRecord = await BossRecord.findOne({ eventId: boss._id, userId: req.userId });
            if (!userRecord) {
                userRecord = await BossRecord.create({ eventId: boss._id, userId: req.userId });
            }

            return { boss, userRecord };
        }));

        res.json({
            activeBosses: result.map(r => r.boss),
            userRecords: result.map(r => r.userRecord),
            enabledMiniGames,
        });
    } catch (error) {
        console.error('Failed to get active bosses:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const animateBossDamage = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const activeBoss = await BossEvent.findOne({ status: 'active' });
        if (!activeBoss) { res.status(404).json({ error: 'No active boss found' }); return; }

        const userRecord = await BossRecord.findOne({ eventId: activeBoss._id, userId: req.userId });
        if (!userRecord) { res.status(404).json({ error: 'User record not found' }); return; }

        const animatedDamage = userRecord.pendingDamageAnimation;
        userRecord.pendingDamageAnimation = 0;
        await userRecord.save();

        res.json({ success: true, animatedDamage });
    } catch (error) {
        console.error('Failed to animate boss damage:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const attackBoss = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { bossId, miniGameType, miniGameResult, usePercentage, questionIndex, answerIndex } = req.body;

        if (!bossId) {
            res.status(400).json({ error: 'bossId is required' });
            return;
        }

        const validPercentages = [0.25, 0.5, 0.75, 1.0];
        if (!validPercentages.includes(usePercentage)) {
            res.status(400).json({ error: 'Invalid usePercentage. Must be 0.25, 0.5, 0.75, or 1.0' });
            return;
        }

        const result = await executeBossAttackWithOverflow({
            userId: req.userId!,
            bossId,
            miniGameType,
            miniGameResult,
            usePercentage,
            questionIndex,
            answerIndex,
        });

        res.json(result);
    } catch (error) {
        if (error instanceof AppError) {
            res.status(error.statusCode).json({ error: error.message });
            return;
        }
        console.error('Failed to attack boss:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const getBossQuiz = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { bossId } = req.query;
        if (!bossId) { res.status(400).json({ error: 'bossId query param required' }); return; }

        const activeBoss = await BossEvent.findOne({ _id: bossId as string, status: 'active' });
        if (!activeBoss || !activeBoss.miniGameQuestions || activeBoss.miniGameQuestions.length === 0) {
            res.status(404).json({ error: 'No quiz questions available' });
            return;
        }
        const randomIndex = Math.floor(Math.random() * activeBoss.miniGameQuestions.length);
        const question = activeBoss.miniGameQuestions[randomIndex];
        // KHÔNG trả về correctIndex để tránh client cheat
        res.json({
            questionIndex: randomIndex,
            question: question.question,
            options: question.options,
        });
    } catch (error) {
        console.error('Failed to get boss quiz:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const getBossCollections = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const collections = await BossCollection.find({ isActive: true }).sort({ year: 1, month: 1 });

        const result = await Promise.all(collections.map(async (col) => {
            const bosses = await BossEvent.find(
                { collectionId: col._id },
                '_id title description secretDescription avatarImageUrl status loreTitle loreContent isLimited colorBg colorIcon weekActivatedAt updatedAt'
            );
            let userCol = await UserBossCollection.findOne({ userId: req.userId, collectionId: col._id });
            if (!userCol) {
                userCol = await UserBossCollection.create({
                    userId: req.userId, collectionId: col._id,
                    unlockedBosses: [], isCompleted: false, bonusTicketsClaimed: false
                });
            }

            return {
                collection: col,
                bosses: bosses.map(b => ({
                    _id: b._id,
                    title: b.title,
                    description: b.description,
                    secretDescription: b.secretDescription,
                    avatarImageUrl: b.avatarImageUrl,
                    status: b.status,
                    loreTitle: b.loreTitle,
                    loreContent: b.loreContent,
                    isLimited: b.isLimited,
                    colorBg: b.colorBg,
                    colorIcon: b.colorIcon,
                    weekActivatedAt: b.weekActivatedAt,
                    updatedAt: b.updatedAt,
                    isUnlocked: userCol!.unlockedBosses.some(id => id.toString() === b._id.toString()),
                })),
                userProgress: {
                    unlockedCount: userCol.unlockedBosses.length,
                    totalCount: bosses.length,
                    isCompleted: userCol.isCompleted,
                    bonusTicketsClaimed: userCol.bonusTicketsClaimed,
                    completedAt: userCol.completedAt,
                },
            };
        }));

        res.json({ collections: result });
    } catch (error) {
        console.error('Failed to get boss collections:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
};

export const claimCollectionReward = async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { id } = req.params;
        const collection = await BossCollection.findById(id);
        if (!collection) { res.status(404).json({ error: 'Collection not found' }); return; }

        const user = await User.findById(req.userId).select('_id');
        if (!user) { res.status(404).json({ error: 'User not found' }); return; }

        const claimedCol = await UserBossCollection.findOneAndUpdate(
            { userId: req.userId, collectionId: id, isCompleted: true, bonusTicketsClaimed: false },
            { $set: { bonusTicketsClaimed: true } },
            { new: true }
        );
        if (!claimedCol) {
            const existing = await UserBossCollection.findOne({ userId: req.userId, collectionId: id });
            if (!existing || !existing.isCompleted) {
                res.status(400).json({ error: 'Collection not completed yet' }); return;
            }
            res.status(400).json({ error: 'Reward already claimed' }); return;
        }

        if (collection.bonusTickets > 0) {
            await User.findByIdAndUpdate(req.userId, { $inc: { gachaTickets: collection.bonusTickets } });
        }

        let targetFrameId = collection.rewardFrameId?.trim() || null;
        if (!targetFrameId) {
            const picked = await pickLeastOwnedEventFrame(['legend', 'epic']);
            targetFrameId = picked?.frameId ?? null;
        }
        let frameResult: GrantAvatarFrameResultDTO | null = null;
        if (targetFrameId) {
            frameResult = await grantAvatarFrameToUser(
                req.userId!,
                targetFrameId,
                `Hoàn thành Bộ Sưu Tập ${collection.title}`
            );
        }

        res.json({
            success: true,
            ticketsGranted: collection.bonusTickets,
            ...(frameResult?.granted ? { frameReward: frameResult.frame } : {}),
            ...(frameResult?.convertedDuplicate && frameResult.conversion
                ? {
                      duplicateConversion: {
                          frameName: frameResult.frame.name,
                          rarity: frameResult.frame.rarity,
                          reward: frameResult.conversion,
                      },
                  }
                : {}),
        });
    } catch (error) {
        console.error('Failed to claim collection reward:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
};
