import { z } from 'zod';

export const updateStreakShieldConfigSchema = z.object({
    monthlyFreeShields: z.number().int().min(0, 'Số khiên tối thiểu là 0').max(31, 'Số khiên tối đa là 31'),
    rescueWindowDays: z.number().int().min(1, 'Cửa sổ cứu tối thiểu 1 ngày').max(30, 'Cửa sổ cứu tối đa 30 ngày'),
    coinCostMode: z.enum(['per_streak_day', 'flat']),
    coinCostAmount: z.number().int().min(0, 'Số xu tối thiểu là 0').max(1_000_000, 'Số xu quá lớn'),
});

export type UpdateStreakShieldConfigInput = z.infer<typeof updateStreakShieldConfigSchema>;
