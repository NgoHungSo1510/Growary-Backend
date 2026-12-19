import { NextFunction, Response, Router } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../../middleware/auth';
import { AppError } from '../../middleware/errorHandler';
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
    cancelPendingQuizSlot,
    confirmPendingQuizSlotAndCreateEvent,
    enqueueManualQuizRewardSlot,
    getQuizQueueAndHistory,
    rerollQuizQueueSlot,
} from '../../services/quizRewardQueueService';
import {
    confirmPendingQuizSlotSchema,
    previewWeeklyRewardPoolSchema,
    updateWeeklyRewardPoolSchema,
} from '../../validators/weeklyRewardPoolValidator';

const router = Router();

const scheduleQuerySchema = z.object({
    limit: z.coerce.number().int('limit phải là số nguyên').min(1).max(100).optional(),
});

const slotIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, 'slotId phải là MongoDB ObjectId hợp lệ');

const parseSlotId = (rawId: string): string => {
    const parsed = slotIdSchema.safeParse(rawId);
    if (!parsed.success) {
        throw new AppError(400, parsed.error.issues[0]?.message ?? 'slotId không hợp lệ', 'INVALID_SLOT_ID');
    }
    return parsed.data;
};

const parseLimit = (rawLimit: unknown): number => {
    const n = rawLimit !== undefined ? Number(rawLimit) : undefined;
    return n !== undefined && Number.isFinite(n) ? n : 20;
};

const handle = (fn: (req: AuthRequest, res: Response) => Promise<void>) =>
    async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
        try {
            await fn(req, res);
        } catch (error) {
            next(error);
        }
    };

router.get('/', handle(async (_req, res) => {
    const config = await getWeeklyRewardPoolConfig();
    res.json({ config });
}));

router.put('/', validate(updateWeeklyRewardPoolSchema), handle(async (req, res) => {
    const config = await updateWeeklyRewardPoolConfig(req.body as WeeklyRewardPoolConfigDTO);
    res.json({ message: 'Đã cập nhật cấu hình Kho Thưởng Tuần', config });
}));

router.post('/preview-roll', validate(previewWeeklyRewardPoolSchema), handle(async (req, res) => {
    const body = req.body as { config?: WeeklyRewardPoolConfigDTO } | WeeklyRewardPoolConfigDTO;
    const configOverride = 'top1' in body ? body : 'config' in body ? body.config : undefined;
    const preview = await previewRollWeeklyRewards(configOverride);
    res.json({ preview });
}));

router.get('/gacha/schedule', validateQuery(scheduleQuerySchema), handle(async (req, res) => {
    const schedule = await getGachaWeeklyScheduleAndHistory(parseLimit(req.query.limit));
    res.json(schedule);
}));

router.post('/gacha/reroll-next', handle(async (_req, res) => {
    const nextWeek = await rerollNextWeekGachaRewards();
    res.json({ message: 'Đã reroll phần thưởng Vòng quay tuần sau', nextWeek });
}));

router.get('/quiz/schedule', validateQuery(scheduleQuerySchema), handle(async (req, res) => {
    const schedule = await getQuizQueueAndHistory(parseLimit(req.query.limit));
    res.json(schedule);
}));

router.post('/quiz/queue', handle(async (_req, res) => {
    const slot = await enqueueManualQuizRewardSlot();
    res.status(201).json({ message: 'Đã thêm 1 suất thưởng Quiz vào hàng chờ.', slot });
}));

router.post('/quiz/slots/:id/reroll', handle(async (req, res) => {
    const slot = await rerollQuizQueueSlot(parseSlotId(req.params.id));
    res.json({ message: 'Đã reroll suất thưởng Quiz.', slot });
}));

router.post('/quiz/slots/:id/confirm', validate(confirmPendingQuizSlotSchema), handle(async (req, res) => {
    const { event, slot } = await confirmPendingQuizSlotAndCreateEvent(
        parseSlotId(req.params.id),
        new Date(),
        req.body
    );
    res.status(201).json({ message: 'Đã chốt thưởng và tạo cuộc thi Quiz tuần thành công.', event, slot });
}));

router.delete('/quiz/slots/:id', handle(async (req, res) => {
    await cancelPendingQuizSlot(parseSlotId(req.params.id));
    res.json({ success: true, message: 'Đã hủy suất thưởng chờ xác nhận.' });
}));

export default router;
