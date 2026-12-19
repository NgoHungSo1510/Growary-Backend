import mongoose, { Types } from 'mongoose';
import type { QuizWeeklyRewardsDTO, QuizWeeklyRewardTierDTO } from '../shared/quiz';
import type { GachaWeeklyScheduleItemDTO, GachaWeeklyScheduleResponseDTO, WeeklyWinnerSummaryDTO } from '../shared/weeklyRewardPool';
import {
    GachaItem, GachaLeaderboard, GachaWeeklyEvent, IGachaWeeklyEvent, IWeeklyRewards, IWeeklyRewardTier,
    MysteryBox, QuizRewardQueue, SystemConfig, User,
} from '../models';
import { AppError } from '../middleware/errorHandler';
import { getCurrentWeekRange } from './gachaRevampService';
import { generateUnifiedWeeklyRewards } from './weeklyRewardPoolService';
import { createWeeklyQuizEventForCurrentWeek } from './quizWeeklyService';

/** SystemConfig key storing the last processed VN weekStart ("YYYY-MM-DD") for weekly reward rotation. */
export const LAST_WEEKLY_REWARD_ROTATION_KEY = 'lastWeeklyRewardRotation';
/** SystemConfig key acting as an atomic lock (60s stale expiry) for Monday reward rotation. */
export const WEEKLY_REWARD_ROTATION_LOCK_KEY = 'weeklyRewardRotationLock';
/** Hard cap on `'queued'` slots in QuizRewardQueue. */
export const MAX_QUIZ_REWARD_QUEUE_SIZE = 3;

const ROTATION_LOCK_TTL_MS = 60_000;
const EMPTY_TIER_DTO: QuizWeeklyRewardTierDTO = {
    box: { name: 'Rương Thưởng', rarity: 'common', color: '#94A3B8' }, coins: 0, xp: 0, tickets: 0, frame: null,
};

const extractFrameIds = (rewards?: IWeeklyRewards | QuizWeeklyRewardsDTO | null): string[] =>
    rewards
        ? [rewards.top1?.frame?.frameId, rewards.top2?.frame?.frameId, rewards.top3?.frame?.frameId]
              .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];

const toModelTier = (tier: QuizWeeklyRewardTierDTO): IWeeklyRewardTier => ({
    box: {
        ...(tier.box.boxId && Types.ObjectId.isValid(tier.box.boxId) ? { boxId: new Types.ObjectId(tier.box.boxId) } : {}),
        name: tier.box.name, rarity: tier.box.rarity, ...(tier.box.color ? { color: tier.box.color } : {}),
    },
    coins: tier.coins, xp: tier.xp, tickets: tier.tickets,
    frame: tier.frame ? { ...tier.frame, colors: Array.isArray(tier.frame.colors) ? [...tier.frame.colors] : ['#6366F1'] } : null,
});

const toModelWeeklyRewards = (r: QuizWeeklyRewardsDTO): IWeeklyRewards => ({
    top1: toModelTier(r.top1), top2: toModelTier(r.top2), top3: toModelTier(r.top3),
});

const toDTOTier = (tier?: IWeeklyRewardTier | null): QuizWeeklyRewardTierDTO => {
    if (!tier) return { ...EMPTY_TIER_DTO, box: { ...EMPTY_TIER_DTO.box } };
    return {
        box: {
            ...(tier.box?.boxId ? { boxId: String(tier.box.boxId) } : {}),
            name: tier.box?.name ?? 'Rương Thưởng', rarity: tier.box?.rarity ?? 'common',
            ...(tier.box?.color ? { color: tier.box.color } : {}),
        },
        coins: tier.coins ?? 0, xp: tier.xp ?? 0, tickets: tier.tickets ?? 0,
        frame: tier.frame ? {
            frameId: tier.frame.frameId, name: tier.frame.name, rarity: tier.frame.rarity, visualMode: tier.frame.visualMode,
            colors: Array.isArray(tier.frame.colors) ? [...tier.frame.colors] : ['#6366F1'],
            animationType: tier.frame.animationType ?? 'none', ...(tier.frame.badgeIcon ? { badgeIcon: tier.frame.badgeIcon } : {}),
        } : null,
    };
};

const toDTOWeeklyRewards = (r?: IWeeklyRewards | null): QuizWeeklyRewardsDTO => ({
    top1: toDTOTier(r?.top1), top2: toDTOTier(r?.top2), top3: toDTOTier(r?.top3),
});

async function createGachaWeekDoc(range: { weekStart: string; weekEnd: string }, weeklyRewards: IWeeklyRewards): Promise<IGachaWeeklyEvent> {
    const [activeBoxes, activeItems] = await Promise.all([
        Promise.resolve(MysteryBox.find({ isActive: true }).limit(2)).catch(() => []),
        Promise.resolve(GachaItem.find({ isActive: true }).limit(8)).catch(() => []),
    ]);
    const doc = await GachaWeeklyEvent.findOneAndUpdate(
        { weekStart: range.weekStart },
        {
            $setOnInsert: {
                weekStart: range.weekStart, weekEnd: range.weekEnd,
                featuredItems: activeItems.map((i) => i._id as Types.ObjectId),
                featuredBoxes: activeBoxes.map((b) => ({ boxId: b._id as Types.ObjectId, name: b.name, rarity: b.rarity })),
                weeklyRewards, isActive: true, isDistributed: false,
            },
        },
        { upsert: true, new: true }
    );
    return doc!;
}

const releaseRotationLock = (): Promise<unknown> =>
    SystemConfig.findOneAndUpdate(
        { key: WEEKLY_REWARD_ROTATION_LOCK_KEY }, { $set: { value: 'unlocked' } }, { upsert: true }
    ).catch(() => undefined);

/** Computes next week's Monday-to-Sunday date range (`currentWeekStart + 7 days`) in VN UTC+7. @param referenceDate - Reference timestamp @returns ISO `weekStart` and `weekEnd` */
export function getNextWeekRange(referenceDate: Date = new Date()): { weekStart: string; weekEnd: string } {
    const [year, month, day] = getCurrentWeekRange(referenceDate).weekStart.split('-').map(Number);
    return {
        weekStart: new Date(Date.UTC(year, month - 1, day + 7)).toISOString().split('T')[0],
        weekEnd: new Date(Date.UTC(year, month - 1, day + 13)).toISOString().split('T')[0],
    };
}

/** Collects event frameIds held by active `'queued'` / `'pending_confirm'` QuizRewardQueue slots and next-week GachaWeeklyEvent. @param options - Optional exclusions @returns Set of reserved frameIds */
export async function collectReservedWeeklyFrameIds(options?: {
    excludeSlotId?: string;
    excludeNextWeekGacha?: boolean;
    now?: Date;
}): Promise<Set<string>> {
    const reserved = new Set<string>();
    const slotQuery: Record<string, unknown> = { status: { $in: ['queued', 'pending_confirm'] } };
    if (options?.excludeSlotId && mongoose.Types.ObjectId.isValid(options.excludeSlotId)) {
        slotQuery._id = { $ne: new Types.ObjectId(options.excludeSlotId) };
    }
    for (const slot of await QuizRewardQueue.find(slotQuery)) {
        for (const fid of extractFrameIds(slot.weeklyRewards)) reserved.add(fid);
    }
    if (!options?.excludeNextWeekGacha) {
        const nextGacha = await GachaWeeklyEvent.findOne({ weekStart: getNextWeekRange(options?.now ?? new Date()).weekStart });
        for (const fid of extractFrameIds(nextGacha?.weeklyRewards)) reserved.add(fid);
    }
    return reserved;
}

/**
 * Performs idempotent Monday weekly reward rotation under an atomic SystemConfig lock.
 * Order: (1) Quiz auto-rotate -> (2) Preserve/ensure current Gacha week -> (3) Pre-roll next Gacha week -> (4) +1 Quiz queue top-up (max 3).
 * @param now - Reference timestamp (defaults to now)
 * @returns Rotation outcome and current VN `weekStart`
 */
export async function checkWeeklyRewardRotation(now: Date = new Date()): Promise<{ rotated: boolean; weekStart: string }> {
    const currentRange = getCurrentWeekRange(now);
    const nextRange = getNextWeekRange(now);
    if ((await SystemConfig.findOne({ key: LAST_WEEKLY_REWARD_ROTATION_KEY }))?.value === currentRange.weekStart) {
        return { rotated: false, weekStart: currentRange.weekStart };
    }

    const staleBefore = new Date(Date.now() - ROTATION_LOCK_TTL_MS);
    const lockDoc = await SystemConfig.findOneAndUpdate(
        { key: WEEKLY_REWARD_ROTATION_LOCK_KEY, $or: [{ value: 'unlocked' }, { updatedAt: { $lt: staleBefore } }] },
        { $set: { value: 'locked' } },
        { upsert: true, new: true }
    ).catch(() => null);
    if (!lockDoc) return { rotated: false, weekStart: currentRange.weekStart };

    try {
        if ((await SystemConfig.findOne({ key: LAST_WEEKLY_REWARD_ROTATION_KEY }))?.value === currentRange.weekStart) {
            return { rotated: false, weekStart: currentRange.weekStart };
        }
        // 1. Run Quiz auto-rotation FIRST before +1 QuizRewardQueue top-up
        try {
            await createWeeklyQuizEventForCurrentWeek(now, false);
        } catch (quizErr) {
            console.error('[WeeklyRewardSchedule] createWeeklyQuizEventForCurrentWeek failed:', quizErr);
        }

        // 2. Ensure current week GachaWeeklyEvent exists; NEVER re-roll existing weeklyRewards
        let currentGacha: IGachaWeeklyEvent | null = await GachaWeeklyEvent.findOne({ weekStart: currentRange.weekStart });
        if (currentGacha) {
            let dirty = false;
            if (!currentGacha.weeklyRewards) {
                const excludes = await collectReservedWeeklyFrameIds({ now });
                currentGacha.weeklyRewards = toModelWeeklyRewards(await generateUnifiedWeeklyRewards(undefined, { excludeFrameIds: excludes }));
                dirty = true;
            }
            if (!currentGacha.isActive && !currentGacha.isDistributed) { currentGacha.isActive = true; dirty = true; }
            if (dirty && typeof currentGacha.save === 'function') await currentGacha.save();
        } else {
            const excludes = await collectReservedWeeklyFrameIds({ now });
            currentGacha = await createGachaWeekDoc(currentRange, toModelWeeklyRewards(await generateUnifiedWeeklyRewards(undefined, { excludeFrameIds: excludes })));
        }

        // 3. Ensure next week GachaWeeklyEvent exists (leave untouched if already pre-rolled)
        if (!(await GachaWeeklyEvent.findOne({ weekStart: nextRange.weekStart }))) {
            const excludes = await collectReservedWeeklyFrameIds({ now });
            for (const fid of extractFrameIds(currentGacha?.weeklyRewards)) excludes.add(fid);
            await createGachaWeekDoc(nextRange, toModelWeeklyRewards(await generateUnifiedWeeklyRewards(undefined, { excludeFrameIds: excludes })));
        }

        // 4. Enqueue at most +1 'queued' QuizRewardQueue slot per rotation (hard cap 3)
        if ((await QuizRewardQueue.countDocuments({ status: 'queued' })) < MAX_QUIZ_REWARD_QUEUE_SIZE) {
            const excludes = await collectReservedWeeklyFrameIds({ now });
            await QuizRewardQueue.create({
                status: 'queued', source: 'auto_weekly',
                weeklyRewards: toModelWeeklyRewards(await generateUnifiedWeeklyRewards(undefined, { excludeFrameIds: excludes })),
            });
        }

        await SystemConfig.findOneAndUpdate(
            { key: LAST_WEEKLY_REWARD_ROTATION_KEY }, { $set: { value: currentRange.weekStart } }, { upsert: true, new: true }
        );
        return { rotated: true, weekStart: currentRange.weekStart };
    } finally {
        await releaseRotationLock();
    }
}

async function resolveLegacyGachaWinners(events: ReadonlyArray<IGachaWeeklyEvent | null>): Promise<Map<string, WeeklyWinnerSummaryDTO[]>> {
    const legacyWeeks = Array.from(new Set(
        events.filter((ev): ev is IGachaWeeklyEvent => Boolean(ev?.isDistributed && !ev.distributedWinners?.length)).map((ev) => ev.weekStart)
    ));
    const result = new Map<string, WeeklyWinnerSummaryDTO[]>();
    if (legacyWeeks.length === 0) return result;

    const lbRows = await GachaLeaderboard.find({ weekStart: { $in: legacyWeeks } })
        .select('weekStart userId totalScore')
        .sort({ totalScore: -1, updatedAt: 1 });
    const byWeek = new Map<string, typeof lbRows>();
    for (const row of lbRows) {
        const list = byWeek.get(row.weekStart) ?? [];
        if (list.length < 3) { list.push(row); byWeek.set(row.weekStart, list); }
    }
    const userIds = Array.from(new Set(Array.from(byWeek.values()).flatMap((rows) => rows.map((r) => String(r.userId)))));
    const users = userIds.length > 0 ? await User.find({ _id: { $in: userIds } }).select('_id username') : [];
    const usernameMap = new Map<string, string>(users.map((u) => [String(u._id), u.username]));

    for (const [week, rows] of byWeek.entries()) {
        result.set(week, rows.map((r, idx) => ({
            rank: (idx + 1) as 1 | 2 | 3, userId: String(r.userId),
            username: usernameMap.get(String(r.userId)) ?? 'Người chơi ẩn danh', score: r.totalScore,
        })));
    }
    return result;
}

function toScheduleItemDTO(
    doc: IGachaWeeklyEvent,
    currentWeekStart: string,
    legacyWinnersMap: Map<string, WeeklyWinnerSummaryDTO[]>
): GachaWeeklyScheduleItemDTO {
    const isDistributed = Boolean(doc.isDistributed);
    const status: GachaWeeklyScheduleItemDTO['status'] =
        doc.weekStart > currentWeekStart ? 'upcoming' : isDistributed ? 'distributed' : doc.weekStart === currentWeekStart ? 'active' : 'ended';
    const winners: WeeklyWinnerSummaryDTO[] = doc.distributedWinners?.length
        ? [...doc.distributedWinners].sort((a, b) => a.rank - b.rank).map((w) => ({
              rank: w.rank, userId: String(w.userId), username: w.username, score: w.score,
          }))
        : isDistributed ? legacyWinnersMap.get(doc.weekStart) ?? [] : [];
    return {
        _id: String(doc._id), weekStart: doc.weekStart, weekEnd: doc.weekEnd, status,
        weeklyRewards: toDTOWeeklyRewards(doc.weeklyRewards), isDistributed,
        distributedAt: doc.distributedAt ? new Date(doc.distributedAt).toISOString() : null, winners,
    };
}

/** Returns Admin Gacha weekly reward schedule: next-week preview, current week, and history with winners (persisted or legacy fallback). @param limit - History limit (default 20) @param now - Reference timestamp @returns GachaWeeklyScheduleResponseDTO */
export async function getGachaWeeklyScheduleAndHistory(limit: number = 20, now: Date = new Date()): Promise<GachaWeeklyScheduleResponseDTO> {
    await checkWeeklyRewardRotation(now);
    const safeLimit = Math.min(100, Math.max(1, Math.round(limit)));
    const { weekStart: currentWeekStart } = getCurrentWeekRange(now);
    const { weekStart: nextWeekStart } = getNextWeekRange(now);
    const [nextDoc, currentDoc, historyDocs] = await Promise.all([
        GachaWeeklyEvent.findOne({ weekStart: nextWeekStart }),
        GachaWeeklyEvent.findOne({ weekStart: currentWeekStart }),
        GachaWeeklyEvent.find({ weekStart: { $lte: currentWeekStart } }).sort({ weekStart: -1 }).limit(safeLimit),
    ]);
    const legacyWinnersMap = await resolveLegacyGachaWinners([currentDoc, ...historyDocs]);
    return {
        currentWeekStart, nextWeekStart,
        nextWeek: nextDoc ? toScheduleItemDTO(nextDoc, currentWeekStart, legacyWinnersMap) : null,
        currentWeek: currentDoc ? toScheduleItemDTO(currentDoc, currentWeekStart, legacyWinnersMap) : null,
        history: historyDocs.map((doc) => toScheduleItemDTO(doc, currentWeekStart, legacyWinnersMap)),
    };
}

/** Rerolls Top 1–2–3 rewards strictly for next week's GachaWeeklyEvent, soft-excluding prior and sibling reserved frameIds. Never mutates current or distributed weeks. @param now - Reference timestamp @returns Updated next-week GachaWeeklyScheduleItemDTO */
export async function rerollNextWeekGachaRewards(now: Date = new Date()): Promise<GachaWeeklyScheduleItemDTO> {
    await checkWeeklyRewardRotation(now);
    const { weekStart: currentWeekStart } = getCurrentWeekRange(now);
    const nextRange = getNextWeekRange(now);
    const existingNext = await GachaWeeklyEvent.findOne({ weekStart: nextRange.weekStart });
    if (existingNext?.isDistributed) {
        throw new AppError(409, 'Tuần Gacha này đã tổng kết phần thưởng, không thể reroll.', 'GACHA_WEEK_ALREADY_DISTRIBUTED');
    }

    const excludeFrameIds = await collectReservedWeeklyFrameIds({ excludeNextWeekGacha: true, now });
    for (const fid of extractFrameIds(existingNext?.weeklyRewards)) excludeFrameIds.add(fid);
    const modelRewards = toModelWeeklyRewards(await generateUnifiedWeeklyRewards(undefined, { excludeFrameIds }));

    let saved: IGachaWeeklyEvent | null = null;
    if (existingNext) {
        saved = await GachaWeeklyEvent.findOneAndUpdate(
            { _id: existingNext._id, weekStart: nextRange.weekStart, isDistributed: { $ne: true } },
            { $set: { weeklyRewards: modelRewards } },
            { new: true }
        );
        if (!saved) {
            throw new AppError(409, 'Tuần Gacha này đã tổng kết phần thưởng, không thể reroll.', 'GACHA_WEEK_ALREADY_DISTRIBUTED');
        }
    } else {
        saved = await createGachaWeekDoc(nextRange, modelRewards);
    }
    return toScheduleItemDTO(saved, currentWeekStart, new Map());
}
