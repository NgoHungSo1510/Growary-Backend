import mongoose from 'mongoose';
import type { AvatarFrameRarity, WeeklyRewardFrameDTO } from '../shared/avatarFrame';
import type { QuizWeeklyRewardBoxDTO, QuizWeeklyRewardsDTO, QuizWeeklyRewardTierDTO } from '../shared/quiz';
import type {
    WeeklyPoolBoxRarity, WeeklyRarityWeightsDTO, WeeklyRewardPoolConfigDTO,
    WeeklyRewardRangeDTO, WeeklyTierPoolConfigDTO,
} from '../shared/weeklyRewardPool';
import { MysteryBox, SystemConfig } from '../models';
import { grantAvatarFrameToUser, pickLeastOwnedEventFrame } from './avatarFrameService';

/** SystemConfig key storing the shared two-layer weekly reward pool configuration. */
export const WEEKLY_REWARD_POOL_CONFIG_KEY = 'weekly_reward_pool_config';

/** Default Top 1-2-3 weekly reward pool configuration for both Gacha and Quiz events. */
export const DEFAULT_WEEKLY_REWARD_POOL_CONFIG: WeeklyRewardPoolConfigDTO = {
    top1: {
        rarityWeights: { common: 0, rare: 20, epic: 60, legendary: 20 },
        candidateBoxIds: [],
        coins: { min: 1200, max: 2000 }, xp: { min: 400, max: 700 }, tickets: { min: 2, max: 5 },
        frameDropChance: 100, frameRarities: ['legend', 'epic'],
    },
    top2: {
        rarityWeights: { common: 30, rare: 40, epic: 30, legendary: 0 },
        candidateBoxIds: [],
        coins: { min: 800, max: 1300 }, xp: { min: 200, max: 350 }, tickets: { min: 1, max: 2 },
        frameDropChance: 60, frameRarities: ['epic', 'rare'],
    },
    top3: {
        rarityWeights: { common: 40, rare: 60, epic: 0, legendary: 0 },
        candidateBoxIds: [],
        coins: { min: 400, max: 700 }, xp: { min: 100, max: 200 }, tickets: { min: 0, max: 1 },
        frameDropChance: 30, frameRarities: ['rare', 'common'],
    },
    ownerAlertThresholdPercent: 80,
};

export interface WeeklyPoolBoxCandidate {
    _id: mongoose.Types.ObjectId | string;
    name: string;
    rarity: string;
    isActive?: boolean;
}

const RARITY_ORDER: readonly WeeklyPoolBoxRarity[] = ['common', 'rare', 'epic', 'legendary'];
const NEARBY_RARITIES: Record<WeeklyPoolBoxRarity, readonly WeeklyPoolBoxRarity[]> = {
    legendary: ['epic', 'rare', 'common'], epic: ['legendary', 'rare', 'common'],
    rare: ['epic', 'common', 'legendary'], common: ['rare', 'epic', 'legendary'],
};
const POOL_TO_BOX_RARITIES: Record<WeeklyPoolBoxRarity, readonly string[]> = {
    common: ['common', 'normal'], rare: ['rare'], epic: ['epic'], legendary: ['legendary', 'legend'],
};
const RARITY_COLOR_MAP: Record<string, string> = {
    legendary: '#F59E0B', legend: '#F59E0B', epic: '#A855F7', rare: '#3B82F6', common: '#94A3B8', normal: '#94A3B8',
};
const FALLBACK_BOX_BY_RARITY: Record<WeeklyPoolBoxRarity, QuizWeeklyRewardBoxDTO> = {
    legendary: { name: 'Rương Huyền Thoại Tinh Tú', rarity: 'legendary', color: '#F59E0B' },
    epic: { name: 'Rương Sử Thi Ma Thuật', rarity: 'epic', color: '#A855F7' },
    rare: { name: 'Rương Thần Bí Hoàng Kim', rarity: 'rare', color: '#3B82F6' },
    common: { name: 'Rương Gỗ Rừng Sâu', rarity: 'common', color: '#94A3B8' },
};
const VALID_FRAME_RARITIES = new Set<AvatarFrameRarity>(['common', 'rare', 'epic', 'legend']);

const normalizeRange = (raw: Partial<WeeklyRewardRangeDTO> | undefined, fb: WeeklyRewardRangeDTO): WeeklyRewardRangeDTO => {
    const min = typeof raw?.min === 'number' && Number.isFinite(raw.min) ? Math.max(0, Math.round(raw.min)) : fb.min;
    const max = typeof raw?.max === 'number' && Number.isFinite(raw.max) ? Math.max(0, Math.round(raw.max)) : fb.max;
    return { min, max: Math.max(min, max) };
};

const normalizeWeights = (raw: Partial<WeeklyRarityWeightsDTO> | undefined, fb: WeeklyRarityWeightsDTO): WeeklyRarityWeightsDTO => {
    const n = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);
    const w: WeeklyRarityWeightsDTO = {
        common: n(raw?.common, fb.common), rare: n(raw?.rare, fb.rare),
        epic: n(raw?.epic, fb.epic), legendary: n(raw?.legendary, fb.legendary),
    };
    return Math.abs(w.common + w.rare + w.epic + w.legendary - 100) < 0.01 ? w : { ...fb };
};

const normalizeTier = (raw: Partial<WeeklyTierPoolConfigDTO> | undefined, fb: WeeklyTierPoolConfigDTO): WeeklyTierPoolConfigDTO => {
    const chance = typeof raw?.frameDropChance === 'number' && Number.isFinite(raw.frameDropChance)
        ? Math.min(100, Math.max(0, raw.frameDropChance)) : fb.frameDropChance;
    const rarities = Array.isArray(raw?.frameRarities)
        ? raw.frameRarities.filter((r): r is AvatarFrameRarity => VALID_FRAME_RARITIES.has(r)) : [...fb.frameRarities];
    return {
        rarityWeights: normalizeWeights(raw?.rarityWeights, fb.rarityWeights),
        candidateBoxIds: Array.isArray(raw?.candidateBoxIds) ? raw.candidateBoxIds.map((id) => String(id).trim()).filter(Boolean) : [],
        coins: normalizeRange(raw?.coins, fb.coins), xp: normalizeRange(raw?.xp, fb.xp), tickets: normalizeRange(raw?.tickets, fb.tickets),
        frameDropChance: chance,
        frameRarities: rarities.length > 0 || chance === 0 ? rarities : [...fb.frameRarities],
    };
};

const normalizePoolConfig = (raw: Partial<WeeklyRewardPoolConfigDTO> | null | undefined): WeeklyRewardPoolConfigDTO => ({
    top1: normalizeTier(raw?.top1, DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top1),
    top2: normalizeTier(raw?.top2, DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top2),
    top3: normalizeTier(raw?.top3, DEFAULT_WEEKLY_REWARD_POOL_CONFIG.top3),
    ownerAlertThresholdPercent:
        typeof raw?.ownerAlertThresholdPercent === 'number' && Number.isFinite(raw.ownerAlertThresholdPercent)
            ? Math.min(100, Math.max(1, Math.round(raw.ownerAlertThresholdPercent)))
            : DEFAULT_WEEKLY_REWARD_POOL_CONFIG.ownerAlertThresholdPercent,
});

function drawWeightedRarity(weights: WeeklyRarityWeightsDTO, rng: () => number, fallback: WeeklyPoolBoxRarity): WeeklyPoolBoxRarity {
    const total = weights.common + weights.rare + weights.epic + weights.legendary;
    if (total <= 0) return fallback;
    const roll = rng() * total;
    let cumulative = 0;
    let lastNonZero: WeeklyPoolBoxRarity = fallback;
    for (const rarity of RARITY_ORDER) {
        const w = weights[rarity];
        if (w <= 0) continue;
        lastNonZero = rarity;
        cumulative += w;
        if (roll < cumulative) return rarity;
    }
    return lastNonZero;
}

function rollSteppedRange(range: WeeklyRewardRangeDTO, step: number, rng: () => number): number {
    const min = Math.max(0, Math.round(range.min));
    const max = Math.max(min, Math.round(range.max));
    if (min === max) return min;
    if (step > 1) {
        const startStep = Math.ceil(min / step);
        const endStep = Math.floor(max / step);
        if (startStep <= endStep) {
            const count = endStep - startStep + 1;
            return (startStep + Math.min(count - 1, Math.floor(rng() * count))) * step;
        }
    }
    const span = max - min + 1;
    return min + Math.min(span - 1, Math.floor(rng() * span));
}

function toWeeklyFrameSnapshot(frame: Awaited<ReturnType<typeof pickLeastOwnedEventFrame>>): WeeklyRewardFrameDTO | null {
    if (!frame) return null;
    return {
        frameId: frame.frameId, name: frame.name, rarity: frame.rarity,
        visualMode: frame.visualMode, colors: frame.colors, animationType: frame.animationType,
        ...(frame.badgeIcon ? { badgeIcon: frame.badgeIcon } : {}),
    };
}

/** Loads the shared two-layer weekly reward pool configuration from SystemConfig, falling back to defaults. @returns Normalized config */
export async function getWeeklyRewardPoolConfig(): Promise<WeeklyRewardPoolConfigDTO> {
    if (!SystemConfig || typeof SystemConfig.findOne !== 'function') return normalizePoolConfig(null);
    try {
        const doc = await SystemConfig.findOne({ key: WEEKLY_REWARD_POOL_CONFIG_KEY });
        return doc?.value ? normalizePoolConfig(JSON.parse(doc.value) as Partial<WeeklyRewardPoolConfigDTO>) : normalizePoolConfig(null);
    } catch {
        return normalizePoolConfig(null);
    }
}

/** Persists updated two-layer weekly reward pool configuration in SystemConfig. @param input - Pool config @returns Saved config */
export async function updateWeeklyRewardPoolConfig(input: WeeklyRewardPoolConfigDTO): Promise<WeeklyRewardPoolConfigDTO> {
    const normalized = normalizePoolConfig(input);
    await SystemConfig.findOneAndUpdate(
        { key: WEEKLY_REWARD_POOL_CONFIG_KEY },
        { $set: { value: JSON.stringify(normalized) } },
        { upsert: true, new: true }
    );
    return normalized;
}

/**
 * Picks a MysteryBox using two-layer selection: Layer 1 draws rarity by `rarityWeights`;
 * Layer 2 filters active boxes (applying `candidateBoxIds` if non-empty) with clean fallbacks.
 * @param tierConfig - Tier pool rules
 * @param activeBoxes - Candidate MysteryBox list
 * @param rng - Optional deterministic PRNG
 * @param fallbackRarity - Default rarity when weights sum to 0
 * @returns Selected QuizWeeklyRewardBoxDTO
 */
export function pickTwoLayerWeeklyChest(
    tierConfig: WeeklyTierPoolConfigDTO,
    activeBoxes: ReadonlyArray<WeeklyPoolBoxCandidate>,
    rng: () => number = Math.random,
    fallbackRarity: WeeklyPoolBoxRarity = 'epic'
): QuizWeeklyRewardBoxDTO {
    const chosenRarity = drawWeightedRarity(tierConfig.rarityWeights, rng, fallbackRarity);
    const activeOnly = Array.isArray(activeBoxes) ? activeBoxes.filter((b) => b.isActive !== false) : [];
    const candidateIds = new Set((tierConfig.candidateBoxIds ?? []).map((id) => String(id).trim()).filter(Boolean));
    const scoped = candidateIds.size > 0 ? activeOnly.filter((b) => candidateIds.has(String(b._id))) : [];
    const matchRarity = (list: ReadonlyArray<WeeklyPoolBoxCandidate>, r: WeeklyPoolBoxRarity) =>
        list.filter((b) => POOL_TO_BOX_RARITIES[r].includes(String(b.rarity).toLowerCase()));

    let matches = candidateIds.size > 0 ? matchRarity(scoped, chosenRarity) : matchRarity(activeOnly, chosenRarity);
    if (matches.length === 0 && candidateIds.size > 0) matches = matchRarity(activeOnly, chosenRarity);
    if (matches.length === 0) {
        for (const near of NEARBY_RARITIES[chosenRarity]) {
            matches = candidateIds.size > 0 ? matchRarity(scoped, near) : [];
            if (matches.length === 0) matches = matchRarity(activeOnly, near);
            if (matches.length > 0) break;
        }
    }
    if (matches.length === 0) return { ...FALLBACK_BOX_BY_RARITY[chosenRarity] };

    const picked = matches[Math.min(matches.length - 1, Math.floor(rng() * matches.length))];
    return {
        boxId: String(picked._id), name: picked.name, rarity: picked.rarity,
        color: RARITY_COLOR_MAP[String(picked.rarity).toLowerCase()] ?? FALLBACK_BOX_BY_RARITY[chosenRarity].color,
    };
}

/** Options for unified weekly reward generation (frame soft-exclusion and optional PRNG). */
export interface GenerateWeeklyRewardsOptions {
    excludeFrameIds?: Iterable<string>;
    rng?: () => number;
}

/**
 * Generates Top 1–2–3 weekly rewards from the shared two-layer pool for Gacha & Quiz events.
 * Batch-queries active MysteryBoxes once, soft-excludes reserved frame IDs, and deduplicates across ranks 1 -> 2 -> 3.
 * @param configOverride - Optional pool configuration override
 * @param optionsOrRng - Optional `{ excludeFrameIds, rng }` options object or deterministic PRNG function
 * @returns Rolled QuizWeeklyRewardsDTO
 */
export async function generateUnifiedWeeklyRewards(
    configOverride?: WeeklyRewardPoolConfigDTO,
    optionsOrRng?: GenerateWeeklyRewardsOptions | (() => number)
): Promise<QuizWeeklyRewardsDTO> {
    const rng = typeof optionsOrRng === 'function' ? optionsOrRng : optionsOrRng?.rng ?? Math.random;
    const externalExcludes = new Set<string>(
        typeof optionsOrRng === 'object' && optionsOrRng?.excludeFrameIds
            ? Array.from(optionsOrRng.excludeFrameIds).map((id) => String(id).trim()).filter(Boolean)
            : []
    );
    const config = configOverride ? normalizePoolConfig(configOverride) : await getWeeklyRewardPoolConfig();
    let activeBoxes: WeeklyPoolBoxCandidate[] = [];
    if (MysteryBox && typeof MysteryBox.find === 'function') {
        try {
            const found = await MysteryBox.find({ isActive: true });
            activeBoxes = Array.isArray(found) ? found : [];
        } catch {
            activeBoxes = [];
        }
    }

    const usedFrameIds = new Set<string>();
    const buildTier = async (tierCfg: WeeklyTierPoolConfigDTO, fbRarity: WeeklyPoolBoxRarity): Promise<QuizWeeklyRewardTierDTO> => {
        const box = pickTwoLayerWeeklyChest(tierCfg, activeBoxes, rng, fbRarity);
        let frame: WeeklyRewardFrameDTO | null = null;
        if (tierCfg.frameDropChance > 0 && rng() * 100 <= tierCfg.frameDropChance) {
            try {
                const combined = new Set<string>([...usedFrameIds, ...externalExcludes]);
                let picked = await pickLeastOwnedEventFrame(tierCfg.frameRarities, combined);
                if (picked && usedFrameIds.has(picked.frameId)) {
                    picked = await pickLeastOwnedEventFrame(tierCfg.frameRarities, usedFrameIds);
                    if (picked && usedFrameIds.has(picked.frameId)) picked = null;
                }
                if (picked) { usedFrameIds.add(picked.frameId); frame = toWeeklyFrameSnapshot(picked); }
            } catch {
                frame = null;
            }
        }
        return {
            box,
            coins: rollSteppedRange(tierCfg.coins, 50, rng),
            xp: rollSteppedRange(tierCfg.xp, 25, rng),
            tickets: rollSteppedRange(tierCfg.tickets, 1, rng),
            frame,
        };
    };

    const top1 = await buildTier(config.top1, 'epic');
    const top2 = await buildTier(config.top2, 'rare');
    const top3 = await buildTier(config.top3, 'common');
    return { top1, top2, top3 };
}

/** Generates a non-persistent preview roll of Top 1–2–3 weekly rewards for Admin UI testing. @param configOverride - Optional config @returns Preview rewards */
export async function previewRollWeeklyRewards(configOverride?: WeeklyRewardPoolConfigDTO): Promise<QuizWeeklyRewardsDTO> {
    return generateUnifiedWeeklyRewards(configOverride);
}

/** Grants a weekly tier's event frame to a winner (or converts duplicate) and returns a notification suffix line. @param userId - Winner ID @param frameId - Optional frameId @param sourceLabel - Source label @returns Notification suffix */
export async function grantWeeklyTierFrameSuffix(
    userId: string,
    frameId: string | undefined | null,
    sourceLabel: string
): Promise<string> {
    if (!frameId) return '';
    try {
        const grantRes = await grantAvatarFrameToUser(userId, frameId, sourceLabel, { skipNotification: true });
        if (grantRes.granted) return `\n+ Khung Avatar: ${grantRes.frame.name}`;
        if (grantRes.convertedDuplicate && grantRes.conversion) {
            const c = grantRes.conversion;
            const parts = [c.coins > 0 ? `+${c.coins} Xu` : '', c.tickets > 0 ? `+${c.tickets} Vé Gacha` : '', c.xp > 0 ? `+${c.xp} EXP` : ''].filter(Boolean);
            return `\n+ Khung trùng (${grantRes.frame.name}) → Quy đổi ${parts.join(', ') || '0 Xu'}`;
        }
        return '';
    } catch (error) {
        console.error(`grantWeeklyTierFrameSuffix failed for user=${userId}, frameId=${frameId}:`, error);
        return '';
    }
}
