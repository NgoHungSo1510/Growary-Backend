import { z } from 'zod';

const objectIdRegex = /^[0-9a-fA-F]{24}$/;
const frameRarityEnum = z.enum(['common', 'rare', 'epic', 'legend']);

const createRangeSchema = (maxLimit: number) =>
    z
        .object({
            min: z.number().int('Giá trị min phải là số nguyên').min(0, 'Giá trị min không được âm').max(maxLimit),
            max: z.number().int('Giá trị max phải là số nguyên').min(0, 'Giá trị max không được âm').max(maxLimit),
        })
        .refine((range) => range.min <= range.max, {
            message: 'Giá trị min phải nhỏ hơn hoặc bằng max',
            path: ['min'],
        });

const rarityWeightsSchema = z
    .object({
        common: z.number().min(0, 'Tỉ lệ common không được âm').max(100),
        rare: z.number().min(0, 'Tỉ lệ rare không được âm').max(100),
        epic: z.number().min(0, 'Tỉ lệ epic không được âm').max(100),
        legendary: z.number().min(0, 'Tỉ lệ legendary không được âm').max(100),
    })
    .refine(
        (weights) => Math.abs(weights.common + weights.rare + weights.epic + weights.legendary - 100) < 0.001,
        {
            message: 'Tổng tỉ lệ 4 độ hiếm phải bằng 100%',
            path: ['common'],
        }
    );

/**
 * Zod validation schema for a single weekly reward tier (Top 1 / Top 2 / Top 3).
 */
export const weeklyTierPoolConfigSchema = z
    .object({
        rarityWeights: rarityWeightsSchema,
        candidateBoxIds: z
            .array(z.string().trim().regex(objectIdRegex, 'candidateBoxIds phải chứa MongoDB ObjectId hợp lệ'))
            .optional()
            .default([]),
        coins: createRangeSchema(100000),
        xp: createRangeSchema(100000),
        tickets: createRangeSchema(1000),
        frameDropChance: z.number().min(0, 'Tỉ lệ rớt khung từ 0-100%').max(100, 'Tỉ lệ rớt khung từ 0-100%'),
        frameRarities: z.array(frameRarityEnum).max(4),
    })
    .refine((tier) => tier.frameDropChance === 0 || tier.frameRarities.length > 0, {
        message: 'Phải chọn ít nhất 1 độ hiếm khung khi tỉ lệ rớt khung > 0%',
        path: ['frameRarities'],
    });

/**
 * Zod validation schema for updating the shared weekly reward pool config (Admin).
 */
export const updateWeeklyRewardPoolSchema = z.object({
    top1: weeklyTierPoolConfigSchema,
    top2: weeklyTierPoolConfigSchema,
    top3: weeklyTierPoolConfigSchema,
    ownerAlertThresholdPercent: z
        .number()
        .min(1, 'Ngưỡng cảnh báo sở hữu tối thiểu 1%')
        .max(100, 'Ngưỡng cảnh báo sở hữu tối đa 100%'),
});

/**
 * Zod validation schema for preview-rolling weekly rewards (empty body, raw config, or `{ config }`).
 */
export const previewWeeklyRewardPoolSchema = z.union([
    updateWeeklyRewardPoolSchema,
    z.object({ config: updateWeeklyRewardPoolSchema }).strict(),
    z.object({}).strict(),
]);

/**
 * Zod validation schema for confirming a pending Quiz reward slot and creating the weekly contest.
 */
export const confirmPendingQuizSlotSchema = z.object({
    slotId: z.string().trim().regex(objectIdRegex, 'slotId phải là MongoDB ObjectId hợp lệ').optional(),
    title: z.string().trim().min(3, 'Tiêu đề từ 3-120 ký tự').max(120, 'Tiêu đề tối đa 120 ký tự').optional(),
    description: z.string().max(500, 'Mô tả tối đa 500 ký tự').optional(),
    questionsPerAttempt: z.number().int('questionsPerAttempt phải là số nguyên').min(1).max(20).optional(),
    rewardPerCorrect: z.number().int('rewardPerCorrect phải là số nguyên').min(1).max(1000).optional(),
    maxAttemptsPerUser: z.number().int('maxAttemptsPerUser phải là số nguyên').min(1).max(20).optional(),
    attemptCooldownHours: z.number().min(0).max(168).optional(),
    topicIds: z
        .array(z.string().trim().regex(objectIdRegex, 'topicIds phải chứa MongoDB ObjectId hợp lệ'))
        .max(20, 'Tối đa 20 chủ đề')
        .optional(),
});
