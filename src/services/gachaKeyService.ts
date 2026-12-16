import {
    GachaKeyProgressDTO,
    GachaTierKeyConfigDTO,
    GachaTierKeyRuleDTO,
} from '@shared';
import { IGachaItem, SystemConfig } from '../models';

export const GACHA_MAX_TIER = 12;
export const GACHA_TIER_KEY_CONFIG_KEY = 'gacha_tier_key_config';

export const DEFAULT_GACHA_TIER_KEY_RULES: GachaTierKeyRuleDTO[] = [
    { tier: 1, minSpinsRequired: 20, hardPitySpins: 50 },
    { tier: 2, minSpinsRequired: 22, hardPitySpins: 52 },
    { tier: 3, minSpinsRequired: 25, hardPitySpins: 55 },
    { tier: 4, minSpinsRequired: 28, hardPitySpins: 58 },
    { tier: 5, minSpinsRequired: 30, hardPitySpins: 60 },
    { tier: 6, minSpinsRequired: 34, hardPitySpins: 64 },
    { tier: 7, minSpinsRequired: 38, hardPitySpins: 68 },
    { tier: 8, minSpinsRequired: 42, hardPitySpins: 72 },
    { tier: 9, minSpinsRequired: 45, hardPitySpins: 75 },
    { tier: 10, minSpinsRequired: 48, hardPitySpins: 78 },
    { tier: 11, minSpinsRequired: 50, hardPitySpins: 80 },
];

export interface GachaSpinSelectionResult {
    selectedItem: IGachaItem;
    triggeredPity: boolean;
    isKeyItem: boolean;
}

function buildDefaultConfig(): GachaTierKeyConfigDTO {
    return {
        maxTier: GACHA_MAX_TIER,
        rules: DEFAULT_GACHA_TIER_KEY_RULES.map((rule) => ({ ...rule })),
    };
}

function normalizeConfig(raw?: Partial<GachaTierKeyConfigDTO> | null): GachaTierKeyConfigDTO {
    const rawMaxTier = Number(raw?.maxTier);
    const maxTier =
        Number.isInteger(rawMaxTier) && rawMaxTier >= 2 && rawMaxTier <= GACHA_MAX_TIER
            ? rawMaxTier
            : GACHA_MAX_TIER;

    const byTier = new Map<number, GachaTierKeyRuleDTO>();
    for (const def of DEFAULT_GACHA_TIER_KEY_RULES) {
        byTier.set(def.tier, { ...def });
    }

    if (Array.isArray(raw?.rules)) {
        for (const item of raw.rules) {
            const tier = Math.floor(Number(item?.tier));
            if (!Number.isFinite(tier) || tier < 1 || tier >= GACHA_MAX_TIER) continue;
            const fallback = byTier.get(tier) || { tier, minSpinsRequired: 20, hardPitySpins: 50 };
            const minSpins = Number.isFinite(Number(item.minSpinsRequired))
                ? Math.max(0, Math.floor(Number(item.minSpinsRequired)))
                : fallback.minSpinsRequired;
            const rawPity = Number.isFinite(Number(item.hardPitySpins))
                ? Math.max(0, Math.floor(Number(item.hardPitySpins)))
                : fallback.hardPitySpins;
            const hardPitySpins = rawPity > 0 && rawPity < minSpins ? minSpins : rawPity;
            byTier.set(tier, { tier, minSpinsRequired: minSpins, hardPitySpins });
        }
    }

    const rules = Array.from(byTier.values())
        .filter((rule) => rule.tier < maxTier)
        .sort((a, b) => a.tier - b.tier);

    return { maxTier, rules };
}

/**
 * Reads the Gacha tier-key unlock & hard-pity configuration from SystemConfig,
 * falling back to system defaults when unset or unparsable.
 *
 * @returns Normalized GachaTierKeyConfigDTO
 */
export async function getGachaTierKeyConfig(): Promise<GachaTierKeyConfigDTO> {
    if (!SystemConfig || typeof SystemConfig.findOne !== 'function') {
        return buildDefaultConfig();
    }

    try {
        const doc = await SystemConfig.findOne({ key: GACHA_TIER_KEY_CONFIG_KEY });
        if (!doc?.value) {
            return buildDefaultConfig();
        }
        const parsed = JSON.parse(doc.value) as Partial<GachaTierKeyConfigDTO>;
        return normalizeConfig(parsed);
    } catch {
        return buildDefaultConfig();
    }
}

/**
 * Persists an updated Gacha tier-key configuration in SystemConfig.
 *
 * @param config - Validated GachaTierKeyConfigDTO payload
 * @returns Normalized and persisted GachaTierKeyConfigDTO
 */
export async function updateGachaTierKeyConfig(
    config: GachaTierKeyConfigDTO
): Promise<GachaTierKeyConfigDTO> {
    const normalized = normalizeConfig(config);
    await SystemConfig.findOneAndUpdate(
        { key: GACHA_TIER_KEY_CONFIG_KEY },
        { value: JSON.stringify(normalized) },
        { upsert: true, new: true }
    );
    return normalized;
}

/**
 * Returns the tier-key rule governing progression out of the specified tier.
 *
 * @param tier - Current user Gacha tier (1..12)
 * @param config - Active tier-key configuration
 * @returns Matching GachaTierKeyRuleDTO or fallback default
 */
export function getRuleForTier(
    tier: number,
    config: GachaTierKeyConfigDTO
): GachaTierKeyRuleDTO {
    const fromConfig = config.rules.find((r) => r.tier === tier);
    if (fromConfig) {
        return fromConfig;
    }
    const fromDefault = DEFAULT_GACHA_TIER_KEY_RULES.find((r) => r.tier === tier);
    if (fromDefault) {
        return { ...fromDefault };
    }
    return { tier, minSpinsRequired: 20, hardPitySpins: 50 };
}

/**
 * Builds the player-facing key unlock & hard-pity progress snapshot for a tier.
 *
 * @param currentTier - User's current Gacha tier
 * @param spinsInTier - Completed spins accumulated in the current tier
 * @param config - Active tier-key configuration
 * @returns Standardized GachaKeyProgressDTO
 */
export function buildKeyProgress(
    currentTier: number,
    spinsInTier: number,
    config: GachaTierKeyConfigDTO
): GachaKeyProgressDTO {
    const maxTier = config.maxTier || GACHA_MAX_TIER;
    const safeTier = Math.max(1, Math.min(maxTier, Math.floor(currentTier || 1)));
    const safeSpins = Math.max(0, Math.floor(spinsInTier || 0));
    const isMaxTier = safeTier >= maxTier;

    if (isMaxTier) {
        return {
            currentTier: safeTier,
            maxTier,
            spinsInTier: safeSpins,
            minSpinsRequired: 0,
            hardPitySpins: 0,
            isKeyUnlocked: false,
            spinsRemainingToUnlock: 0,
            isMaxTier: true,
        };
    }

    const rule = getRuleForTier(safeTier, config);
    const spinsRemainingToUnlock = Math.max(0, rule.minSpinsRequired - safeSpins);
    const isKeyUnlocked = spinsRemainingToUnlock === 0;

    return {
        currentTier: safeTier,
        maxTier,
        spinsInTier: safeSpins,
        minSpinsRequired: rule.minSpinsRequired,
        hardPitySpins: rule.hardPitySpins,
        isKeyUnlocked,
        spinsRemainingToUnlock,
        isMaxTier: false,
    };
}

/**
 * Selects a Gacha spin outcome while enforcing:
 * 1. Min-spin gate (`nextSpinNumberInTier < rule.minSpinsRequired` excludes key items).
 * 2. Hard pity guarantee (`nextSpinNumberInTier >= rule.hardPitySpins` when `hardPitySpins > 0`).
 * 3. Max tier cap (`currentTier >= config.maxTier` never triggers key or tier-up).
 * 4. Legacy backward compatibility (if no `isTierKey` on tier `< maxTier`, first `legend` acts as key).
 *
 * @param availableItems - Active GachaItem documents for the pool
 * @param currentTier - User's current tier
 * @param nextSpinNumberInTier - 1-based spin index in current tier (`spinsInTier + 1`)
 * @param config - Active tier-key configuration
 * @param rng - Optional random generator returning `[0, 1)` for deterministic testing
 * @returns Selected item alongside pity and key-hit flags
 */
export function selectGachaSpinItem(
    availableItems: IGachaItem[],
    currentTier: number,
    nextSpinNumberInTier: number,
    config: GachaTierKeyConfigDTO,
    rng: () => number = Math.random
): GachaSpinSelectionResult {
    if (availableItems.length === 0) {
        throw new Error('Cannot select gacha item from an empty pool');
    }

    const maxTier = config.maxTier || GACHA_MAX_TIER;
    const isAtMaxTier = currentTier >= maxTier;
    const rule = getRuleForTier(currentTier, config);

    const explicitKeys = availableItems.filter((item) => item.isTierKey === true);
    const keyItemsSet = new Set<IGachaItem>(explicitKeys);
    if (!isAtMaxTier && keyItemsSet.size === 0) {
        const legacyLegend = availableItems.find((item) => item.rarity === 'legend');
        if (legacyLegend) {
            keyItemsSet.add(legacyLegend);
        }
    }

    if (!isAtMaxTier && rule.hardPitySpins > 0 && nextSpinNumberInTier >= rule.hardPitySpins) {
        const pityKey = explicitKeys[0] ?? availableItems.find((item) => keyItemsSet.has(item));
        if (pityKey) {
            return { selectedItem: pityKey, triggeredPity: true, isKeyItem: true };
        }
    }

    let pool: IGachaItem[];
    if (isAtMaxTier) {
        const nonExplicitKeys = availableItems.filter((item) => item.isTierKey !== true);
        pool = nonExplicitKeys.length > 0 ? nonExplicitKeys : availableItems;
    } else if (nextSpinNumberInTier < rule.minSpinsRequired) {
        const lockedPool = availableItems.filter((item) => !keyItemsSet.has(item));
        pool = lockedPool.length > 0 ? lockedPool : availableItems;
    } else {
        pool = availableItems;
    }

    const positivePool = pool.filter((item) => item.probability > 0);
    const activePool = positivePool.length > 0 ? positivePool : pool;
    const totalWeight = activePool.reduce((sum, item) => sum + Math.max(0, item.probability), 0);

    let selectedItem = activePool[activePool.length - 1];
    if (totalWeight > 0) {
        const clampedRng = Math.min(Math.max(0, rng()), 0.9999999999);
        let roll = clampedRng * totalWeight;
        for (const item of activePool) {
            roll -= Math.max(0, item.probability);
            if (roll <= 0) {
                selectedItem = item;
                break;
            }
        }
    } else {
        const idx = Math.min(activePool.length - 1, Math.floor(Math.max(0, rng()) * activePool.length));
        selectedItem = activePool[idx];
    }

    const isKeyItem =
        !isAtMaxTier &&
        nextSpinNumberInTier >= rule.minSpinsRequired &&
        keyItemsSet.has(selectedItem);

    return {
        selectedItem,
        triggeredPity: false,
        isKeyItem,
    };
}
