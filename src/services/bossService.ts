import { User, BossEvent, BossRecord, Journal, Voucher, SystemConfig, UserInventory } from '../models';
import { BossCollection, UserBossCollection } from '../models';
import { processLevelUp } from './levelService';
import * as seasonPassHooks from './seasonPassHooks';
import { notifyRewardReceived } from './rewardNotificationService';
import { v4 as uuidv4 } from 'uuid';
import { getStartOfDay } from '../constants';
import { PlayableMiniGameKey, MiniGameCatalogItem } from '../shared/boss';

export const DEFAULT_MINIGAME_CATALOG: MiniGameCatalogItem[] = [
    {
        key: 'tap',
        name: 'Bấm Liên Tục (Tap Rush)',
        description: 'Chạm nhanh để tích lũy sát thương phá khóa',
        icon: 'gesture-tap',
        enabled: true,
    },
    {
        key: 'reflex',
        name: 'Căn Tâm Phản Xạ (Reflex Timing)',
        description: 'Dừng thanh chạy đúng vùng tâm để gây sát thương chuẩn xác',
        icon: 'target',
        enabled: true,
    },
    {
        key: 'quiz',
        name: 'Giải Đố Nhanh (Quick Quiz)',
        description: 'Trả lời nhanh câu hỏi kiến thức của nhân vật để đánh đòn chí mạng',
        icon: 'help-circle-outline',
        enabled: true,
    },
    {
        key: 'memory',
        name: 'Lật Thẻ Trí Nhớ (Memory Cards)',
        description: 'Lật tìm các cặp thẻ tương ứng để giải phóng ấn chú',
        icon: 'cards-outline',
        enabled: true,
    },
];

/**
 * Lấy danh mục các minigame Boss và trạng thái bật/tắt từ cấu hình hệ thống
 * @returns Danh sách minigame kèm trạng thái enabled
 */
export async function getMiniGameCatalog(): Promise<MiniGameCatalogItem[]> {
    const config = await SystemConfig.findOne({ key: 'boss_minigames_config' });
    if (!config || !Array.isArray(config.value)) {
        return DEFAULT_MINIGAME_CATALOG;
    }
    const savedKeys = config.value as PlayableMiniGameKey[];
    return DEFAULT_MINIGAME_CATALOG.map((item) => ({
        ...item,
        enabled: savedKeys.includes(item.key),
    }));
}

/**
 * Cập nhật danh sách các minigame được kích hoạt
 * @param enabledKeys - Danh sách key minigame được bật
 * @returns Danh mục minigame sau khi cập nhật
 */
export async function updateMiniGameCatalog(
    enabledKeys: PlayableMiniGameKey[]
): Promise<MiniGameCatalogItem[]> {
    const validKeys: PlayableMiniGameKey[] = ['tap', 'reflex', 'quiz', 'memory'];
    const filtered = enabledKeys.filter((k) => validKeys.includes(k));
    if (filtered.length === 0) {
        throw new Error('At least one minigame must remain enabled');
    }
    await SystemConfig.findOneAndUpdate(
        { key: 'boss_minigames_config' },
        { value: filtered },
        { upsert: true, new: true }
    );
    return getMiniGameCatalog();
}

export const distributeBossRewards = async (bossId: string) => {
    try {
        // Guard chống race condition
        const boss = await BossEvent.findOneAndUpdate(
            { _id: bossId, isRewardDistributed: false },
            { isRewardDistributed: true },
            { new: true }
        );
        if (!boss) {
            console.log(`Boss ${bossId}: rewards already distributed, skipping.`);
            return;
        }
        await boss.populate('rewardItems');
        console.log(`Distributing rewards for: ${boss.title}`);

        // Lấy tất cả records có đóng góp, sort theo totalDamageDealt DESC (Top ranking)
        const records = await BossRecord.find({ eventId: bossId, totalDamageDealt: { $gt: 0 } })
            .sort({ totalDamageDealt: -1 });

        // Hệ số thưởng: Top 1=100%, Top 2=75%, Top 3=50%, Top 4+=25%
        const getRankMultiplier = (index: number): number => {
            if (index === 0) return 1.0;
            if (index === 1) return 0.75;
            if (index === 2) return 0.5;
            return 0.25;
        };

        for (let i = 0; i < records.length; i++) {
            const record = records[i];
            const user = await User.findById(record.userId);
            if (!user) continue;

            const multiplier = getRankMultiplier(i);

            // Thưởng gốc x hệ số Top
            const bonusCoins = Math.floor(boss.baseRewardCoins * multiplier);
            const bonusXp = Math.floor(boss.baseRewardXp * multiplier);
            const bonusTickets = Math.floor((boss.gachaTickets || 0) * multiplier);

            // Rương cá nhân (accumulatedCoins từ quest hàng ngày) — luôn 100%, không giảm theo Top
            const personalChest = record.accumulatedCoins;

            user.coins += bonusCoins + personalChest;
            user.currentPoints += bonusXp;
            user.totalPointsEarned += bonusXp;
            if (bonusTickets > 0) user.gachaTickets += bonusTickets;

            // Đánh dấu đã mở khóa câu chuyện
            record.hasUnlockedStory = true;
            await record.save();

            // Distribute item rewards (tất cả user có đóng góp đều nhận)
            if (boss.rewardItems && boss.rewardItems.length > 0) {
                for (const rw of boss.rewardItems as any) {
                    await Voucher.create({
                        user: user._id,
                        reward: rw._id,
                        code: `BOSS-${uuidv4().slice(0, 8).toUpperCase()}`,
                        pointCostSnapshot: 0,
                        rewardTitleSnapshot: rw.title,
                    });
                    if (rw.stock !== undefined) {
                        rw.stock -= 1;
                        if (rw.stock <= 0) rw.isActive = false;
                        await rw.save();
                    }
                }
            }
            
            // Distribute special items (e.g. Mystery Boxes)
            if (boss.mysteryBoxRewards && boss.mysteryBoxRewards.length > 0) {
                for (const mbId of boss.mysteryBoxRewards) {
                    await UserInventory.findOneAndUpdate(
                        { user: user._id, 'items.itemType': 'mystery_box', 'items.mysteryBox': mbId },
                        { $inc: { 'items.$.quantity': 1 } },
                        { new: true }
                    ).then(async (updated) => {
                        if (!updated) {
                            await UserInventory.findOneAndUpdate(
                                { user: user._id },
                                { $push: { items: { itemType: 'mystery_box', mysteryBox: mbId, quantity: 1 } } },
                                { upsert: true, new: true }
                            );
                        }
                    });
                }
            }

            if (bonusXp > 0) await processLevelUp(user, bonusXp);
            await user.save();

            // Cập nhật UserBossCollection — đánh dấu boss đã unlock
            if (boss.collectionId) {
                const userCol = await UserBossCollection.findOneAndUpdate(
                    { userId: user._id, collectionId: boss.collectionId },
                    { $addToSet: { unlockedBosses: boss._id } },
                    { upsert: true, new: true }
                );
                if (userCol) {
                    const totalInCollection = await BossEvent.countDocuments({ collectionId: boss.collectionId });
                    if (userCol.unlockedBosses.length >= totalInCollection && !userCol.isCompleted) {
                        userCol.isCompleted = true;
                        userCol.completedAt = new Date();
                        await userCol.save();
                        console.log(`User ${user.username} completed collection!`);
                    }
                }
            }

            // Journal auto-log
            const today = getStartOfDay();
            const rankLabel = i === 0 ? 'Top 1' : i === 1 ? 'Top 2' : i === 2 ? 'Top 3' : `Top ${i + 1}`;
            await Journal.findOneAndUpdate(
                { user: user._id, date: today },
                {
                    $push: {
                        autoLogs: {
                            taskId: boss._id,
                            taskTitle: `Mo khoa nhan vat: ${boss.title} (${rankLabel} — ${bonusCoins} Xu, ${bonusXp} XP)`,
                            completedAt: new Date(),
                        },
                    },
                    $inc: { totalTasksCompleted: 1, totalPointsEarned: bonusXp },
                },
                { upsert: true }
            );

            console.log(`${rankLabel} ${user.username}: ${bonusCoins + personalChest} Coins, ${bonusXp} XP, ${bonusTickets} Tickets`);
            await seasonPassHooks.onBossDefeated(user._id.toString(), bonusCoins + personalChest, bonusXp);
            await notifyRewardReceived({
                userId: user._id.toString(),
                title: `⚔️ Chiến thắng Boss: ${boss.title}`,
                message: `${rankLabel}: Nhận +${bonusCoins + personalChest} Xu, +${bonusXp} XP${bonusTickets > 0 ? `, +${bonusTickets} Vé Gacha` : ''}.`,
                relatedId: boss._id.toString(),
            });
        }
    } catch (error) {
        console.error('Error distributing boss rewards:', error);
    }
};

export const getStartOfWeek = (): Date => {
    const now = new Date();
    const vnOffset = 7 * 60 * 60 * 1000;
    const vnNow = new Date(now.getTime() + vnOffset);
    const day = vnNow.getUTCDay(); // 0=CN, 1=T2... 6=T7
    const diff = (day === 0 ? -6 : 1 - day);
    const monday = new Date(vnNow);
    monday.setUTCDate(vnNow.getUTCDate() + diff);
    monday.setUTCHours(0, 0, 0, 0);
    return new Date(monday.getTime() - vnOffset);
};

export const checkWeeklyRotation = async (): Promise<void> => {
    try {
        const currentWeekStart = getStartOfWeek();

        // Đọc lần rotate cuối từ DB
        const config = await SystemConfig.findOne({ key: 'lastBossRotation' });
        const lastRotation = config?.value ? new Date(config.value) : null;

        // Nếu đã rotate trong vòng 7 ngày (1 tuần) → không làm gì
        if (lastRotation) {
            const timeDiff = currentWeekStart.getTime() - lastRotation.getTime();
            const daysDiff = Math.floor(timeDiff / (1000 * 3600 * 24));
            if (daysDiff < 7) return;
        }

        console.log('🔄 New week detected — performing boss rotation...');

        // Atomic lock để tránh race condition (nhiều user vào cùng lúc)
        const lockResult = await SystemConfig.findOneAndUpdate(
            {
                key: 'rotationLock',
                $or: [
                    { value: 'unlocked' },
                    { updatedAt: { $lt: new Date(Date.now() - 60000) } } // lock expire 60s
                ]
            },
            { value: 'locked' },
            { upsert: true, new: true }
        ).catch(() => null);

        if (!lockResult) {
            console.log('🔒 Rotation already in progress by another request, skipping.');
            return;
        }

        await performWeeklyRotation(currentWeekStart);

        // Cập nhật thời gian rotate + release lock
        await SystemConfig.findOneAndUpdate(
            { key: 'lastBossRotation' },
            { value: currentWeekStart.toISOString() },
            { upsert: true }
        );
        await SystemConfig.findOneAndUpdate(
            { key: 'rotationLock' },
            { value: 'unlocked' }
        );

        console.log('✅ Boss rotation complete.');
    } catch (error) {
        console.error('❌ Error in checkWeeklyRotation:', error);
        // Release lock nếu lỗi
        await SystemConfig.findOneAndUpdate({ key: 'rotationLock' }, { value: 'unlocked' }).catch(() => {});
    }
};

export const performWeeklyRotation = async (weekStart: Date): Promise<void> => {
    // BƯỚC 1: Kết thúc boss của tuần vừa qua (cả active lẫn completed) — chuyển tất cả về pool (R6, R7)
    const currentWeekBosses = await BossEvent.find({
        $or: [
            { status: 'active' },
            { status: 'completed', weekActivatedAt: { $ne: null } },
        ],
    });

    for (const boss of currentWeekBosses) {
        if (boss.currentHp <= 0) {
            // Boss đã bị tiêu diệt tuần này → về pool, reset HP, tăng defeatedCount, bỏ limited
            boss.status = 'pool';
            boss.currentHp = boss.maxHp;
            boss.defeatedCount = (boss.defeatedCount || 0) + 1;
            boss.isLimited = false;
            boss.isRewardDistributed = false;
            boss.weekActivatedAt = undefined;
            await boss.save();
            console.log(`  ✅ "${boss.title}" was completed — reset to pool (defeatedCount: ${boss.defeatedCount}).`);
        } else {
            // Boss chưa bị tiêu diệt → về pool, tăng timesReturned
            boss.status = 'pool';
            boss.currentHp = boss.maxHp;
            boss.timesReturned = (boss.timesReturned || 0) + 1;
            boss.isRewardDistributed = false;
            boss.weekActivatedAt = undefined;
            await boss.save();
            console.log(`  🔁 "${boss.title}" returned to pool (timesReturned: ${boss.timesReturned})`);
        }
    }

    // Helper: bốc N boss từ pool, ưu tiên boss chưa từng bị đánh bại (defeatedCount: 0) trước (R7)
    const pickFromPool = async (count: number) => {
        if (count <= 0) return [];
        const pool = await BossEvent.find({ status: 'pool' }).sort({ defeatedCount: 1, timesReturned: 1 });
        if (pool.length === 0) return [];
        const minReturns = pool[0].timesReturned;
        const lowestTier = pool.filter(b => b.timesReturned === minReturns);
        const shuffledTier = [...lowestTier].sort(() => Math.random() - 0.5);
        const selected = [...shuffledTier];
        if (selected.length < count) {
            const nextTier = pool.filter(b => b.timesReturned > minReturns).sort(() => Math.random() - 0.5);
            selected.push(...nextTier.slice(0, count - selected.length));
        }
        return selected.slice(0, count);
    };

    // BƯỚC 2: Tìm upcoming bosses và kích hoạt
    const upcomingBosses = await BossEvent.find({ status: 'upcoming' });
    let neededActive = 2;
    if (upcomingBosses.length > 0) {
        for (const boss of upcomingBosses) {
            boss.status = 'active';
            boss.weekActivatedAt = weekStart;
            await boss.save();
            console.log(`  🎯 Activated from upcoming: "${boss.title}"`);
        }
        neededActive -= upcomingBosses.length;
    }

    // Fallback nếu thiếu (do chưa có upcoming nào)
    if (neededActive > 0) {
        const fallbackActives = await pickFromPool(neededActive);
        for (const boss of fallbackActives) {
            boss.status = 'active';
            boss.weekActivatedAt = weekStart;
            await boss.save();
            console.log(`  🎯 Activated from pool (fallback): "${boss.title}"`);
        }
    }

    // BƯỚC 3: Bốc 2 boss mới thành upcoming cho tuần sau (chỉ pick từ 'pool')
    const newUpcoming = await pickFromPool(2);
    for (const boss of newUpcoming) {
        boss.status = 'upcoming';
        await boss.save();
        console.log(`  🔮 Set upcoming: "${boss.title}"`);
    }
};

// DEPRECATED in V2.1 — giữ lại để không break imports cũ
export const checkAndActivateBosses = async (): Promise<void> => {
    await checkWeeklyRotation();
};

/**
 * Gán, đổi hoặc gỡ danh sách nhân vật vào/ra khỏi bộ sưu tập
 * @param bossIds - Mảng ID nhân vật cần cập nhật
 * @param collectionId - ID bộ sưu tập đích (hoặc null/chuỗi rỗng để gỡ)
 * @returns Số lượng nhân vật đã cập nhật và collectionId mới
 */
export async function assignBossesToCollection(
    bossIds: string[],
    collectionId?: string | null
): Promise<{ updatedCount: number; collectionId: string | null }> {
    const validBossIds = Array.isArray(bossIds)
        ? bossIds.map((id) => String(id).trim()).filter((id) => id.length > 0)
        : [];
    if (validBossIds.length === 0) {
        throw new Error('Danh sách nhân vật không được để trống');
    }

    const normalizedColId =
        collectionId && String(collectionId).trim() !== ''
            ? String(collectionId).trim()
            : null;

    if (normalizedColId !== null) {
        const targetCollection = await BossCollection.findById(normalizedColId);
        if (!targetCollection) {
            throw new Error('Bộ sưu tập đích không tồn tại');
        }
    }

    const res = await BossEvent.updateMany(
        { _id: { $in: validBossIds } },
        { $set: { collectionId: normalizedColId } }
    );

    return {
        updatedCount: res.modifiedCount ?? validBossIds.length,
        collectionId: normalizedColId,
    };
}

