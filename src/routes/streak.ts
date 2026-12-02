import { Router, Response, NextFunction } from 'express';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { rescueStreakWithCoins, abandonStreak } from '../services/streakShieldService';

const router = Router();

router.use(authMiddleware);

router.post('/rescue', async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
        const result = await rescueStreakWithCoins(req.userId!);
        res.json({
            message: `Đã cứu thành công chuỗi ${result.currentStreak} ngày!`,
            ...result,
        });
    } catch (error) {
        next(error);
    }
});

router.post('/abandon', async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
        const result = await abandonStreak(req.userId!);
        res.json({
            message: 'Đã bỏ chuỗi streak.',
            ...result,
        });
    } catch (error) {
        next(error);
    }
});

export default router;
