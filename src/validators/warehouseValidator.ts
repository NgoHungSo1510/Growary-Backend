import { z } from 'zod';

/** Validation schema for opening a MysteryBox from user inventory. */
export const openBoxSchema = z.object({
    boxId: z.string().min(1, 'Mã rương không được để trống'),
});

export type OpenBoxInput = z.infer<typeof openBoxSchema>;

const mysteryBoxRewardSchema = z.object({
    specialItem: z.string().trim().min(1, 'Vật phẩm không được để trống'),
    rewardForm: z.enum(['full', 'fragment']),
    amount: z.number().int().min(1),
    probability: z.number().min(0).max(100),
});

const frameDropPreprocess = z.preprocess(
    (val) => {
        if (val === null || val === undefined) return null;
        if (typeof val === 'object' && val !== null && 'frameId' in val) {
            const rawId = (val as { frameId?: unknown }).frameId;
            if (typeof rawId === 'string' && rawId.trim() === '') return null;
        }
        return val;
    },
    z
        .object({
            frameId: z.string().trim().min(1, 'frameId không được để trống').max(80),
            dropChance: z.number().min(0, 'Tỉ lệ rơi khung từ 0–100%').max(100, 'Tỉ lệ rơi khung từ 0–100%'),
        })
        .nullable()
        .optional()
);

const hasValidRewardTotal = (rewards?: Array<{ probability?: number }>): boolean => {
    if (!Array.isArray(rewards) || rewards.length === 0) return true;
    const total = rewards.reduce((sum, item) => sum + (item?.probability || 0), 0);
    return Math.abs(total - 100) <= 0.01;
};

const mysteryBoxBaseSchema = z
    .object({
        name: z.string().trim().min(1, 'Tên rương không được để trống').max(120),
        description: z.string().trim().max(500).optional().default(''),
        imageUrl: z.string().trim().max(500).optional(),
        itemType: z.string().trim().min(1, 'Loại rương (itemType) không được để trống').max(80),
        rarity: z.enum(['common', 'rare', 'epic', 'legendary']),
        bonusDropChance: z.number().min(0).max(100).optional().default(0),
        rewards: z.array(mysteryBoxRewardSchema).optional().default([]),
        frameDrop: frameDropPreprocess,
        isActive: z.boolean().optional().default(true),
    })
    .passthrough();

/** Validation schema for creating a MysteryBox with optional exclusive chest frameDrop. */
export const createMysteryBoxSchema = mysteryBoxBaseSchema.refine(
    (data) => hasValidRewardTotal(data.rewards),
    { message: 'Total probability must equal 100', path: ['rewards'] }
);

/** Validation schema for updating a MysteryBox with optional exclusive chest frameDrop. */
export const updateMysteryBoxSchema = mysteryBoxBaseSchema
    .partial()
    .refine((data) => hasValidRewardTotal(data.rewards), {
        message: 'Total probability must equal 100',
        path: ['rewards'],
    });
