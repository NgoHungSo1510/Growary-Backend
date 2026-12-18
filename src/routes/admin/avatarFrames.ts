import { NextFunction, Response, Router } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { validate, validateQuery } from '../../middleware/validate';
import type { AvatarFrameDuplicateConfigDTO, AvatarFrameRarity, AvatarFrameSourcePool } from '../../shared/avatarFrame';
import {
    adminFrameActionSchema,
    createAvatarFrameSchema,
    listAvatarFramesQuerySchema,
    updateAvatarFrameSchema,
    updateDuplicateConfigSchema,
} from '../../validators/avatarFrameValidator';
import {
    adminGrantAvatarFrame,
    createAvatarFrame,
    deleteAvatarFrame,
    getDuplicateConversionConfig,
    listAllFramesForAdmin,
    revokeAvatarFrameFromUser,
    updateAvatarFrame,
    updateDuplicateConversionConfig,
} from '../../services/avatarFrameService';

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
    '/avatar-frames',
    validateQuery(listAvatarFramesQuerySchema),
    handle(async (req, res) => {
        const data = await listAllFramesForAdmin({
            sourcePool: req.query.sourcePool as AvatarFrameSourcePool | undefined,
            rarity: req.query.rarity as AvatarFrameRarity | undefined,
            search: typeof req.query.search === 'string' ? req.query.search : undefined,
        });
        res.json(data);
    })
);

router.get(
    '/avatar-frames/duplicate-config',
    handle(async (_req, res) => {
        const config = await getDuplicateConversionConfig();
        res.json({ config });
    })
);

router.put(
    '/avatar-frames/duplicate-config',
    validate(updateDuplicateConfigSchema),
    handle(async (req, res) => {
        const config = await updateDuplicateConversionConfig(req.body as AvatarFrameDuplicateConfigDTO);
        res.json({ message: 'Đã cập nhật bảng quy đổi khung trùng', config });
    })
);

router.post(
    '/avatar-frames/grant',
    validate(adminFrameActionSchema),
    handle(async (req, res) => {
        const { userIdOrEmail, userId, frameId, reason } = req.body as {
            userIdOrEmail?: string;
            userId?: string;
            frameId: string;
            reason?: string;
        };
        const data = await adminGrantAvatarFrame({ userIdOrEmail: (userIdOrEmail ?? userId)!, frameId, reason });
        res.json({ message: 'Đã xử lý cấp khung cho người dùng', ...data });
    })
);

router.post(
    '/avatar-frames/revoke',
    validate(adminFrameActionSchema),
    handle(async (req, res) => {
        const { userIdOrEmail, userId, frameId } = req.body as {
            userIdOrEmail?: string;
            userId?: string;
            frameId: string;
        };
        const data = await revokeAvatarFrameFromUser({ userIdOrEmail: (userIdOrEmail ?? userId)!, frameId });
        res.json({ message: 'Đã thu hồi khung avatar', ...data });
    })
);

router.post(
    '/avatar-frames',
    validate(createAvatarFrameSchema),
    handle(async (req, res) => {
        const frame = await createAvatarFrame(req.body);
        res.status(201).json({ message: 'Đã tạo khung avatar mới', frame });
    })
);

router.put(
    '/avatar-frames/:id',
    validate(updateAvatarFrameSchema),
    handle(async (req, res) => {
        const frame = await updateAvatarFrame(req.params.id, req.body);
        res.json({ message: 'Đã cập nhật khung avatar', frame });
    })
);

router.delete(
    '/avatar-frames/:id',
    handle(async (req, res) => {
        const data = await deleteAvatarFrame(req.params.id);
        res.json({ message: 'Đã xóa khung avatar', ...data });
    })
);

export default router;
