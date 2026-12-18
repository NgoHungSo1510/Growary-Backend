import { NextFunction, Response, Router } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import type { WeeklyRewardPoolConfigDTO } from '../../shared/weeklyRewardPool';
import {
    getWeeklyRewardPoolConfig,
    previewRollWeeklyRewards,
    updateWeeklyRewardPoolConfig,
} from '../../services/weeklyRewardPoolService';
import {
    previewWeeklyRewardPoolSchema,
    updateWeeklyRewardPoolSchema,
} from '../../validators/weeklyRewardPoolValidator';

const router = Router();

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

export default router;
