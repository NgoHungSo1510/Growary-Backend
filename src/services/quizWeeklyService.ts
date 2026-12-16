import mongoose from 'mongoose';
import { QuizWeeklyAutoConfigDTO, QuizWeeklyRewardTierDTO, QuizWeeklyRewardsDTO } from '@shared';
import { QuizEvent, IQuizEvent, QuizAttempt, MysteryBox, IMysteryBox, User, IUser, SystemConfig } from '../models';
import { IQuizWeeklyRewards, IQuizWeeklyRewardTier } from '../models/QuizEvent';
import { AppError } from '../middleware/errorHandler';
import { upsertOrIncrementInventoryItem } from '../utils/inventoryUpsertHelper';
import { notifyRewardReceived } from './rewardNotificationService';
import { processLevelUp } from './levelService';
import { mapGachaRarityToBoxRarity } from './gachaTierService';
import { syncQuizEventStatuses } from './quizEventLifecycleService';

const QUIZ_WEEKLY_CONFIG_KEY = 'quiz_weekly_auto_rotate';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DEFAULT_WEEKLY_AUTO_CONFIG: QuizWeeklyAutoConfigDTO = {
    autoRotateWeekly: false,
    defaultAttemptsPerDay: 3,
    defaultQuestionsPerAttempt: 5,
    defaultRewardPerCorrect: 50,
};
const RARITY_COLOR_MAP: Record<string, string> = {
    legendary: '#F59E0B', legend: '#F59E0B', epic: '#A855F7', rare: '#3B82F6', common: '#94A3B8', normal: '#94A3B8',
};
const FALLBACK_WEEKLY_REWARDS: QuizWeeklyRewardsDTO = {
    top1: { box: { name: 'Rương Sử Thi Ma Thuật', rarity: 'epic', color: '#A855F7' }, coins: 1500, xp: 500, tickets: 3 },
    top2: { box: { name: 'Rương Thần Bí Hoàng Kim', rarity: 'rare', color: '#3B82F6' }, coins: 1000, xp: 250, tickets: 1 },
    top3: { box: { name: 'Rương Gỗ Rừng Sâu', rarity: 'common', color: '#94A3B8' }, coins: 500, xp: 100, tickets: 0 },
};

export interface QuizWeekRange { weekStart: string; weekEnd: string; startTime: Date; endTime: Date; }
export interface CreateWeeklyQuizOptions {
    title?: string; description?: string; rewardPerCorrect?: number; maxAttemptsPerUser?: number;
    attemptCooldownHours?: number; questionsPerAttempt?: number; weeklyRewards?: QuizWeeklyRewardsDTO;
}
export interface WeeklyQuizWinnerDTO { rank: number; userId: string; score: number; boxName: string; }
export interface DistributeWeeklyQuizResult { eventId: string; distributedCount: number; winners: WeeklyQuizWinnerDTO[]; }
interface WeeklyWinnerAggDoc { _id: mongoose.Types.ObjectId; totalScore: number; bestStreak: number; lastCompletedAt?: Date; }

function normalizeAutoConfig(raw: Partial<QuizWeeklyAutoConfigDTO> | null | undefined): QuizWeeklyAutoConfigDTO {
    const clamp = (val: unknown, fb: number, min: number, max: number): number =>
        typeof val === 'number' && Number.isFinite(val) ? Math.min(max, Math.max(min, Math.round(val))) : fb;
    return {
        autoRotateWeekly: Boolean(raw?.autoRotateWeekly ?? DEFAULT_WEEKLY_AUTO_CONFIG.autoRotateWeekly),
        defaultAttemptsPerDay: clamp(raw?.defaultAttemptsPerDay, DEFAULT_WEEKLY_AUTO_CONFIG.defaultAttemptsPerDay, 1, 20),
        defaultQuestionsPerAttempt: clamp(raw?.defaultQuestionsPerAttempt, DEFAULT_WEEKLY_AUTO_CONFIG.defaultQuestionsPerAttempt, 1, 20),
        defaultRewardPerCorrect: clamp(raw?.defaultRewardPerCorrect, DEFAULT_WEEKLY_AUTO_CONFIG.defaultRewardPerCorrect, 1, 1000),
    };
}

type AnyWeeklyRewardTier = IQuizWeeklyRewardTier | QuizWeeklyRewardTierDTO;
type AnyWeeklyRewards = IQuizWeeklyRewards | QuizWeeklyRewardsDTO;

function isDuplicateKeyError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    if (Reflect.get(error, 'code') === 11000) return true;
    const cause = Reflect.get(error, 'cause');
    return typeof cause === 'object' && cause !== null && Reflect.get(cause, 'code') === 11000;
}

function pickTierBox(list: IMysteryBox[], fb: QuizWeeklyRewardTierDTO['box']): QuizWeeklyRewardTierDTO['box'] {
    if (list.length === 0) return fb;
    const chosen = list[Math.floor(Math.random() * list.length)];
    return { boxId: chosen._id.toString(), name: chosen.name, rarity: chosen.rarity, color: RARITY_COLOR_MAP[chosen.rarity] ?? fb.color };
}

async function resolveBoxIdForTier(tier: AnyWeeklyRewardTier): Promise<string | mongoose.Types.ObjectId | undefined> {
    if (tier.box?.boxId) return tier.box.boxId;
    const mappedRarity = mapGachaRarityToBoxRarity(tier.box?.rarity);
    const matchingBox = await MysteryBox.findOne({ isActive: true, rarity: mappedRarity });
    if (matchingBox) return matchingBox._id;
    const anyBox = await MysteryBox.findOne({ isActive: true });
    return anyBox?._id;
}

/**
 * Computes Monday 00:00:00.000 VN to Sunday 23:59:59.999 VN bounds for the given date.
 * @param referenceDate - Reference timestamp (defaults to now)
 * @returns ISO date strings (YYYY-MM-DD) and UTC Date bounds for the week
 */
export function getQuizWeekRange(referenceDate: Date = new Date()): QuizWeekRange {
    const vnTime = new Date(referenceDate.getTime() + VN_OFFSET_MS);
    const day = vnTime.getUTCDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const mondayVn = new Date(Date.UTC(vnTime.getUTCFullYear(), vnTime.getUTCMonth(), vnTime.getUTCDate() + diffToMonday, 0, 0, 0, 0));
    const sundayVn = new Date(Date.UTC(mondayVn.getUTCFullYear(), mondayVn.getUTCMonth(), mondayVn.getUTCDate() + 6, 23, 59, 59, 999));
    return {
        weekStart: mondayVn.toISOString().split('T')[0],
        weekEnd: sundayVn.toISOString().split('T')[0],
        startTime: new Date(mondayVn.getTime() - VN_OFFSET_MS),
        endTime: new Date(sundayVn.getTime() - VN_OFFSET_MS),
    };
}

/**
 * Reads the Admin-configured weekly quiz auto-rotation defaults from SystemConfig.
 * @returns Normalized QuizWeeklyAutoConfigDTO
 */
export async function getQuizWeeklyAutoConfig(): Promise<QuizWeeklyAutoConfigDTO> {
    if (!SystemConfig || typeof SystemConfig.findOne !== 'function') return { ...DEFAULT_WEEKLY_AUTO_CONFIG };
    const doc = await SystemConfig.findOne({ key: QUIZ_WEEKLY_CONFIG_KEY });
    if (!doc?.value) return { ...DEFAULT_WEEKLY_AUTO_CONFIG };
    try {
        return normalizeAutoConfig(JSON.parse(doc.value) as Partial<QuizWeeklyAutoConfigDTO>);
    } catch {
        return { ...DEFAULT_WEEKLY_AUTO_CONFIG };
    }
}

/**
 * Persists updated weekly quiz auto-rotation configuration in SystemConfig.
 * @param input - New weekly auto-rotate configuration values
 * @returns Normalized saved QuizWeeklyAutoConfigDTO
 */
export async function updateQuizWeeklyAutoConfig(input: QuizWeeklyAutoConfigDTO): Promise<QuizWeeklyAutoConfigDTO> {
    const normalized = normalizeAutoConfig(input);
    await SystemConfig.findOneAndUpdate(
        { key: QUIZ_WEEKLY_CONFIG_KEY },
        { value: JSON.stringify(normalized) },
        { upsert: true, new: true }
    );
    return normalized;
}

/**
 * Picks active MysteryBoxes matching Top 1 (epic/legendary), Top 2 (rare), and Top 3 (common)
 * alongside currency rewards matching Gacha weekly tiers.
 * @returns Generated QuizWeeklyRewardsDTO payload
 */
export async function generateQuizWeeklyRewards(): Promise<QuizWeeklyRewardsDTO> {
    try {
        const [epicBoxes, rareBoxes, commonBoxes] = await Promise.all([
            MysteryBox.find({ isActive: true, rarity: { $in: ['epic', 'legendary'] } }),
            MysteryBox.find({ isActive: true, rarity: 'rare' }),
            MysteryBox.find({ isActive: true, rarity: { $in: ['common', 'normal'] } }),
        ]);
        return {
            top1: { ...FALLBACK_WEEKLY_REWARDS.top1, box: pickTierBox(epicBoxes, FALLBACK_WEEKLY_REWARDS.top1.box) },
            top2: { ...FALLBACK_WEEKLY_REWARDS.top2, box: pickTierBox(rareBoxes, FALLBACK_WEEKLY_REWARDS.top2.box) },
            top3: { ...FALLBACK_WEEKLY_REWARDS.top3, box: pickTierBox(commonBoxes, FALLBACK_WEEKLY_REWARDS.top3.box) },
        };
    } catch {
        return FALLBACK_WEEKLY_REWARDS;
    }
}

/**
 * Safely creates a weekly QuizEvent for the current VN week.
 * Never creates or un-pauses if autoRotateWeekly=false (unless forceManual=true),
 * if any weekly event already exists for weekStart (including paused/completed),
 * or if another unexpired active contest is currently running.
 * @param now - Reference timestamp
 * @param forceManual - True when triggered explicitly by Admin
 * @param options - Optional custom fields and rewards from Admin
 * @returns Newly created QuizEvent or null when skipped by guards
 */
export async function createWeeklyQuizEventForCurrentWeek(
    now: Date = new Date(),
    forceManual: boolean = false,
    options?: CreateWeeklyQuizOptions
): Promise<IQuizEvent | null> {
    const autoConfig = await getQuizWeeklyAutoConfig();
    if (!forceManual && !autoConfig.autoRotateWeekly) return null;

    const { weekStart, weekEnd, startTime, endTime } = getQuizWeekRange(now);
    const existingWeekly = await QuizEvent.findOne({ isWeekly: true, weekStart });
    if (existingWeekly) {
        if (forceManual) throw new AppError(409, 'Tuần hiện tại đã có cuộc thi Quiz tuần.', 'QUIZ_WEEKLY_ALREADY_EXISTS');
        return null;
    }

    await syncQuizEventStatuses(now);
    const activeConflict = await QuizEvent.findOne({ status: 'active' });
    if (activeConflict) {
        if (forceManual) {
            throw new AppError(409, 'Đang có cuộc thi Quiz khác đang hoạt động. Vui lòng tạm dừng hoặc kết thúc cuộc thi hiện tại trước khi tạo cuộc thi tuần.', 'QUIZ_ACTIVE_EVENT_CONFLICT');
        }
        return null;
    }

    const weeklyRewards = options?.weeklyRewards ?? (await generateQuizWeeklyRewards());
    try {
        return await QuizEvent.create({
            title: options?.title?.trim() || `Đấu Trường Tri Thức Tuần (${weekStart})`,
            description: options?.description ?? 'Cuộc thi Quiz hàng tuần — Đua Top 1–2–3 nhận Rương Thần Bí, Xu, EXP và Vé Gacha!',
            startTime, endTime, status: 'active',
            colorBg: '#4F46E5', colorIcon: '#FDE047', iconName: 'emoji-events',
            rewardPerCorrect: options?.rewardPerCorrect ?? autoConfig.defaultRewardPerCorrect,
            maxAttemptsPerUser: options?.maxAttemptsPerUser ?? autoConfig.defaultAttemptsPerDay,
            attemptCooldownHours: options?.attemptCooldownHours ?? 24,
            questionsPerAttempt: options?.questionsPerAttempt ?? autoConfig.defaultQuestionsPerAttempt,
            isWeekly: true, weekStart, weekEnd, weeklyRewards, isDistributed: false, distributedAt: null,
        });
    } catch (error: unknown) {
        if (isDuplicateKeyError(error)) {
            if (forceManual) throw new AppError(409, 'Tuần hiện tại đã có cuộc thi Quiz tuần.', 'QUIZ_WEEKLY_ALREADY_EXISTS');
            return null;
        }
        throw error;
    }
}

/**
 * Atomically locks and distributes Top 1–2–3 weekly quiz rewards (coins, XP, tickets,
 * MysteryBox in UserInventory, and mailbox notification). Strictly idempotent.
 * @param eventId - Optional target QuizEvent ID; defaults to latest pending started weekly contest
 * @param now - Reference timestamp used when selecting a started weekly contest without eventId
 * @returns Distribution summary or null if already distributed / not found
 */
export async function distributeWeeklyQuizRewards(
    eventId?: string,
    now: Date = new Date()
): Promise<DistributeWeeklyQuizResult | null> {
    const filter: Record<string, unknown> = eventId
        ? { _id: eventId, isDistributed: { $ne: true } }
        : { isWeekly: true, isDistributed: { $ne: true }, status: { $ne: 'paused' }, startTime: { $lte: now } };

    const locked = await QuizEvent.findOneAndUpdate(
        filter,
        { $set: { isDistributed: true, distributedAt: now, status: 'completed' } },
        eventId ? { new: true } : { new: true, sort: { endTime: -1 } }
    );
    if (!locked) return null;

    const weeklyRewards: AnyWeeklyRewards = locked.weeklyRewards ?? (await generateQuizWeeklyRewards());
    const topAgg = (await QuizAttempt.aggregate([
        { $match: { quizEvent: locked._id, status: 'completed' } },
        {
            $group: {
                _id: '$user',
                totalScore: { $sum: '$score' },
                bestStreak: { $max: '$maxStreak' },
                lastCompletedAt: { $max: { $ifNull: ['$completedAt', '$updatedAt'] } },
            },
        },
        { $sort: { totalScore: -1, bestStreak: -1, lastCompletedAt: 1 } },
        { $limit: 3 },
    ])) as WeeklyWinnerAggDoc[];
    if (topAgg.length === 0) return { eventId: locked._id.toString(), distributedCount: 0, winners: [] };

    const users = await User.find({ _id: { $in: topAgg.map((e) => e._id) } });
    const userMap = new Map<string, IUser>(users.map((u) => [u._id.toString(), u]));
    const tierByRank: Record<number, AnyWeeklyRewardTier> = { 1: weeklyRewards.top1, 2: weeklyRewards.top2, 3: weeklyRewards.top3 };
    const winners: WeeklyQuizWinnerDTO[] = [];

    for (let i = 0; i < topAgg.length; i++) {
        const entry = topAgg[i];
        const rank = i + 1;
        const rewardTier = tierByRank[rank];
        const user = userMap.get(entry._id.toString());
        if (!user || !rewardTier) continue;

        try {
            const xpToAdd = rewardTier.xp || 0;
            user.coins = (user.coins || 0) + (rewardTier.coins || 0);
            user.currentPoints = (user.currentPoints || 0) + xpToAdd;
            user.totalPointsEarned = (user.totalPointsEarned || 0) + xpToAdd;
            user.gachaTickets = (user.gachaTickets || 0) + (rewardTier.tickets || 0);
            if (xpToAdd > 0) await processLevelUp(user, xpToAdd);
            await user.save();

            const boxIdToGrant = await resolveBoxIdForTier(rewardTier);
            if (boxIdToGrant) {
                await upsertOrIncrementInventoryItem({ userId: user._id, itemType: 'mystery_box', mysteryBoxId: boxIdToGrant, quantity: 1 });
            }

            const boxName = rewardTier.box?.name || 'Rương Thưởng';
            await notifyRewardReceived({
                userId: user._id.toString(),
                title: `🏆 Vinh Danh Top ${rank} Đua Top Quiz Tuần!`,
                message: `Chúc mừng bạn đạt Top ${rank} "${locked.title}" với ${entry.totalScore} điểm!\nPhần thưởng đã gửi vào Kho Đồ:\n+ ${boxName}\n+ ${rewardTier.coins} Xu\n+ ${rewardTier.xp} EXP\n+ ${rewardTier.tickets} Vé Gacha!`,
                relatedId: locked._id.toString(),
            });
            winners.push({ rank, userId: user._id.toString(), score: entry.totalScore, boxName });
        } catch (error) {
            console.error(`❌ [QuizWeeklyService] Lỗi trao thưởng Top ${rank} cho user ${entry._id.toString()}:`, error);
        }
    }

    return { eventId: locked._id.toString(), distributedCount: winners.length, winners };
}

/**
 * Lazily settles all past ended weekly quiz contests that have not yet been distributed,
 * skipping any paused contests.
 * @param now - Reference timestamp for evaluating endTime
 * @returns Count of settled weekly quiz contests
 */
export async function settlePendingWeeklyQuizEvents(now: Date = new Date()): Promise<number> {
    if (!QuizEvent || typeof QuizEvent.find !== 'function') return 0;
    const pendingEvents = await QuizEvent.find({
        isWeekly: true,
        isDistributed: { $ne: true },
        endTime: { $lte: now },
        status: { $ne: 'paused' },
    });

    let settledCount = 0;
    for (const ev of pendingEvents) {
        try {
            if ((await distributeWeeklyQuizRewards(ev._id.toString(), now)) !== null) settledCount++;
        } catch (error) {
            console.error(`❌ [QuizWeeklyService] Lỗi Lazy Settlement cho QuizEvent ${ev._id.toString()}:`, error);
        }
    }
    return settledCount;
}
