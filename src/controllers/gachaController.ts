import { Response, NextFunction } from 'express';
import { GachaItem, GachaHistory, User, Voucher } from '../models';
import { AuthRequest } from '../middleware/auth';
import { v4 as uuidv4 } from 'uuid';
import { processLevelUp } from '../services/levelService';
import * as gachaRevampService from '../services/gachaRevampService';
import * as seasonPassHooks from '../services/seasonPassHooks';
import { evaluateUserGachaTierDecay } from '../services/gachaTierService';
import {
    buildKeyProgress,
    getGachaTierKeyConfig,
    selectGachaSpinItem,
} from '../services/gachaKeyService';
import {
    formatGachaItemDTO,
    grantGachaWarehouseReward,
    loadRewardFrameMap,
} from '../services/gachaWheelAdminService';
import { grantAvatarFrameToUser } from '../services/avatarFrameService';
import { GachaItemRarity, GrantAvatarFrameResultDTO } from '@shared';

function seededRandom(seed: number) {
    const x = Math.sin(seed) * 10000;
    return x - Math.floor(x);
}

function shuffleDaily<T>(array: T[]): T[] {
    const today = new Date();
    let seed = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
    const shuffled = [...array];
    let currentIndex = shuffled.length;
    let randomIndex: number;
    while (currentIndex !== 0) {
        randomIndex = Math.floor(seededRandom(seed++) * currentIndex);
        currentIndex--;
        [shuffled[currentIndex], shuffled[randomIndex]] = [
            shuffled[randomIndex],
            shuffled[currentIndex],
        ];
    }
    return shuffled;
}

/**
 * Lấy danh sách item gacha theo tier hiện tại của user.
 */
export const getGachaItems = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const user = await User.findById(req.userId);
        if (!user) {
            res.status(404).json({ error: 'User not found' });
            return;
        }
        await evaluateUserGachaTierDecay(user);
        let items = await GachaItem.find({ isActive: true, tier: user.gachaTier })
            .populate('rewardId mysteryBoxId specialItemId')
            .lean();
        if (items.length === 0 && user.gachaTier > 1) {
            const highestItem = await GachaItem.findOne({ isActive: true }).sort({ tier: -1 }).lean();
            if (highestItem) {
                items = await GachaItem.find({ isActive: true, tier: highestItem.tier })
                    .populate('rewardId mysteryBoxId specialItemId')
                    .lean();
            }
        }
        const frameMap = await loadRewardFrameMap(items);
        const formattedItems = shuffleDaily(items.map((item) => formatGachaItemDTO(item, frameMap)));
        const keyConfig = await getGachaTierKeyConfig();
        const keyProgress = buildKeyProgress(user.gachaTier, user.gachaSpinsInTier || 0, keyConfig);
        res.json({ items: formattedItems, currentTier: user.gachaTier, keyProgress });
    } catch (error) {
        next(error);
    }
};

/**
 * Lấy sự kiện Gacha tuần hiện tại.
 */
export const getWeeklyEvent = async (
    _req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const event = await gachaRevampService.getOrCreateCurrentWeeklyEvent();
        res.json({ event });
    } catch (error) {
        next(error);
    }
};

/**
 * Lấy bảng xếp hạng tuần và Vinh danh tuần trước.
 */
export const getLeaderboard = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const weekStart = req.query.weekStart as string | undefined;
        const limit = Number(req.query.limit) || 10;
        const weekRange = gachaRevampService.getCurrentWeekRange();
        const topUsers = await gachaRevampService.getWeeklyLeaderboard(weekStart, limit);
        const hallOfFame = await gachaRevampService.getHallOfFame();
        const communityAchievements = await gachaRevampService.getCommunityAchievements(limit);

        let currentUser = topUsers.find((u) => u.userId === req.userId);
        if (!currentUser && req.userId) {
            currentUser = await gachaRevampService.getCurrentUserLeaderboardEntry(req.userId, weekStart);
        }

        res.json({
            currentWeek: {
                weekStart: weekStart || weekRange.weekStart,
                weekEnd: weekRange.weekEnd,
                topUsers,
                currentUser,
            },
            hallOfFame,
            communityAchievements,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Lịch sử quay thưởng có hỗ trợ lọc rarity và phân trang.
 */
export const getGachaHistory = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const rarity = req.query.rarity as string | undefined;
        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
        const from = req.query.from as string | undefined;
        const to = req.query.to as string | undefined;

        const filter: Record<string, unknown> = { userId: req.userId };
        if (rarity) {
            filter['itemDetails.rarity'] = rarity;
        }
        if (from || to) {
            const dateFilter: Record<string, Date> = {};
            if (from) dateFilter.$gte = new Date(from);
            if (to) dateFilter.$lte = new Date(to);
            filter.createdAt = dateFilter;
        }

        const totalCount = await GachaHistory.countDocuments(filter);
        const history = await GachaHistory.find(filter)
            .sort({ createdAt: -1 })
            .skip((page - 1) * limit)
            .limit(limit);

        res.json({
            history,
            totalCount,
            page,
            hasMore: page * limit < totalCount,
        });
    } catch (error) {
        next(error);
    }
};

/**
 * Thực hiện quay Gacha vòng quay may mắn.
 */
export const spinGacha = async (
    req: AuthRequest,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const user = await User.findById(req.userId);
        if (!user) {
            res.status(404).json({ error: 'User not found' });
            return;
        }
        await evaluateUserGachaTierDecay(user);
        if (user.gachaTickets < 1) {
            res.status(400).json({ error: 'Not enough gacha tickets' });
            return;
        }

        let availableItems = await GachaItem.find({
            isActive: true,
            tier: user.gachaTier,
        }).populate('rewardId mysteryBoxId specialItemId');

        if (availableItems.length === 0 && user.gachaTier > 1) {
            const highestItem = await GachaItem.findOne({ isActive: true }).sort({ tier: -1 }).lean();
            if (highestItem) {
                availableItems = await GachaItem.find({
                    isActive: true,
                    tier: highestItem.tier,
                }).populate('rewardId mysteryBoxId specialItemId');
            }
        }

        if (availableItems.length === 0) {
            res.status(400).json({ error: 'No items available in the gacha pool' });
            return;
        }

        const keyConfig = await getGachaTierKeyConfig();
        const nextSpin = (user.gachaSpinsInTier || 0) + 1;
        const { selectedItem, triggeredPity, isKeyItem } = selectGachaSpinItem(
            availableItems,
            user.gachaTier,
            nextSpin,
            keyConfig
        );

        user.gachaTickets -= 1;
        let grantedItemDetails: Record<string, unknown> | null = null;

        if (selectedItem.type === 'coins' && selectedItem.value) {
            user.coins += selectedItem.value;
        } else if (selectedItem.type === 'xp' && selectedItem.value) {
            user.currentPoints += selectedItem.value;
            user.totalPointsEarned += selectedItem.value;
            await processLevelUp(user, selectedItem.value);
        } else if (selectedItem.type === 'tickets' && selectedItem.value) {
            user.gachaTickets += selectedItem.value;
        } else if (selectedItem.type === 'item' && selectedItem.rewardId) {
            const reward = selectedItem.rewardId as unknown as {
                _id: string;
                title?: string;
            };
            const code = `GACHA-${uuidv4().substring(0, 8).toUpperCase()}`;
            const voucher = new Voucher({
                code,
                reward: reward._id,
                user: user._id,
                status: 'active',
                pointCostSnapshot: 0,
                rewardTitleSnapshot: reward.title || selectedItem.name,
            });
            await voucher.save();
            grantedItemDetails = reward;
        } else if (selectedItem.type === 'mystery_box' || selectedItem.type === 'special_item') {
            const warehouseResult = await grantGachaWarehouseReward(user._id.toString(), selectedItem);
            grantedItemDetails = {
                ...warehouseResult,
                itemType: selectedItem.type,
                rewardForm: selectedItem.rewardForm,
                quantity: selectedItem.quantity ?? 1,
            };
        }

        let tierUpgraded = false;
        if (
            isKeyItem &&
            selectedItem.tier === user.gachaTier &&
            user.gachaTier < keyConfig.maxTier
        ) {
            user.gachaTier += 1;
            user.gachaSpinsInTier = 0;
            user.gachaTierEnteredAt = new Date();
            tierUpgraded = true;
        } else {
            user.gachaSpinsInTier = nextSpin;
        }

        await user.save();
        const keyProgress = buildKeyProgress(user.gachaTier, user.gachaSpinsInTier || 0, keyConfig);

        let frameGrant: GrantAvatarFrameResultDTO | null = null;
        if (selectedItem.rewardFrameId) {
            const sourceLabel = selectedItem.isTierKey
                ? `Chìa Khóa Tầng ${selectedItem.tier} Vòng Quay`
                : `Vòng Quay Tầng ${selectedItem.tier}`;
            frameGrant = await grantAvatarFrameToUser(
                user._id.toString(),
                selectedItem.rewardFrameId,
                sourceLabel
            );
        }

        const wonItemFrameMap = frameGrant?.frame
            ? new Map([[frameGrant.frame.frameId, frameGrant.frame]])
            : await loadRewardFrameMap([selectedItem]);
        const wonItemDto = formatGachaItemDTO(selectedItem, wonItemFrameMap);

        await GachaHistory.create({
            userId: user._id,
            gachaItemId: selectedItem._id,
            itemDetails: {
                name: selectedItem.name,
                type: selectedItem.type,
                value: selectedItem.value ?? selectedItem.quantity ?? 1,
                rarity: selectedItem.rarity,
                tier: selectedItem.tier,
                rewardForm: selectedItem.rewardForm,
                imageUrl: wonItemDto.imageUrl,
            },
        });

        // Record spin score for weekly leaderboard
        const scoreGained = gachaRevampService.calculateGachaPoints(
            selectedItem.rarity as GachaItemRarity,
            tierUpgraded
        );
        try {
            await gachaRevampService.recordSpinScore(
                user._id,
                selectedItem.rarity as GachaItemRarity,
                tierUpgraded
            );
        } catch (scoreErr) {
            console.error('Error recording gacha spin score:', scoreErr);
        }

        const coinsWon = selectedItem.type === 'coins' ? (selectedItem.value || 0) : 0;
        const xpWon = selectedItem.type === 'xp' ? (selectedItem.value || 0) : 0;
        await seasonPassHooks.onGachaSpun(user._id.toString(), coinsWon, xpWon);

        const conv = frameGrant?.convertedDuplicate ? frameGrant.conversion : undefined;
        res.json({
            success: true,
            wonItem: wonItemDto,
            grantedItemDetails,
            tierUpgraded,
            triggeredPity,
            scoreGained,
            keyProgress,
            frameGrant,
            newStats: {
                coins: user.coins + (conv?.coins ?? 0),
                xp: user.xp + (conv?.xp ?? 0),
                gachaTickets: user.gachaTickets + (conv?.tickets ?? 0),
                gachaTier: user.gachaTier,
                gachaSpinsInTier: user.gachaSpinsInTier ?? 0,
            },
        });
    } catch (error) {
        next(error);
    }
};
