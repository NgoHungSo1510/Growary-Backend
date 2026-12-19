import { NextFunction, Response, Router } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../../middleware/auth';
import { validate, validateQuery } from '../../middleware/validate';
import type { WeeklyRewardPoolConfigDTO } from '../../shared/weeklyRewardPool';
import {
    getWeeklyRewardPoolConfig,
    previewRollWeeklyRewards,
    updateWeeklyRewardPoolConfig,
} from '../../services/weeklyRewardPoolService';
import {
    getGachaWeeklyScheduleAndHistory,
    rerollNextWeekGachaRewards,
} from '../../services/weeklyRewardScheduleService';
import {
    previewWeeklyRewardPoolSchema,
    updateWeeklyRewardPoolSchema,
} from '../../validators/weeklyRewardPoolValidator';

const router = Router();

const gachaScheduleQuerySchema = z.object({
    limit: z.coerce.number().int('limit phải là số nguyên').min(1).max(100).optional(),
});

const handle = (fn: (req: AuthRequest, res: Response) => Promise<void>) =>
    async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
        try {
            await fn(req, res);
        } catch (error) {
            next(error);
        }
    };

router.get(
    '/',
    handle(async (_req, res) => {
        const config = await getWeeklyRewardPoolConfig();
        res.json({ config });
    })
);

router.put(
    '/',
    validate(updateWeeklyRewardPoolSchema),
    handle(async (req, res) => {
        const config = await updateWeeklyRewardPoolConfig(req.body as WeeklyRewardPoolConfigDTO);
        res.json({ message: 'Đã cập nhật cấu hình Kho Thưởng Tuần', config });
    })
);

router.post(
    '/preview-roll',
    validate(previewWeeklyRewardPoolSchema),
    handle(async (req, res) => {
        const body = req.body as { config?: WeeklyRewardPoolConfigDTO } | WeeklyRewardPoolConfigDTO;
        const configOverride =
            'top1' in body ? body : 'config' in body ? body.config : undefined;
        const preview = await previewRollWeeklyRewards(configOverride);
        res.json({ preview });
    })
);

router.get(
    '/gacha/schedule',
    validateQuery(gachaScheduleQuerySchema),
    handle(async (req, res) => {
        const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
        const limit = rawLimit !== undefined && Number.isFinite(rawLimit) ? rawLimit : 20;
        const schedule = await getGachaWeeklyScheduleAndHistory(limit);
        res.json(schedule);
    })
);

router.post(
    '/gacha/reroll-next',
    handle(async (_req, res) => {
        const nextWeek = await rerollNextWeekGachaRewards();
        res.json({ message: 'Đã reroll phần thưởng Vòng quay tuần sau', nextWeek });
    })
);

export default router;
