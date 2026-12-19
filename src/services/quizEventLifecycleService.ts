import mongoose from 'mongoose';
import { QuizEventDTO, QuizEventStatus, QuizWeeklyRewardsDTO, QuizWeeklyRewardTierDTO } from '@shared';
import { QuizEvent, IQuizEvent } from '../models';
import { IQuizWeeklyRewards, IQuizWeeklyRewardTier } from '../models/QuizEvent';
import { AppError } from '../middleware/errorHandler';

let inFlightWeeklyMaintenance: Promise<void> | null = null;

/**
 * Triggers fire-and-forget weekly quiz settlement and optional auto-rotation with
 * in-process promise coalescing so concurrent requests share one in-flight run.
 *
 * @param now - Reference timestamp for settlement and rotation checks
 * @returns Shared in-flight maintenance promise
 */
export function triggerWeeklyQuizMaintenance(now: Date = new Date()): Promise<void> {
    if (inFlightWeeklyMaintenance) {
        return inFlightWeeklyMaintenance;
    }

    inFlightWeeklyMaintenance = import('./quizWeeklyService')
        .then(async (m) => {
            await m.settlePendingWeeklyQuizEvents(now);
            await m.createWeeklyQuizEventForCurrentWeek(now, false);
        })
        .catch(() => undefined)
        .finally(() => {
            inFlightWeeklyMaintenance = null;
        });

    return inFlightWeeklyMaintenance;
}

function serializeWeeklyTier(tier: IQuizWeeklyRewardTier): QuizWeeklyRewardTierDTO {
    return {
        box: {
            boxId: tier.box.boxId ? tier.box.boxId.toString() : undefined,
            name: tier.box.name,
            rarity: tier.box.rarity,
            color: tier.box.color,
        },
        coins: tier.coins,
        xp: tier.xp,
        tickets: tier.tickets,
        frame: tier.frame
            ? {
                  frameId: tier.frame.frameId,
                  name: tier.frame.name,
                  rarity: tier.frame.rarity,
                  visualMode: tier.frame.visualMode,
                  colors: tier.frame.colors,
                  animationType: tier.frame.animationType,
                  badgeIcon: tier.frame.badgeIcon,
              }
            : null,
    };
}

/**
 * Serializes a Mongoose IQuizWeeklyRewards object into a QuizWeeklyRewardsDTO.
 *
 * @param rewards - Raw weekly rewards subdocument
 * @returns Serialized QuizWeeklyRewardsDTO
 */
export function serializeWeeklyRewards(rewards: IQuizWeeklyRewards): QuizWeeklyRewardsDTO {
    return {
        top1: serializeWeeklyTier(rewards.top1),
        top2: serializeWeeklyTier(rewards.top2),
        top3: serializeWeeklyTier(rewards.top3),
    };
}

/**
 * Synchronizes time-based QuizEvent lifecycle transitions without touching paused events.
 * Transitions active events past endTime to completed, and activates at most one eligible
 * upcoming event only if no other active event currently exists.
 *
 * @param now - Reference timestamp used to evaluate event windows
 * @returns Resolves when status synchronization is complete
 */
export async function syncQuizEventStatuses(now: Date = new Date()): Promise<void> {
    await QuizEvent.updateMany(
        { status: 'active', endTime: { $lte: now } },
        { $set: { status: 'completed' } }
    );

    const existingActive = await QuizEvent.findOne({ status: 'active' });
    if (existingActive) {
        return;
    }

    await QuizEvent.findOneAndUpdate(
        {
            status: 'upcoming',
            startTime: { $lte: now },
            endTime: { $gt: now },
        },
        { $set: { status: 'active' } },
        { sort: { startTime: -1 }, new: true }
    );
}

/**
 * Retrieves the currently active QuizEvent within its valid time window after syncing statuses.
 * Never activates or returns events whose status is 'paused'.
 *
 * @param now - Reference timestamp for active window validation
 * @returns The active QuizEvent document or null if none is active
 */
export async function getActiveQuizEvent(now: Date = new Date()): Promise<IQuizEvent | null> {
    void triggerWeeklyQuizMaintenance(now);
    await syncQuizEventStatuses(now);
    return QuizEvent.findOne(
        {
            status: 'active',
            startTime: { $lte: now },
            endTime: { $gt: now },
        },
        null,
        { sort: { startTime: -1 } }
    );
}

/**
 * Ensures no other QuizEvent is currently active before creating or activating an event.
 * Syncs statuses first so expired active events naturally transition to completed.
 *
 * @param excludeEventId - Optional event ID to exclude from the conflict check
 * @param now - Reference timestamp for status synchronization
 * @returns Resolves if no conflict exists; throws HTTP 409 AppError otherwise
 */
export async function ensureNoOtherActiveQuizEvent(
    excludeEventId?: string,
    now: Date = new Date()
): Promise<void> {
    await syncQuizEventStatuses(now);

    const filter: Record<string, unknown> = { status: 'active' };
    if (excludeEventId) {
        filter._id = { $ne: new mongoose.Types.ObjectId(excludeEventId) };
    }

    const conflict = await QuizEvent.findOne(filter);
    if (conflict) {
        throw new AppError(
            409,
            'Đang có cuộc thi Quiz khác đang hoạt động. Vui lòng tạm dừng hoặc kết thúc cuộc thi hiện tại trước khi kích hoạt cuộc thi mới.',
            'QUIZ_ACTIVE_EVENT_CONFLICT'
        );
    }
}

/**
 * Transitions a QuizEvent to a target status with pause metadata tracking and single-active guard.
 *
 * @param eventId - Target QuizEvent ID
 * @param nextStatus - Desired target status ('upcoming' | 'active' | 'paused' | 'completed')
 * @param adminUserId - Optional ID of the admin performing the transition
 * @param now - Reference timestamp for pause metadata and lifecycle checks
 * @returns Updated QuizEvent document
 */
export async function setQuizEventStatus(
    eventId: string,
    nextStatus: QuizEventStatus,
    adminUserId?: string,
    now: Date = new Date()
): Promise<IQuizEvent> {
    const existing = await QuizEvent.findById(eventId);
    if (!existing) {
        throw new AppError(404, 'Không tìm thấy sự kiện', 'QUIZ_NOT_FOUND');
    }

    if (nextStatus === 'active' && new Date(existing.endTime).getTime() <= now.getTime()) {
        throw new AppError(
            400,
            'Không thể tiếp tục cuộc thi đã quá hạn kết thúc. Hãy gia hạn thời gian kết thúc trước.',
            'QUIZ_EVENT_EXPIRED'
        );
    }

    if (nextStatus === 'active') {
        await ensureNoOtherActiveQuizEvent(eventId, now);
    }

    const setFields: Record<string, unknown> = { status: nextStatus };
    if (nextStatus === 'paused') {
        setFields.pausedAt = now;
        setFields.pausedBy = adminUserId ? new mongoose.Types.ObjectId(adminUserId) : null;
    } else {
        setFields.pausedAt = null;
        setFields.pausedBy = null;
    }

    const updated = await QuizEvent.findByIdAndUpdate(
        eventId,
        { $set: setFields },
        { new: true }
    );
    if (!updated) {
        throw new AppError(404, 'Không tìm thấy sự kiện', 'QUIZ_NOT_FOUND');
    }

    return updated;
}

/**
 * Maps a QuizEvent Mongoose document into a public QuizEventDTO.
 *
 * @param event - QuizEvent document
 * @param topicNames - Optional hydrated topic names aligned with event.topicIds
 * @returns Serialized QuizEventDTO
 */
export function toQuizEventDTO(event: IQuizEvent, topicNames?: string[]): QuizEventDTO {
    return {
        _id: event._id.toString(),
        title: event.title,
        description: event.description,
        startTime: event.startTime.toISOString(),
        endTime: event.endTime.toISOString(),
        status: event.status,
        colorBg: event.colorBg,
        colorIcon: event.colorIcon,
        iconName: event.iconName,
        rewardPerCorrect: event.rewardPerCorrect,
        maxAttemptsPerUser: event.maxAttemptsPerUser,
        attemptCooldownHours: event.attemptCooldownHours,
        questionsPerAttempt: event.questionsPerAttempt,
        isWeekly: event.isWeekly,
        weekStart: event.weekStart,
        weekEnd: event.weekEnd,
        weeklyRewards: event.weeklyRewards ? serializeWeeklyRewards(event.weeklyRewards) : undefined,
        isDistributed: event.isDistributed,
        distributedAt: event.distributedAt ? event.distributedAt.toISOString() : null,
        pausedAt: event.pausedAt ? event.pausedAt.toISOString() : null,
        ...(event.topicIds && event.topicIds.length > 0
            ? {
                  topicIds: event.topicIds.map((id) => id.toString()),
                  ...(topicNames && topicNames.length > 0 ? { topicNames } : {}),
              }
            : {}),
        ...(event.distributedWinners && event.distributedWinners.length > 0
            ? {
                  distributedWinners: [...event.distributedWinners]
                      .sort((a, b) => a.rank - b.rank)
                      .map((w) => ({
                          rank: w.rank,
                          userId: w.userId.toString(),
                          username: w.username,
                          score: w.score,
                      })),
              }
            : {}),
    };
}
