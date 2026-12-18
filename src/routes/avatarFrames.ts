import { NextFunction, Response, Router } from 'express';
import { AuthRequest, authMiddleware } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { equipAvatarFrameSchema } from '../validators/avatarFrameValidator';
import { equipAvatarFrame, listFramesForUser } from '../services/avatarFrameService';

const router = Router();

router.use(authMiddleware);

router.get('/', async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
        const result = await listFramesForUser(req.userId!);
        res.json(result);
    } catch (error) {
        next(error);
    }
});

router.post(
    '/equip',
    validate(equipAvatarFrameSchema),
    async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
        try {
            const { frameId } = req.body as { frameId: string | null };
            const result = await equipAvatarFrame(req.userId!, frameId);
            res.json(result);
        } catch (error) {
            next(error);
        }
    }
);

export default router;
