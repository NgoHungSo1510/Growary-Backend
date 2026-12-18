import { z } from 'zod';

const objectIdRegex = /^[0-9a-fA-F]{24}$/;

const optionalObjectIdSchema = z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().regex(objectIdRegex, 'ID tham chiếu không hợp lệ').optional()
);

export const gachaItemRewardFrameSchema = z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
    z
        .string()
        .trim()
        .min(3, 'rewardFrameId phải có ít nhất 3 ký tự')
        .max(80, 'rewardFrameId tối đa 80 ký tự')
        .regex(/^[a-zA-Z0-9_-]+$/, 'rewardFrameId chỉ gồm chữ, số, _ hoặc -')
        .nullable()
        .optional()
);

export const gachaItemTypeSchema = z.enum([
    'coins',
    'xp',
    'tickets',
    'item',
    'mystery_box',
    'special_item',
]);

export const gachaRaritySchema = z.enum(['normal', 'rare', 'epic', 'legend']);
export const gachaRewardFormSchema = z.enum(['full', 'fragment']);

const gachaItemBaseSchema = z.object({
    name: z
        .string({ message: 'Tên vật phẩm là bắt buộc' })
        .trim()
        .min(1, 'Tên vật phẩm không được để trống')
        .max(120, 'Tên vật phẩm tối đa 120 ký tự'),
    description: z.string().trim().max(500, 'Mô tả tối đa 500 ký tự').optional(),
    type: gachaItemTypeSchema,
    value: z.number().min(0, 'Giá trị không được âm').optional(),
    quantity: z.number().int('Số lượng phải là số nguyên').min(1, 'Số lượng tối thiểu là 1').optional(),
    rewardId: optionalObjectIdSchema,
    mysteryBoxId: optionalObjectIdSchema,
    specialItemId: optionalObjectIdSchema,
    rewardForm: gachaRewardFormSchema.optional(),
    rarity: gachaRaritySchema,
    probability: z
        .number({ message: 'Xác suất phải là số' })
        .min(0, 'Xác suất tối thiểu là 0')
        .max(100, 'Xác suất tối đa là 100'),
    tier: z
        .number({ message: 'Tầng phải là số' })
        .int('Tầng phải là số nguyên')
        .min(1, 'Tầng tối thiểu là 1')
        .max(12, 'Tầng tối đa là 12'),
    imageUrl: z.string().trim().max(500, 'URL ảnh tối đa 500 ký tự').optional(),
    isTierKey: z.boolean().optional(),
    rewardFrameId: gachaItemRewardFrameSchema,
    isActive: z.boolean().optional(),
});

function validateTypeSpecificFields(
    data: {
        type?: z.infer<typeof gachaItemTypeSchema>;
        value?: number;
        rewardId?: string;
        mysteryBoxId?: string;
        specialItemId?: string;
        rewardForm?: z.infer<typeof gachaRewardFormSchema>;
    },
    ctx: z.RefinementCtx
): void {
    if (!data.type) return;

    if (data.type === 'mystery_box' && !data.mysteryBoxId) {
        ctx.addIssue({
            code: 'custom',
            path: ['mysteryBoxId'],
            message: 'Vui lòng chọn Rương Bí Ẩn khi loại quà là mystery_box',
        });
    }

    if (data.type === 'special_item') {
        if (!data.specialItemId) {
            ctx.addIssue({
                code: 'custom',
                path: ['specialItemId'],
                message: 'Vui lòng chọn Vật phẩm kho khi loại quà là special_item',
            });
        }
        if (!data.rewardForm) {
            ctx.addIssue({
                code: 'custom',
                path: ['rewardForm'],
                message: 'Vui lòng chọn dạng thưởng (full hoặc fragment)',
            });
        }
    }

    if (data.type === 'item' && !data.rewardId) {
        ctx.addIssue({
            code: 'custom',
            path: ['rewardId'],
            message: 'Vui lòng chọn Vật phẩm Shop khi loại quà là item',
        });
    }

    if (
        (data.type === 'coins' || data.type === 'xp' || data.type === 'tickets') &&
        (data.value === undefined || data.value <= 0)
    ) {
        ctx.addIssue({
            code: 'custom',
            path: ['value'],
            message: 'Mức thưởng phải lớn hơn 0',
        });
    }
}

export const createGachaItemSchema = gachaItemBaseSchema
    .extend({
        isActive: z.boolean().optional().default(true),
    })
    .superRefine((data, ctx) => {
        validateTypeSpecificFields(data, ctx);
    });

export const updateGachaItemSchema = gachaItemBaseSchema.partial().superRefine((data, ctx) => {
    validateTypeSpecificFields(data, ctx);
});

export const gachaTierKeyRuleSchema = z
    .object({
        tier: z
            .number({ message: 'Tầng phải là số' })
            .int('Tầng phải là số nguyên')
            .min(1, 'Tầng tối thiểu là 1')
            .max(11, 'Luật chìa khóa áp dụng từ Tầng 1 đến Tầng 11'),
        minSpinsRequired: z
            .number({ message: 'Số lượt tối thiểu phải là số' })
            .int('Số lượt tối thiểu phải là số nguyên')
            .min(0, 'Số lượt tối thiểu không được âm')
            .max(1000, 'Số lượt tối thiểu tối đa 1000'),
        hardPitySpins: z
            .number({ message: 'Hard pity phải là số' })
            .int('Hard pity phải là số nguyên')
            .min(0, 'Hard pity không được âm')
            .max(2000, 'Hard pity tối đa 2000'),
    })
    .superRefine((rule, ctx) => {
        if (rule.hardPitySpins > 0 && rule.hardPitySpins < rule.minSpinsRequired) {
            ctx.addIssue({
                code: 'custom',
                path: ['hardPitySpins'],
                message: 'Hard pity phải bằng 0 (tắt) hoặc lớn hơn hoặc bằng số lượt tối thiểu',
            });
        }
    });

export const updateGachaKeyConfigSchema = z.object({
    maxTier: z.number().int().min(2).max(12).optional().default(12),
    rules: z
        .array(gachaTierKeyRuleSchema)
        .min(1, 'Cần ít nhất 1 quy tắc tầng')
        .max(11, 'Tối đa 11 quy tắc cho Tầng 1→12')
        .refine((rules) => new Set(rules.map((r) => r.tier)).size === rules.length, {
            message: 'Không được trùng số tầng trong danh sách quy tắc',
        }),
});

export type CreateGachaItemInput = z.infer<typeof createGachaItemSchema>;
export type UpdateGachaItemInput = z.infer<typeof updateGachaItemSchema>;
export type UpdateGachaKeyConfigInput = z.infer<typeof updateGachaKeyConfigSchema>;
