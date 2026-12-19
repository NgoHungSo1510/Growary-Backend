import mongoose, { Types } from 'mongoose';
import type { QuizWeeklyRewardsDTO, QuizWeeklyRewardTierDTO } from '../shared/quiz';
import type { QuizContestProfileDTO, QuizRewardQueueAndHistoryResponseDTO, QuizRewardQueueSlotDTO, QuizWeeklyHistoryItemDTO, WeeklyWinnerSummaryDTO } from '../shared/weeklyRewardPool';
import { IQuizEvent, IQuizRewardQueue, QuizAttempt, QuizEvent, QuizRewardQueue, User } from '../models';
import type { IQuizWeeklyRewards, IQuizWeeklyRewardTier } from '../models/QuizEvent';
import type { IPendingQuizEventOptions, IQuizContestProfile } from '../models/QuizRewardQueue';
import { AppError } from '../middleware/errorHandler';
import { generateUnifiedWeeklyRewards } from './weeklyRewardPoolService';
import { checkWeeklyRewardRotation, collectReservedWeeklyFrameIds } from './weeklyRewardScheduleService';
import { QuizContestProfileOverrides, resolveQuizTopicNameMap, rollQuizContestProfile } from './quizContestProfileService';
import { serializeWeeklyRewards } from './quizEventLifecycleService';
import { CreateWeeklyQuizOptions, createWeeklyQuizEventForCurrentWeek, validateWeeklyQuizPreconditions } from './quizWeeklyService';

const MAX_QUEUE_SIZE = 3;
const EMPTY_QUEUE_CONFIRM_MESSAGE =
    'Hàng chờ thưởng Quiz đang trống — đã random sẵn 1 gói thưởng, vui lòng kiểm tra/reroll và bấm Xác nhận chốt để hoàn tất tạo cuộc thi!';

/** Result of initiating Admin weekly Quiz creation: immediate creation or pending confirmation. */
export type InitiateAdminWeeklyQuizResult =
    | { created: true; event: IQuizEvent; consumedSlotId?: string }
    | { created: false; requiresConfirmation: true; message: string; pendingSlot: QuizRewardQueueSlotDTO };

const extractFrameIds = (r?: IQuizWeeklyRewards | QuizWeeklyRewardsDTO | null): string[] =>
    r ? [r.top1?.frame?.frameId, r.top2?.frame?.frameId, r.top3?.frame?.frameId].filter((id): id is string => Boolean(id?.trim())) : [];

const toObjectIds = (ids: ReadonlyArray<string>): Types.ObjectId[] =>
    ids.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));
const toModelWeeklyRewards = (r: QuizWeeklyRewardsDTO): IQuizWeeklyRewards => {
    const mapTier = (t: QuizWeeklyRewardTierDTO): IQuizWeeklyRewardTier => ({
        box: { ...(t.box.boxId && Types.ObjectId.isValid(t.box.boxId) ? { boxId: new Types.ObjectId(t.box.boxId) } : {}), name: t.box.name, rarity: t.box.rarity, ...(t.box.color ? { color: t.box.color } : {}) },
        coins: t.coins, xp: t.xp, tickets: t.tickets, frame: t.frame ? { ...t.frame, colors: Array.isArray(t.frame.colors) ? [...t.frame.colors] : ['#6366F1'] } : null,
    });
    return { top1: mapTier(r.top1), top2: mapTier(r.top2), top3: mapTier(r.top3) };
};
const toModelProfile = (p: QuizContestProfileDTO): IQuizContestProfile => ({
    questionsPerAttempt: p.questionsPerAttempt, rewardPerCorrect: p.rewardPerCorrect, topicIds: toObjectIds(p.topicIds), topicNames: [...p.topicNames],
});

const toQuizQueueSlotDTO = (doc: IQuizRewardQueue): QuizRewardQueueSlotDTO => ({
    _id: String(doc._id), status: doc.status, source: doc.source,
    weeklyRewards: serializeWeeklyRewards(doc.weeklyRewards),
    pendingProfile: doc.pendingProfile ? {
        questionsPerAttempt: doc.pendingProfile.questionsPerAttempt, rewardPerCorrect: doc.pendingProfile.rewardPerCorrect,
        topicIds: Array.isArray(doc.pendingProfile.topicIds) ? doc.pendingProfile.topicIds.map((id) => String(id)) : [],
        topicNames: Array.isArray(doc.pendingProfile.topicNames) ? [...doc.pendingProfile.topicNames] : [],
    } : null,
    quizEventId: doc.quizEventId ? String(doc.quizEventId) : null, quizEventTitle: doc.quizEventTitle ?? null,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    consumedAt: doc.consumedAt ? new Date(doc.consumedAt).toISOString() : null,
});

const extractProfileOverrides = (opts?: Partial<CreateWeeklyQuizOptions | IPendingQuizEventOptions> | null): QuizContestProfileOverrides => {
    const topicIds = Array.isArray(opts?.topicIds) && opts.topicIds.length > 0 ? opts.topicIds.map((id) => String(id).trim()).filter(Boolean) : undefined;
    return {
        ...(opts?.questionsPerAttempt !== undefined ? { questionsPerAttempt: opts.questionsPerAttempt } : {}),
        ...(opts?.rewardPerCorrect !== undefined ? { rewardPerCorrect: opts.rewardPerCorrect } : {}),
        ...(topicIds?.length ? { topicIds } : {}),
    };
};

const buildPendingEventOptions = (options?: CreateWeeklyQuizOptions): IPendingQuizEventOptions | null => {
    if (!options) return null;
    const p: IPendingQuizEventOptions = {
        ...(options.title?.trim() ? { title: options.title.trim() } : {}), ...(options.description !== undefined ? { description: options.description } : {}),
        ...(options.maxAttemptsPerUser !== undefined ? { maxAttemptsPerUser: options.maxAttemptsPerUser } : {}), ...(options.attemptCooldownHours !== undefined ? { attemptCooldownHours: options.attemptCooldownHours } : {}),
        ...(options.questionsPerAttempt !== undefined ? { questionsPerAttempt: options.questionsPerAttempt } : {}), ...(options.rewardPerCorrect !== undefined ? { rewardPerCorrect: options.rewardPerCorrect } : {}),
        ...(options.topicIds?.length ? { topicIds: toObjectIds(options.topicIds) } : {}),
    };
    return Object.keys(p).length > 0 ? p : null;
};

async function loadSlotOrThrow(slotId: string, notFoundMessage: string): Promise<IQuizRewardQueue> {
    const slot = mongoose.Types.ObjectId.isValid(slotId) ? await QuizRewardQueue.findById(slotId) : null;
    if (!slot) throw new AppError(404, notFoundMessage, 'QUIZ_QUEUE_SLOT_NOT_FOUND');
    return slot;
}

async function resolveLegacyQuizWinners(events: ReadonlyArray<IQuizEvent>): Promise<Map<string, WeeklyWinnerSummaryDTO[]>> {
    const legacyIds = events.filter((ev) => Boolean(ev.isDistributed && !ev.distributedWinners?.length)).map((ev) => ev._id);
    const result = new Map<string, WeeklyWinnerSummaryDTO[]>();
    if (legacyIds.length === 0 || !QuizAttempt || typeof QuizAttempt.aggregate !== 'function') return result;

    const rows = (await QuizAttempt.aggregate([
        { $match: { quizEvent: { $in: legacyIds }, status: 'completed' } },
        { $group: { _id: { quizEvent: '$quizEvent', user: '$user' }, totalScore: { $sum: '$score' }, bestStreak: { $max: '$maxStreak' }, lastCompletedAt: { $max: { $ifNull: ['$completedAt', '$updatedAt'] } } } },
        { $sort: { '_id.quizEvent': 1, totalScore: -1, bestStreak: -1, lastCompletedAt: 1 } },
    ])) as Array<{ _id: { quizEvent: Types.ObjectId; user: Types.ObjectId }; totalScore: number }>;

    const topByEvent = new Map<string, Array<{ userId: string; score: number }>>();
    for (const row of rows) {
        const list = topByEvent.get(String(row._id.quizEvent)) ?? [];
        if (list.length < 3) { list.push({ userId: String(row._id.user), score: row.totalScore }); topByEvent.set(String(row._id.quizEvent), list); }
    }
    const userIds = Array.from(new Set(Array.from(topByEvent.values()).flatMap((l) => l.map((x) => x.userId))));
    const users = userIds.length > 0 ? await User.find({ _id: { $in: userIds } }).select('_id username') : [];
    const nameMap = new Map<string, string>(users.map((u) => [String(u._id), u.username]));
    for (const [evId, winners] of topByEvent.entries()) {
        result.set(evId, winners.map((w, idx) => ({ rank: (idx + 1) as 1 | 2 | 3, userId: w.userId, username: nameMap.get(w.userId) ?? 'Người chơi ẩn danh', score: w.score })));
    }
    return result;
}

/** Returns Admin Quiz 3-slot FIFO reward queue, pending confirmation slot, and historical contests with winners. @param limit - History limit (default 20) @param now - Reference timestamp @returns QuizRewardQueueAndHistoryResponseDTO */
export async function getQuizQueueAndHistory(limit: number = 20, now: Date = new Date()): Promise<QuizRewardQueueAndHistoryResponseDTO> {
    await checkWeeklyRewardRotation(now);
    const safeLimit = Math.min(100, Math.max(1, Math.round(limit)));
    const [pendingDocs, queuedDocs, historyDocs] = await Promise.all([
        QuizRewardQueue.find({ status: 'pending_confirm' }).sort({ createdAt: -1 }).limit(1),
        QuizRewardQueue.find({ status: 'queued' }).sort({ createdAt: 1 }),
        QuizEvent.find({ weeklyRewards: { $exists: true, $ne: null } }).sort({ startTime: -1 }).limit(safeLimit),
    ]);
    const [topicNameMap, legacyWinnersMap] = await Promise.all([
        resolveQuizTopicNameMap(historyDocs.flatMap((ev) => (Array.isArray(ev.topicIds) ? ev.topicIds : []))),
        resolveLegacyQuizWinners(historyDocs),
    ]);

    const history: QuizWeeklyHistoryItemDTO[] = historyDocs.map((ev) => {
        const topicIds = ev.topicIds?.length ? ev.topicIds.map((id) => String(id)) : undefined;
        const winners: WeeklyWinnerSummaryDTO[] = ev.distributedWinners?.length
            ? [...ev.distributedWinners].sort((a, b) => a.rank - b.rank).map((w) => ({ rank: w.rank, userId: String(w.userId), username: w.username, score: w.score }))
            : ev.isDistributed ? legacyWinnersMap.get(String(ev._id)) ?? [] : [];
        return {
            _id: String(ev._id), title: ev.title, status: ev.status, isWeekly: Boolean(ev.isWeekly),
            weekStart: ev.weekStart, weekEnd: ev.weekEnd, startTime: new Date(ev.startTime).toISOString(), endTime: new Date(ev.endTime).toISOString(),
            questionsPerAttempt: ev.questionsPerAttempt, rewardPerCorrect: ev.rewardPerCorrect,
            ...(topicIds ? { topicIds, topicNames: topicIds.map((id) => topicNameMap.get(id) ?? id) } : {}),
            weeklyRewards: serializeWeeklyRewards(ev.weeklyRewards!), isDistributed: Boolean(ev.isDistributed),
            distributedAt: ev.distributedAt ? new Date(ev.distributedAt).toISOString() : null, winners,
        };
    });
    return { maxQueueSize: 3, pendingSlot: pendingDocs[0] ? toQuizQueueSlotDTO(pendingDocs[0]) : null, queuedSlots: queuedDocs.map(toQuizQueueSlotDTO), history };
}

/** Manually enqueues 1 new `'queued'` Quiz reward slot (enforcing strict max-3 cap and frame soft-exclusion). @returns Created QuizRewardQueueSlotDTO */
export async function enqueueManualQuizRewardSlot(): Promise<QuizRewardQueueSlotDTO> {
    if ((await QuizRewardQueue.countDocuments({ status: 'queued' })) >= MAX_QUEUE_SIZE) {
        throw new AppError(409, 'Hàng chờ thưởng Quiz đã đạt tối đa 3 suất.', 'QUIZ_QUEUE_FULL');
    }
    const excludeFrameIds = await collectReservedWeeklyFrameIds();
    const created = await QuizRewardQueue.create({
        status: 'queued', source: 'manual_queue',
        weeklyRewards: toModelWeeklyRewards(await generateUnifiedWeeklyRewards(undefined, { excludeFrameIds })),
    });
    return toQuizQueueSlotDTO(created);
}

/** Rerolls a `'queued'` or `'pending_confirm'` Quiz reward slot (also refreshing `pendingProfile` for `'pending_confirm'`). @param slotId - Target slot ID @returns Updated QuizRewardQueueSlotDTO */
export async function rerollQuizQueueSlot(slotId: string): Promise<QuizRewardQueueSlotDTO> {
    const slot = await loadSlotOrThrow(slotId, 'Không tìm thấy suất thưởng Quiz.');
    if (slot.status === 'consumed') throw new AppError(409, 'Suất thưởng này đã được sử dụng, không thể reroll.', 'QUIZ_QUEUE_SLOT_CONSUMED');
    const excludeFrameIds = await collectReservedWeeklyFrameIds({ excludeSlotId: slotId });
    for (const fid of extractFrameIds(slot.weeklyRewards)) excludeFrameIds.add(fid);
    const setFields: Record<string, unknown> = { weeklyRewards: toModelWeeklyRewards(await generateUnifiedWeeklyRewards(undefined, { excludeFrameIds })) };
    if (slot.status === 'pending_confirm') setFields.pendingProfile = toModelProfile(await rollQuizContestProfile(extractProfileOverrides(slot.pendingEventOptions)));
    const updated = await QuizRewardQueue.findOneAndUpdate({ _id: slot._id, status: slot.status }, { $set: setFields }, { new: true });
    if (!updated) throw new AppError(409, 'Suất thưởng đã thay đổi trạng thái, không thể reroll.', 'QUIZ_QUEUE_SLOT_CONSUMED');
    return toQuizQueueSlotDTO(updated);
}

/** Deletes a `'pending_confirm'` Quiz reward slot without creating a contest. @param slotId - Target pending slot ID */
export async function cancelPendingQuizSlot(slotId: string): Promise<void> {
    const slot = await loadSlotOrThrow(slotId, 'Không tìm thấy suất thưởng chờ xác nhận.');
    if (slot.status !== 'pending_confirm') throw new AppError(409, 'Chỉ có thể hủy suất thưởng ở trạng thái chờ xác nhận.', 'QUIZ_QUEUE_SLOT_INVALID_STATE');
    await QuizRewardQueue.findOneAndDelete({ _id: slot._id, status: 'pending_confirm' });
}

/** Atomically claims the oldest `'queued'` Quiz reward slot in FIFO order. @returns Claimed slot document or null if queue is empty */
export async function claimOldestQueuedSlot(): Promise<IQuizRewardQueue | null> {
    return QuizRewardQueue && typeof QuizRewardQueue.findOneAndUpdate === 'function'
        ? QuizRewardQueue.findOneAndUpdate({ status: 'queued' }, { $set: { status: 'consumed', consumedAt: new Date() } }, { sort: { createdAt: 1 }, new: true })
        : null;
}

/** Rolls a claimed Quiz reward slot back to `'queued'` if subsequent QuizEvent creation fails. @param slotId - Claimed slot ID */
export async function releaseClaimedSlot(slotId: string | Types.ObjectId): Promise<void> {
    if (QuizRewardQueue && typeof QuizRewardQueue.findByIdAndUpdate === 'function') {
        await QuizRewardQueue.findByIdAndUpdate(slotId, { $set: { status: 'queued' }, $unset: { consumedAt: 1, quizEventId: 1, quizEventTitle: 1 } });
    }
}

/** Links a consumed Quiz reward slot to the created QuizEvent's ID and title (non-fatal on transient DB error). @param slotId - Slot ID @param quizEventId - Event ID @param quizEventTitle - Event title @returns Updated slot or null */
export async function linkClaimedSlotToEvent(slotId: string | Types.ObjectId, quizEventId: Types.ObjectId, quizEventTitle: string): Promise<IQuizRewardQueue | null> {
    if (!QuizRewardQueue || typeof QuizRewardQueue.findByIdAndUpdate !== 'function') return null;
    try { return await QuizRewardQueue.findByIdAndUpdate(slotId, { $set: { quizEventId, quizEventTitle } }, { new: true }); }
    catch (error) { console.warn('[QuizRewardQueue] Non-fatal error linking consumed slot to QuizEvent:', error); return null; }
}

/** Confirms a `'pending_confirm'` slot, creates the weekly QuizEvent with exact rewards + profile, and marks the slot `'consumed'`. @param slotId - Pending slot ID @param now - Reference timestamp @param extra - Optional overrides @returns Created event and consumed slot DTO */
export async function confirmPendingQuizSlotAndCreateEvent(
    slotId: string, now: Date = new Date(), extra?: Partial<CreateWeeklyQuizOptions>
): Promise<{ event: IQuizEvent; slot: QuizRewardQueueSlotDTO }> {
    const slot = await loadSlotOrThrow(slotId, 'Không tìm thấy suất thưởng chờ xác nhận.');
    if (slot.status !== 'pending_confirm') throw new AppError(409, 'Suất thưởng này không ở trạng thái chờ xác nhận.', 'QUIZ_QUEUE_SLOT_INVALID_STATE');
    await validateWeeklyQuizPreconditions(now);
    const claimed = await QuizRewardQueue.findOneAndUpdate({ _id: slot._id, status: 'pending_confirm' }, { $set: { status: 'consumed', consumedAt: now } }, { new: true });
    if (!claimed) throw new AppError(409, 'Suất thưởng này đã được xác nhận hoặc đã bị hủy.', 'QUIZ_QUEUE_SLOT_INVALID_STATE');
    const saved = claimed.pendingEventOptions ?? undefined;
    const topicIds = (extra?.topicIds?.length ? extra.topicIds : undefined)
        ?? (saved?.topicIds?.length ? saved.topicIds.map((id) => String(id)) : undefined)
        ?? (claimed.pendingProfile?.topicIds?.length ? claimed.pendingProfile.topicIds.map((id) => String(id)) : undefined);
    let event: IQuizEvent | null;
    try {
        event = await createWeeklyQuizEventForCurrentWeek(now, true, {
            title: extra?.title ?? saved?.title, description: extra?.description ?? saved?.description,
            maxAttemptsPerUser: extra?.maxAttemptsPerUser ?? saved?.maxAttemptsPerUser, attemptCooldownHours: extra?.attemptCooldownHours ?? saved?.attemptCooldownHours,
            questionsPerAttempt: extra?.questionsPerAttempt ?? saved?.questionsPerAttempt ?? claimed.pendingProfile?.questionsPerAttempt,
            rewardPerCorrect: extra?.rewardPerCorrect ?? saved?.rewardPerCorrect ?? claimed.pendingProfile?.rewardPerCorrect,
            topicIds, weeklyRewards: serializeWeeklyRewards(claimed.weeklyRewards),
        });
        if (!event) throw new AppError(409, 'Không thể tạo cuộc thi Quiz tuần.', 'QUIZ_WEEKLY_ALREADY_EXISTS');
    } catch (error) {
        await QuizRewardQueue.findByIdAndUpdate(claimed._id, { $set: { status: 'pending_confirm' }, $unset: { consumedAt: 1, quizEventId: 1, quizEventTitle: 1 } });
        throw error;
    }
    const linked = await linkClaimedSlotToEvent(claimed._id, event._id, event.title);
    return { event, slot: toQuizQueueSlotDTO(linked ?? claimed) };
}

/** Admin fast-create entry point: validates preconditions first, consumes FIFO queued slot (201), or prepares `'pending_confirm'` slot when empty (202). @param options - Optional overrides @param now - Reference timestamp @returns Creation or pending-confirm result */
export async function initiateAdminWeeklyQuizCreation(options?: CreateWeeklyQuizOptions, now: Date = new Date()): Promise<InitiateAdminWeeklyQuizResult> {
    await validateWeeklyQuizPreconditions(now);
    if (options?.weeklyRewards) {
        const event = await createWeeklyQuizEventForCurrentWeek(now, true, options);
        if (!event) throw new AppError(409, 'Không thể tạo cuộc thi Quiz tuần.', 'QUIZ_WEEKLY_ALREADY_EXISTS');
        return { created: true, event };
    }
    const claimedSlot = await claimOldestQueuedSlot();
    if (claimedSlot) {
        let event: IQuizEvent | null;
        try {
            const profile = await rollQuizContestProfile(extractProfileOverrides(options));
            event = await createWeeklyQuizEventForCurrentWeek(now, true, {
                ...options,
                questionsPerAttempt: options?.questionsPerAttempt ?? (profile.topicIds.length > 0 ? profile.questionsPerAttempt : undefined),
                rewardPerCorrect: options?.rewardPerCorrect ?? (profile.topicIds.length > 0 ? profile.rewardPerCorrect : undefined),
                topicIds: profile.topicIds.length > 0 ? profile.topicIds : undefined,
                weeklyRewards: serializeWeeklyRewards(claimedSlot.weeklyRewards),
            });
            if (!event) throw new AppError(409, 'Không thể tạo cuộc thi Quiz tuần.', 'QUIZ_WEEKLY_ALREADY_EXISTS');
        } catch (error) {
            await releaseClaimedSlot(claimedSlot._id);
            throw error;
        }
        await linkClaimedSlotToEvent(claimedSlot._id, event._id, event.title);
        return { created: true, event, consumedSlotId: String(claimedSlot._id) };
    }
    await QuizRewardQueue.deleteMany({ status: 'pending_confirm' });
    const excludeFrameIds = await collectReservedWeeklyFrameIds({ now });
    const [weeklyRewards, pendingProfile] = await Promise.all([
        generateUnifiedWeeklyRewards(undefined, { excludeFrameIds }), rollQuizContestProfile(extractProfileOverrides(options)),
    ]);
    const pendingDoc = await QuizRewardQueue.create({
        status: 'pending_confirm', source: 'manual_fast_create', weeklyRewards: toModelWeeklyRewards(weeklyRewards),
        pendingProfile: toModelProfile(pendingProfile), pendingEventOptions: buildPendingEventOptions(options),
    });
    return { created: false, requiresConfirmation: true, message: EMPTY_QUEUE_CONFIRM_MESSAGE, pendingSlot: toQuizQueueSlotDTO(pendingDoc) };
}
