import { QuizStreakMilestoneDTO, QuizStreakRewardConfigDTO } from '@shared';
import { SystemConfig } from '../models';

export const QUIZ_STREAK_CONFIG_KEY = 'quiz_streak_reward_config';

/** Default Admin-configurable quiz streak milestones and perfect/speed bonus rewards. */
export const DEFAULT_QUIZ_STREAK_REWARD_CONFIG: QuizStreakRewardConfigDTO = {
    enabled: true,
    milestones: [
        { streak: 3, bonusCoins: 30 },
        { streak: 5, bonusCoins: 50 },
        { streak: 10, bonusCoins: 100 },
        { streak: 15, bonusCoins: 150 },
        { streak: 20, bonusCoins: 200 },
    ],
    perfectTickets: 1,
    perfectXpBonus: 100,
    speedBonusCoins: 10,
};

function cloneDefaultConfig(): QuizStreakRewardConfigDTO {
    return {
        ...DEFAULT_QUIZ_STREAK_REWARD_CONFIG,
        milestones: DEFAULT_QUIZ_STREAK_REWARD_CONFIG.milestones.map((m) => ({ ...m })),
    };
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
    if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
    return Math.min(max, Math.max(min, Math.round(val)));
}

function normalizeMilestones(raw: unknown): QuizStreakMilestoneDTO[] {
    if (!Array.isArray(raw)) {
        return DEFAULT_QUIZ_STREAK_REWARD_CONFIG.milestones.map((m) => ({ ...m }));
    }
    const byStreak = new Map<number, number>();
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const entry = item as Partial<QuizStreakMilestoneDTO>;
        if (typeof entry.streak !== 'number' || !Number.isFinite(entry.streak)) continue;
        const streak = clampInt(entry.streak, 2, 2, 100);
        const bonusCoins = clampInt(entry.bonusCoins, 0, 0, 10000);
        byStreak.set(streak, bonusCoins);
    }
    return Array.from(byStreak.entries())
        .map(([streak, bonusCoins]) => ({ streak, bonusCoins }))
        .sort((a, b) => a.streak - b.streak)
        .slice(0, 20);
}

/**
 * Normalizes a partial or raw quiz streak reward config, sorting milestones ascending by streak.
 *
 * @param raw - Partial config payload read from SystemConfig or request body
 * @returns Fully normalized QuizStreakRewardConfigDTO
 */
export function normalizeQuizStreakRewardConfig(
    raw: Partial<QuizStreakRewardConfigDTO> | null | undefined
): QuizStreakRewardConfigDTO {
    if (!raw || typeof raw !== 'object') return cloneDefaultConfig();
    return {
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_QUIZ_STREAK_REWARD_CONFIG.enabled,
        milestones: normalizeMilestones(raw.milestones),
        perfectTickets: clampInt(raw.perfectTickets, DEFAULT_QUIZ_STREAK_REWARD_CONFIG.perfectTickets, 0, 10),
        perfectXpBonus: clampInt(raw.perfectXpBonus, DEFAULT_QUIZ_STREAK_REWARD_CONFIG.perfectXpBonus, 0, 5000),
        speedBonusCoins: clampInt(raw.speedBonusCoins, DEFAULT_QUIZ_STREAK_REWARD_CONFIG.speedBonusCoins, 0, 500),
    };
}

/**
 * Reads the Admin-configured quiz streak milestones and perfect/speed bonus config from SystemConfig.
 * Falls back gracefully to DEFAULT_QUIZ_STREAK_REWARD_CONFIG if absent, malformed, or unmocked in tests.
 *
 * @returns Normalized QuizStreakRewardConfigDTO
 */
export async function getQuizStreakRewardConfig(): Promise<QuizStreakRewardConfigDTO> {
    if (!SystemConfig || typeof SystemConfig.findOne !== 'function') {
        return cloneDefaultConfig();
    }
    try {
        const doc = await SystemConfig.findOne({ key: QUIZ_STREAK_CONFIG_KEY });
        if (!doc?.value) return cloneDefaultConfig();
        return normalizeQuizStreakRewardConfig(JSON.parse(doc.value) as Partial<QuizStreakRewardConfigDTO>);
    } catch {
        return cloneDefaultConfig();
    }
}

/**
 * Persists updated quiz streak milestones and perfect/speed bonus configuration in SystemConfig.
 * Milestones are normalized and sorted ascending by streak count before saving.
 *
 * @param input - Validated QuizStreakRewardConfigDTO payload
 * @returns Normalized saved QuizStreakRewardConfigDTO
 */
export async function updateQuizStreakRewardConfig(
    input: QuizStreakRewardConfigDTO
): Promise<QuizStreakRewardConfigDTO> {
    const normalized = normalizeQuizStreakRewardConfig(input);
    await SystemConfig.findOneAndUpdate(
        { key: QUIZ_STREAK_CONFIG_KEY },
        { value: JSON.stringify(normalized) },
        { upsert: true, new: true }
    );
    return normalized;
}
