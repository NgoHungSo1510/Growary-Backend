import mongoose from 'mongoose';
import { QuizWeeklyAutoConfigDTO, QuizWeeklyRewardTierDTO, QuizWeeklyRewardsDTO } from '@shared';
import { QuizEvent, IQuizEvent, QuizAttempt, MysteryBox, User, IUser, SystemConfig } from '../models';
import { IQuizWeeklyRewards, IQuizWeeklyRewardTier } from '../models/QuizEvent';
import { AppError } from '../middleware/errorHandler';
import { upsertOrIncrementInventoryItem } from '../utils/inventoryUpsertHelper';
import { notifyRewardReceived } from './rewardNotificationService';
import { processLevelUp } from './levelService';
import { mapGachaRarityToBoxRarity } from './gachaTierService';
import { syncQuizEventStatuses, serializeWeeklyRewards } from './quizEventLifecycleService';
import { generateUnifiedWeeklyRewards, grantWeeklyTierFrameSuffix } from './weeklyRewardPoolService';
import { rollQuizContestProfile } from './quizContestProfileService';
import { claimOldestQueuedSlot, linkClaimedSlotToEvent, releaseClaimedSlot } from './quizRewardQueueService';
import { QUIZ_WEEKLY_SCHEDULE_3_MONTHS } from '../seeds/data/quizWeeklySchedule3Months';

const QUIZ_WEEKLY_CONFIG_KEY = 'quiz_weekly_auto_rotate';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DEFAULT_WEEKLY_AUTO_CONFIG: QuizWeeklyAutoConfigDTO = {
    autoRotateWeekly: false,
    defaultAttemptsPerDay: 3,
    defaultQuestionsPerAttempt: 5,
    defaultRewardPerCorrect: 50,
};

export interface QuizWeekRange { weekStart: string; weekEnd: string; startTime: Date; endTime: Date; }
export interface CreateWeeklyQuizOptions {
    title?: string; description?: string; rewardPerCorrect?: number; maxAttemptsPerUser?: number;
    attemptCooldownHours?: number; questionsPerAttempt?: number; topicIds?: string[]; weeklyRewards?: QuizWeeklyRewardsDTO;
}
export interface WeeklyQuizWinnerDTO { rank: number; userId: string; score: number; boxName: string; }
export interface DistributeWeeklyQuizResult { eventId: string; distributedCount: number; winners: WeeklyQuizWinnerDTO[]; }
export interface ScheduleThreeMonthOptions { startDate?: Date; questionsPerAttempt?: number; rewardPerCorrect?: number; }
export interface ScheduleThreeMonthResult {
    createdCount: number; skippedCount: number; createdWeeks: string[]; skippedWeeks: string[]; events: IQuizEvent[];
}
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
 * Generates Top 1–2–3 weekly quiz rewards from the shared two-layer weekly reward pool.
 * @returns Generated QuizWeeklyRewardsDTO payload
 */
export async function generateQuizWeeklyRewards(): Promise<QuizWeeklyRewardsDTO> {
    return generateUnifiedWeeklyRewards();
}

/**
 * Validates that the current VN week does not already have a weekly Quiz contest
 * and that no other active Quiz contest is currently running.
 * @param now - Reference timestamp
 * @returns Computed QuizWeekRange when valid; throws HTTP 409 AppError otherwise
 */
export async function validateWeeklyQuizPreconditions(now: Date = new Date()): Promise<QuizWeekRange> {
    const range = getQuizWeekRange(now);
    const existingWeekly = await QuizEvent.findOne({ isWeekly: true, weekStart: range.weekStart });
    if (existingWeekly) {
        throw new AppError(409, 'Tuần hiện tại đã có cuộc thi Quiz tuần.', 'QUIZ_WEEKLY_ALREADY_EXISTS');
    }
    await syncQuizEventStatuses(now);
    const activeConflict = await QuizEvent.findOne({ status: 'active' });
    if (activeConflict) {
        throw new AppError(409, 'Đang có cuộc thi Quiz khác đang hoạt động. Vui lòng tạm dừng hoặc kết thúc cuộc thi hiện tại trước khi tạo cuộc thi tuần.', 'QUIZ_ACTIVE_EVENT_CONFLICT');
    }
    return range;
}

/**
 * Safely creates a weekly QuizEvent for the current VN week.
 * Never creates or un-pauses if autoRotateWeekly=false (unless forceManual=true),
 * if any weekly event already exists for weekStart (including paused/completed),
 * or if another unexpired active contest is currently running.
 * Consumes oldest queued QuizRewardQueue slot FIFO when `options.weeklyRewards` is omitted
 * (rolling back the slot if creation fails), and rolls a diverse contest profile when topics exist.
 * @param now - Reference timestamp
 * @param forceManual - True when triggered explicitly by Admin
 * @param options - Optional custom fields, topicIds, and rewards from Admin
 * @returns Newly created QuizEvent or null when skipped by guards
 */
export async function createWeeklyQuizEventForCurrentWeek(
    now: Date = new Date(),
    forceManual: boolean = false,
    options?: CreateWeeklyQuizOptions
): Promise<IQuizEvent | null> {
    const autoConfig = await getQuizWeeklyAutoConfig();
    if (!forceManual && !autoConfig.autoRotateWeekly) return null;

    let range: QuizWeekRange;
    try {
        range = await validateWeeklyQuizPreconditions(now);
    } catch (error) {
        if (!forceManual && error instanceof AppError && error.statusCode === 409) return null;
        throw error;
    }

    const { weekStart, weekEnd, startTime, endTime } = range;
    const claimedSlot = options?.weeklyRewards ? null : await claimOldestQueuedSlot();
    let created: IQuizEvent;
    try {
        const weeklyRewards = options?.weeklyRewards
            ?? (claimedSlot ? serializeWeeklyRewards(claimedSlot.weeklyRewards) : await generateQuizWeeklyRewards());
        const explicitTopicIds = options?.topicIds?.length ? options.topicIds : undefined;
        const profile = await rollQuizContestProfile({
            ...(options?.questionsPerAttempt !== undefined ? { questionsPerAttempt: options.questionsPerAttempt } : {}),
            ...(options?.rewardPerCorrect !== undefined ? { rewardPerCorrect: options.rewardPerCorrect } : {}),
            ...(explicitTopicIds ? { topicIds: explicitTopicIds } : {}),
        });
        const useRolledProfile = profile.topicIds.length > 0;
        const topicObjectIds = useRolledProfile
            ? profile.topicIds.filter((id) => mongoose.Types.ObjectId.isValid(id)).map((id) => new mongoose.Types.ObjectId(id))
            : [];

        created = await QuizEvent.create({
            title: options?.title?.trim() || `Đấu Trường Tri Thức Tuần (${weekStart})`,
            description: options?.description ?? 'Cuộc thi Quiz hàng tuần — Đua Top 1–2–3 nhận Rương Thần Bí, Xu, EXP và Vé Gacha!',
            startTime, endTime, status: 'active',
            colorBg: '#4F46E5', colorIcon: '#FDE047', iconName: 'emoji-events',
            rewardPerCorrect: options?.rewardPerCorrect ?? (useRolledProfile ? profile.rewardPerCorrect : autoConfig.defaultRewardPerCorrect),
            maxAttemptsPerUser: options?.maxAttemptsPerUser ?? autoConfig.defaultAttemptsPerDay,
            attemptCooldownHours: options?.attemptCooldownHours ?? 24,
            questionsPerAttempt: options?.questionsPerAttempt ?? (useRolledProfile ? profile.questionsPerAttempt : autoConfig.defaultQuestionsPerAttempt),
            ...(topicObjectIds.length > 0 ? { topicIds: topicObjectIds } : {}),
            isWeekly: true, weekStart, weekEnd, weeklyRewards, isDistributed: false, distributedAt: null,
        });
    } catch (error: unknown) {
        if (claimedSlot) await releaseClaimedSlot(claimedSlot._id);
        if (isDuplicateKeyError(error)) {
            if (forceManual) throw new AppError(409, 'Tuần hiện tại đã có cuộc thi Quiz tuần.', 'QUIZ_WEEKLY_ALREADY_EXISTS');
            return null;
        }
        throw error;
    }
    if (claimedSlot) await linkClaimedSlotToEvent(claimedSlot._id, created._id, created.title);
    return created;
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
    const distributedWinners: Array<{ rank: 1 | 2 | 3; userId: mongoose.Types.ObjectId; username: string; score: number }> = [];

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
            const frameLine = await grantWeeklyTierFrameSuffix(
                user._id.toString(),
                rewardTier.frame?.frameId,
                `Top ${rank} "${locked.title}"`
            );
            await notifyRewardReceived({
                userId: user._id.toString(),
                title: `🏆 Vinh Danh Top ${rank} Đua Top Quiz Tuần!`,
                message: `Chúc mừng bạn đạt Top ${rank} "${locked.title}" với ${entry.totalScore} điểm!\nPhần thưởng đã gửi vào Kho Đồ:\n+ ${boxName}\n+ ${rewardTier.coins} Xu\n+ ${rewardTier.xp} EXP\n+ ${rewardTier.tickets} Vé Gacha!${frameLine}`,
                relatedId: locked._id.toString(),
            });
            winners.push({ rank, userId: user._id.toString(), score: entry.totalScore, boxName });
            distributedWinners.push({
                rank: rank as 1 | 2 | 3,
                userId: user._id as mongoose.Types.ObjectId,
                username: user.username || 'Người chơi ẩn danh',
                score: entry.totalScore,
            });
        } catch (error) {
            console.error(`❌ [QuizWeeklyService] Lỗi trao thưởng Top ${rank} cho user ${entry._id.toString()}:`, error);
        }
    }

    if (distributedWinners.length > 0) {
        await QuizEvent.findOneAndUpdate({ _id: locked._id }, { $set: { distributedWinners } }, { new: true });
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

/**
 * Schedules up to 12 consecutive weekly quiz contests (3 months, 3 attempts/24h) starting from `startDate`.
 * Skips any week that already has a weekly contest (regardless of active/paused/upcoming/completed status)
 * without overwriting or un-pausing, and rolls independent 2-layer rewards + least-owned Event Frame per week.
 * @param options - Optional startDate and override questionsPerAttempt / rewardPerCorrect
 * @param now - Reference timestamp for status sync and active window detection
 * @returns Summary of created and skipped weeks plus created QuizEvent documents
 */
export async function scheduleThreeMonthQuizSeries(
    options?: ScheduleThreeMonthOptions,
    now: Date = new Date()
): Promise<ScheduleThreeMonthResult> {
    await syncQuizEventStatuses(now);
    const autoConfig = await getQuizWeeklyAutoConfig();
    let hasActiveEvent = Boolean(await QuizEvent.findOne({ status: 'active' }));
    const baseStart = options?.startDate ? new Date(options.startDate) : now;
    const createdWeeks: string[] = [];
    const skippedWeeks: string[] = [];
    const events: IQuizEvent[] = [];

    for (let weekOffset = 0; weekOffset < 12; weekOffset++) {
        const template = QUIZ_WEEKLY_SCHEDULE_3_MONTHS[weekOffset % QUIZ_WEEKLY_SCHEDULE_3_MONTHS.length];
        const weekRef = new Date(baseStart.getTime() + weekOffset * 7 * 24 * 60 * 60 * 1000);
        const { weekStart, weekEnd, startTime, endTime } = getQuizWeekRange(weekRef);

        if (await QuizEvent.findOne({ isWeekly: true, weekStart })) {
            skippedWeeks.push(weekStart);
            continue;
        }

        const isCurrentWindow = startTime.getTime() <= now.getTime() && now.getTime() < endTime.getTime();
        const status = isCurrentWindow && !hasActiveEvent ? 'active' : 'upcoming';
        const claimedSlot = await claimOldestQueuedSlot();
        let created: IQuizEvent;
        try {
            const weeklyRewards = claimedSlot
                ? serializeWeeklyRewards(claimedSlot.weeklyRewards)
                : await generateQuizWeeklyRewards();
            const profile = await rollQuizContestProfile({
                ...(options?.questionsPerAttempt !== undefined ? { questionsPerAttempt: options.questionsPerAttempt } : {}),
                ...(options?.rewardPerCorrect !== undefined ? { rewardPerCorrect: options.rewardPerCorrect } : {}),
            });
            const useRolledProfile = profile.topicIds.length > 0;
            const topicObjectIds = useRolledProfile
                ? profile.topicIds.filter((id) => mongoose.Types.ObjectId.isValid(id)).map((id) => new mongoose.Types.ObjectId(id))
                : [];
            created = await QuizEvent.create({
                title: `${template.title} (${weekStart})`,
                description: template.description,
                startTime, endTime, status,
                colorBg: template.colorBg, colorIcon: template.colorIcon, iconName: template.iconName,
                rewardPerCorrect: options?.rewardPerCorrect ?? (useRolledProfile ? profile.rewardPerCorrect : template.rewardPerCorrect ?? autoConfig.defaultRewardPerCorrect),
                maxAttemptsPerUser: template.attemptsPerDay,
                attemptCooldownHours: 24,
                questionsPerAttempt: options?.questionsPerAttempt ?? (useRolledProfile ? profile.questionsPerAttempt : template.questionsPerAttempt ?? autoConfig.defaultQuestionsPerAttempt),
                ...(topicObjectIds.length > 0 ? { topicIds: topicObjectIds } : {}),
                isWeekly: true, weekStart, weekEnd, weeklyRewards, isDistributed: false, distributedAt: null,
            });
        } catch (error: unknown) {
            if (claimedSlot) await releaseClaimedSlot(claimedSlot._id);
            if (isDuplicateKeyError(error)) {
                skippedWeeks.push(weekStart);
                continue;
            }
            throw error;
        }
        if (claimedSlot) await linkClaimedSlotToEvent(claimedSlot._id, created._id, created.title);
        if (status === 'active') hasActiveEvent = true;
        createdWeeks.push(weekStart);
        events.push(created);
    }

    return { createdCount: events.length, skippedCount: skippedWeeks.length, createdWeeks, skippedWeeks, events };
}
