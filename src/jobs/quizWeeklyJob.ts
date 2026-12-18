/**
 * Quiz Weekly Cron Jobs
 *
 * Schedules:
 * - '59 23 * * 0' (Sunday 23:59 VN): Distribute Top 1-2-3 rewards for active weekly quiz contest
 * - '1 0 * * 1'  (Monday 00:01 VN): Auto-create new weekly quiz contest when autoRotateWeekly=true
 *
 * Timezone: Asia/Ho_Chi_Minh (UTC+7)
 * Models affected: QuizEvent, QuizAttempt, User, UserInventory, MysteryBox, Notification, SystemConfig
 */
import cron from 'node-cron';
import {
    createWeeklyQuizEventForCurrentWeek,
    distributeWeeklyQuizRewards,
} from '../services/quizWeeklyService';

/**
 * Executes the Sunday weekly quiz reward distribution batch with duration & error logging.
 *
 * @returns Number of distributed winners (0 if no contest or empty leaderboard)
 */
export async function runWeeklyQuizDistributionJob(): Promise<number> {
    const startedAt = Date.now();
    try {
        const result = await distributeWeeklyQuizRewards();
        const distributedCount = result?.distributedCount ?? 0;
        const durationMs = Date.now() - startedAt;
        console.log(
            `✅ [QuizWeeklyJob] Distribution finished in ${durationMs}ms (eventId=${result?.eventId ?? 'none'}, winners=${distributedCount})`
        );
        return distributedCount;
    } catch (error) {
        const durationMs = Date.now() - startedAt;
        console.error(`❌ [QuizWeeklyJob] Distribution failed after ${durationMs}ms:`, error);
        return 0;
    }
}

/**
 * Executes the Monday weekly quiz auto-rotation check (respects autoRotateWeekly & paused guards).
 *
 * @returns True if a new weekly contest was created, false otherwise
 */
export async function runWeeklyQuizRotationJob(): Promise<boolean> {
    const startedAt = Date.now();
    try {
        const created = await createWeeklyQuizEventForCurrentWeek(new Date(), false);
        const durationMs = Date.now() - startedAt;
        console.log(
            `✅ [QuizWeeklyJob] Weekly rotation finished in ${durationMs}ms (created=${created ? created._id.toString() : 'skipped'})`
        );
        return Boolean(created);
    } catch (error) {
        const durationMs = Date.now() - startedAt;
        console.error(`❌ [QuizWeeklyJob] Weekly rotation failed after ${durationMs}ms:`, error);
        return false;
    }
}

/**
 * Registers both Quiz Weekly cron schedules (Sunday 23:59 VN distribution & Monday 00:01 VN rotation).
 */
export function startQuizWeeklyJob(): void {
    cron.schedule(
        '59 23 * * 0',
        async () => {
            await runWeeklyQuizDistributionJob();
        },
        { timezone: 'Asia/Ho_Chi_Minh' }
    );

    cron.schedule(
        '1 0 * * 1',
        async () => {
            await runWeeklyQuizRotationJob();
        },
        { timezone: 'Asia/Ho_Chi_Minh' }
    );

    console.log('📅 [Cron] Registered Quiz Weekly Jobs (Sun 23:59 & Mon 00:01 Asia/Ho_Chi_Minh)');
}
