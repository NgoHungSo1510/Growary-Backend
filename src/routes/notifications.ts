import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { validateQuery } from '../middleware/validate';
import * as notificationController from '../controllers/notificationController';

const router = Router();

const ALLOWED_NOTIFICATION_TYPES = new Set(['system', 'reward', 'penalty', 'event', 'approval']);

const getNotificationsQuerySchema = z.object({
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
    type: z
        .string()
        .refine(
            (val) => {
                const tokens = val.split(',').map((t) => t.trim()).filter(Boolean);
                return tokens.length > 0 && tokens.every((t) => ALLOWED_NOTIFICATION_TYPES.has(t));
            },
            { message: 'Invalid notification type filter' }
        )
        .optional(),
});

router.get('/', authMiddleware, validateQuery(getNotificationsQuerySchema), notificationController.getNotifications);
router.get('/configs', authMiddleware, notificationController.getActiveNotificationConfigsForClient);
router.get('/unread-count', authMiddleware, notificationController.getUnreadCount);
router.patch('/:id/read', authMiddleware, notificationController.markAsRead);
router.post('/read-all', authMiddleware, notificationController.markAllAsRead);

export default router;
