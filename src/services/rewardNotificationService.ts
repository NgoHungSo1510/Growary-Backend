import mongoose from 'mongoose';
import { Notification } from '../models';

export interface RewardNotificationPayload {
    userId: string;
    title: string;
    message: string;
    relatedId?: string;
}

/**
 * Persist a single reward notification (`type: 'reward'`) into the user's mailbox.
 * Fire-and-forget safe: validates `userId` and catches database/model errors without throwing.
 *
 * @param params - Notification recipient, title, message, and optional related entity ID
 */
export async function notifyRewardReceived(params: RewardNotificationPayload): Promise<void> {
    try {
        if (!params.userId || !mongoose.Types.ObjectId.isValid(params.userId)) {
            return;
        }
        if (!Notification || typeof Notification.create !== 'function') {
            return;
        }

        await Notification.create({
            userId: params.userId,
            title: params.title,
            message: params.message,
            type: 'reward',
            ...(params.relatedId ? { relatedId: params.relatedId } : {}),
        });
    } catch (error) {
        console.error('[rewardNotificationService] Failed to create reward notification:', error);
    }
}

/**
 * Batch-persist reward notifications (`type: 'reward'`) using `Notification.insertMany`.
 * Filters out invalid `userId` values and never throws on failure.
 *
 * @param entries - List of reward notification payloads to insert
 */
export async function notifyRewardBulk(entries: RewardNotificationPayload[]): Promise<void> {
    try {
        if (!Array.isArray(entries) || entries.length === 0) {
            return;
        }
        if (!Notification || typeof Notification.insertMany !== 'function') {
            return;
        }

        const docs = entries
            .filter((entry) => Boolean(entry.userId) && mongoose.Types.ObjectId.isValid(entry.userId))
            .map((entry) => ({
                userId: entry.userId,
                title: entry.title,
                message: entry.message,
                type: 'reward' as const,
                ...(entry.relatedId ? { relatedId: entry.relatedId } : {}),
            }));

        if (docs.length === 0) {
            return;
        }

        await Notification.insertMany(docs);
    } catch (error) {
        console.error('[rewardNotificationService] Failed to bulk insert reward notifications:', error);
    }
}
