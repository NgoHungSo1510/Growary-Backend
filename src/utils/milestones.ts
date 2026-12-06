import { User, MilestoneReward, Voucher } from '../models';
import { v4 as uuidv4 } from 'uuid';
import mongoose from 'mongoose';
import { GrantedRewards } from '../types';
import { notifyRewardReceived } from '../services/rewardNotificationService';

/**
 * Checks a user's current streak against configured MilestoneRewards and grants any
 * unclaimed milestone rewards (coins, gacha tickets, and reward vouchers).
 *
 * @param userId - Target user's ObjectId or string identifier
 * @returns Summary of newly granted milestone rewards (coins, gachaTickets, items, levelUps)
 */
export async function checkAndGrantMilestones(userId: string | mongoose.Types.ObjectId): Promise<GrantedRewards> {
    const rewards: GrantedRewards = { coins: 0, gachaTickets: 0, items: [], levelUps: [] };
    const user = await User.findById(userId);
    if (!user) return rewards;

    // Find all milestones
    const milestones = await MilestoneReward.find().populate('rewardItems');

    let isModified = false;
    const claimedNotices: Array<{ title: string; message: string; relatedId: string }> = [];

    for (const m of milestones) {
        // Skip if already claimed
        if (user.claimedMilestones.includes(m._id as any)) continue;

        let isMet = false;
        if (m.type === 'streak' && user.currentStreak >= m.target) {
            isMet = true;
        }

        if (isMet) {
            // Grant rewards
            if (m.coins > 0) {
                user.coins += m.coins;
                rewards.coins += m.coins;
            }
            if (m.gachaTickets > 0) {
                user.gachaTickets += m.gachaTickets;
                rewards.gachaTickets += m.gachaTickets;
            }

            // Grant product tickets (vouchers)
            if (m.rewardItems && m.rewardItems.length > 0) {
                for (const rw of m.rewardItems as any) {
                    await Voucher.create({
                        user: user._id,
                        reward: rw._id,
                        code: `GIFT-${uuidv4().slice(0, 8).toUpperCase()}`,
                        pointCostSnapshot: 0, // Gifted, costs 0
                        rewardTitleSnapshot: rw.title,
                    });

                    if (rw.stock !== undefined) {
                        rw.stock -= 1;
                        if (rw.stock <= 0) rw.isActive = false;
                        await rw.save();
                    }

                    rewards.items.push(rw.title);
                }
            }

            // Mark as claimed
            user.claimedMilestones.push(m._id as any);
            isModified = true;
            claimedNotices.push({
                title: `🏅 Đạt mốc Streak ${m.target} ngày`,
                message: `Nhận +${m.coins || 0} Xu${m.gachaTickets > 0 ? `, +${m.gachaTickets} Vé Gacha` : ''}${m.rewardItems?.length ? `, +${m.rewardItems.length} vật phẩm` : ''}.`,
                relatedId: m._id.toString(),
            });
        }
    }

    if (isModified) {
        await user.save();
        for (const notice of claimedNotices) {
            await notifyRewardReceived({ userId: user._id.toString(), ...notice });
        }
    }
    return rewards;
}
