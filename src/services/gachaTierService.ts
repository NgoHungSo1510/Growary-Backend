import cron from 'node-cron';
import { GachaTierDecayCandidateDTO, GachaTierDecayRunResultDTO } from '@shared';
import { User, IUser, Notification } from '../models';
import { AppError } from '../middleware/errorHandler';

export const GACHA_TIER_DECAY_DAYS = 14;
export const GACHA_TIER_DECAY_MS = GACHA_TIER_DECAY_DAYS * 24 * 60 * 60 * 1000; // 14 ngày (2 tuần)
export const GACHA_SAFE_LOCK_TIER = 3; // Tầng 3 khóa chốt vĩnh viễn, không bao giờ hạ dưới tầng này
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Ánh xạ chuẩn hóa mã phẩm chất từ Gacha (normal, legend...) sang MysteryBox (common, legendary...).
 * @param rarity - Chuỗi độ hiếm đầu vào
 * @returns Độ hiếm chuẩn của MysteryBox
 */
export function mapGachaRarityToBoxRarity(rarity?: string): 'common' | 'rare' | 'epic' | 'legendary' {
    if (!rarity) return 'common';
    const normalized = rarity.toLowerCase().trim();
    if (normalized === 'normal' || normalized === 'common') return 'common';
    if (normalized === 'rare') return 'rare';
    if (normalized === 'epic') return 'epic';
    if (normalized === 'legend' || normalized === 'legendary') return 'legendary';
    return 'common';
}

export interface TierDecayEvaluationResult {
    decayed: boolean;
    previousTier: number;
    currentTier: number;
    newTier: number;
}

function computeNextTierOnDecay(previousTier: number): number {
    if (previousTier === 2) return 1;
    if (previousTier > GACHA_SAFE_LOCK_TIER) {
        return Math.max(GACHA_SAFE_LOCK_TIER, previousTier - 1);
    }
    return previousTier;
}

async function applyDecayToUser(
    user: IUser,
    previousTier: number,
    nextTier: number,
    now: Date
): Promise<void> {
    user.gachaTier = nextTier;
    user.gachaSpinsInTier = 0;
    user.gachaTierEnteredAt = now;
    await user.save();

    try {
        await Notification.create({
            userId: user._id,
            title: '⚠️ Hạ Tầng Vòng Quay May Mắn',
            message: `Do đã qua ${GACHA_TIER_DECAY_DAYS} ngày kể từ chu kỳ trước, bạn đã được chuyển từ Tầng ${previousTier} về Tầng ${nextTier}. Hãy quay trúng vật phẩm Huyền Thoại để thăng tầng và giữ vững chốt an toàn Tầng ${GACHA_SAFE_LOCK_TIER}!`,
            type: 'system',
        });
    } catch (error) {
        console.error(`❌ [GachaTierDecay] Lỗi gửi notification cho user ${String(user._id)}:`, error);
    }
}

/**
 * Kiểm tra và xử lý hạ tầng Gacha sau mỗi 14 ngày (hỗ trợ tối đa 12 tầng).
 * - Tầng 1 và Tầng 3: Không bao giờ hạ.
 * - Tầng 2: Nếu đã ở tầng >= 14 ngày, hạ về Tầng 1.
 * - Tầng 4..12: Nếu đã ở tầng >= 14 ngày, hạ 1 tầng nhưng chặn sàn ở Tầng 3.
 * - User thiếu `gachaTierEnteredAt`: backfill `now` và không hạ ở lần đầu.
 *
 * @param userOrId - Đối tượng User Mongoose document hoặc userId string
 * @param now - Thời điểm đánh giá (mặc định hiện tại)
 * @returns Kết quả đánh giá hạ tầng
 */
export async function evaluateUserGachaTierDecay(
    userOrId: IUser | string,
    now: Date = new Date()
): Promise<TierDecayEvaluationResult> {
    const user = typeof userOrId === 'string' ? await User.findById(userOrId) : userOrId;
    if (!user) {
        throw new AppError(404, 'User not found');
    }

    const previousTier = user.gachaTier || 1;

    if (previousTier <= 1 || previousTier === GACHA_SAFE_LOCK_TIER) {
        return {
            decayed: false,
            previousTier,
            currentTier: previousTier,
            newTier: previousTier,
        };
    }

    if (!user.gachaTierEnteredAt) {
        user.gachaTierEnteredAt = now;
        await user.save();
        return {
            decayed: false,
            previousTier,
            currentTier: previousTier,
            newTier: previousTier,
        };
    }

    const enteredAtDate = new Date(user.gachaTierEnteredAt);
    const elapsedMs = now.getTime() - enteredAtDate.getTime();

    if (elapsedMs >= GACHA_TIER_DECAY_MS) {
        const nextTier = computeNextTierOnDecay(previousTier);
        if (nextTier !== previousTier) {
            await applyDecayToUser(user, previousTier, nextTier, now);
            return {
                decayed: true,
                previousTier,
                currentTier: nextTier,
                newTier: nextTier,
            };
        }
    }

    return {
        decayed: false,
        previousTier,
        currentTier: previousTier,
        newTier: previousTier,
    };
}

/**
 * Xem trước danh sách user đủ điều kiện hạ cấp tầng Gacha (read-only, không ghi DB).
 * Loại trừ user chưa có `gachaTierEnteredAt` (vì lần chạy thực sẽ chỉ backfill mà không hạ ngay).
 *
 * @param now - Thời điểm tham chiếu để tính số ngày ở tầng
 * @returns Danh sách ứng viên đủ điều kiện hạ tầng
 */
export async function previewGachaTierDecay(now: Date = new Date()): Promise<GachaTierDecayCandidateDTO[]> {
    const users = await User.find({
        gachaTier: { $gt: 1, $ne: GACHA_SAFE_LOCK_TIER },
    })
        .select('username email gachaTier gachaTierEnteredAt')
        .lean();

    const candidates: GachaTierDecayCandidateDTO[] = [];

    for (const user of users) {
        const currentTier = user.gachaTier || 1;
        if (currentTier <= 1 || currentTier === GACHA_SAFE_LOCK_TIER) continue;
        if (!user.gachaTierEnteredAt) continue;

        const enteredAt = new Date(user.gachaTierEnteredAt);
        const elapsedMs = now.getTime() - enteredAt.getTime();
        if (elapsedMs < GACHA_TIER_DECAY_MS) continue;

        const nextTier = computeNextTierOnDecay(currentTier);
        if (nextTier === currentTier) continue;

        candidates.push({
            userId: String(user._id),
            username: user.username,
            email: user.email,
            currentTier,
            nextTier,
            daysInTier: Math.floor(elapsedMs / DAY_MS),
            enteredAt: enteredAt.toISOString(),
        });
    }

    candidates.sort((a, b) => b.currentTier - a.currentTier || b.daysInTier - a.daysInTier);
    return candidates;
}

/**
 * Chạy kiểm tra và hạ cấp tầng hàng loạt cho toàn bộ user đủ điều kiện,
 * đồng thời backfill `gachaTierEnteredAt` cho user cũ và gửi Notification cho user bị hạ tầng.
 *
 * @param now - Thời điểm đánh giá
 * @returns Báo cáo tổng hợp số lượng kiểm tra, hạ tầng, backfill và danh sách user bị hạ
 */
export async function runBatchGachaTierDecay(now: Date = new Date()): Promise<GachaTierDecayRunResultDTO> {
    const users = await User.find({
        gachaTier: { $gt: 1, $ne: GACHA_SAFE_LOCK_TIER },
    })
        .select('username email gachaTier gachaTierEnteredAt')
        .lean();

    let decayedCount = 0;
    let backfilledCount = 0;
    const decayedUsers: GachaTierDecayCandidateDTO[] = [];
    const bulkOps: Array<{
        updateOne: {
            filter: { _id: unknown };
            update: { $set: { gachaTier?: number; gachaSpinsInTier?: number; gachaTierEnteredAt: Date } };
        };
    }> = [];
    const notifications: Array<{
        userId: unknown;
        title: string;
        message: string;
        type: 'system';
    }> = [];

    for (const user of users) {
        try {
            const currentTier = user.gachaTier || 1;
            if (currentTier <= 1 || currentTier === GACHA_SAFE_LOCK_TIER) continue;

            if (!user.gachaTierEnteredAt) {
                bulkOps.push({
                    updateOne: {
                        filter: { _id: user._id },
                        update: { $set: { gachaTierEnteredAt: now } },
                    },
                });
                backfilledCount++;
                continue;
            }

            const enteredAt = new Date(user.gachaTierEnteredAt);
            const elapsedMs = now.getTime() - enteredAt.getTime();
            if (elapsedMs < GACHA_TIER_DECAY_MS) continue;

            const nextTier = computeNextTierOnDecay(currentTier);
            if (nextTier === currentTier) continue;

            bulkOps.push({
                updateOne: {
                    filter: { _id: user._id },
                    update: { $set: { gachaTier: nextTier, gachaSpinsInTier: 0, gachaTierEnteredAt: now } },
                },
            });
            notifications.push({
                userId: user._id,
                title: '⚠️ Hạ Tầng Vòng Quay May Mắn',
                message: `Do đã qua ${GACHA_TIER_DECAY_DAYS} ngày kể từ chu kỳ trước, bạn đã được chuyển từ Tầng ${currentTier} về Tầng ${nextTier}. Hãy quay trúng vật phẩm Huyền Thoại để thăng tầng và giữ vững chốt an toàn Tầng ${GACHA_SAFE_LOCK_TIER}!`,
                type: 'system',
            });
            decayedCount++;
            decayedUsers.push({
                userId: String(user._id),
                username: user.username,
                email: user.email,
                currentTier,
                nextTier,
                daysInTier: Math.floor(elapsedMs / DAY_MS),
                enteredAt: enteredAt.toISOString(),
            });
        } catch (error) {
            console.error(`❌ [GachaTierDecay] Lỗi tính toán user ${String(user._id)}:`, error);
        }
    }

    if (bulkOps.length > 0) {
        await User.bulkWrite(bulkOps, { ordered: false });
    }

    if (notifications.length > 0) {
        try {
            await Notification.insertMany(notifications, { ordered: false });
        } catch (notifError) {
            console.error('❌ [GachaTierDecay] Lỗi gửi notification hàng loạt:', notifError);
        }
    }

    return {
        checkedUsers: users.length,
        decayedCount,
        backfilledCount,
        decayedUsers,
    };
}

/**
 * Đăng ký Cron Job kiểm tra hạ cấp tầng Gacha chạy hàng ngày lúc 00:05 giờ Việt Nam.
 */
export function startGachaTierDecayCron(): void {
    cron.schedule(
        '5 0 * * *',
        async () => {
            try {
                await runBatchGachaTierDecay();
            } catch (error) {
                console.error('❌ [Cron] Lỗi chạy runBatchGachaTierDecay:', error);
            }
        },
        { timezone: 'Asia/Ho_Chi_Minh' }
    );
}
