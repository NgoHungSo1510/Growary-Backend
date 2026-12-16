import { Router, Response, NextFunction } from 'express';
import { MilestoneReward } from '../../models';
import { AuthRequest } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import {
    createGachaItemSchema,
    updateGachaItemSchema,
    updateGachaKeyConfigSchema,
} from '../../validators/gachaValidator';
import * as gachaWheelAdminService from '../../services/gachaWheelAdminService';
import * as gachaTierService from '../../services/gachaTierService';
import * as gachaKeyService from '../../services/gachaKeyService';

const router = Router();

// ==================== MILESTONE REWARDS ====================

router.get('/milestones', async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const type = req.query.type as string;
        const milestones = await MilestoneReward.find(type ? { type } : {})
            .populate('rewardItems')
            .sort({ type: 1, target: 1 });
        res.json({ milestones });
    } catch {
        res.status(500).json({ error: 'Failed to fetch milestone rewards' });
    }
});

router.post('/milestones', async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const { type, target, coins, gachaTickets, rewardItems } = req.body;
        const milestone = await MilestoneReward.create({
            type,
            target,
            coins,
            gachaTickets,
            rewardItems: rewardItems || [],
        });
        res.status(201).json({ milestone: await milestone.populate('rewardItems') });
    } catch {
        res.status(500).json({ error: 'Failed to create milestone reward' });
    }
});

router.put('/milestones/:id', async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        const milestone = await MilestoneReward.findByIdAndUpdate(req.params.id, req.body, {
            new: true,
        }).populate('rewardItems');
        if (!milestone) { res.status(404).json({ error: 'Not found' }); return; }
        res.json({ milestone });
    } catch {
        res.status(500).json({ error: 'Failed to update milestone reward' });
    }
});

router.delete('/milestones/:id', async (req: AuthRequest, res: Response): Promise<void> => {
    try {
        await MilestoneReward.findByIdAndDelete(req.params.id);
        res.json({ message: 'Milestone deleted' });
    } catch {
        res.status(500).json({ error: 'Failed to delete milestone reward' });
    }
});

// ==================== GACHA CONFIG & TIER DECAY ====================

router.get('/gacha/key-config', async (_req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
        const config = await gachaKeyService.getGachaTierKeyConfig();
        res.json({ config });
    } catch (error) { next(error); }
});

router.put('/gacha/key-config', validate(updateGachaKeyConfigSchema), async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
        const config = await gachaKeyService.updateGachaTierKeyConfig(req.body);
        res.json({ config });
    } catch (error) { next(error); }
});

router.get('/gacha/tier-decay/preview', async (_req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
        const candidates = await gachaTierService.previewGachaTierDecay();
        res.json({ candidates });
    } catch (error) { next(error); }
});

router.post('/gacha/tier-decay/run', async (_req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
        const result = await gachaTierService.runBatchGachaTierDecay();
        res.json(result);
    } catch (error) { next(error); }
});

router.get('/gacha', async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
        const tier = req.query.tier !== undefined ? Number(req.query.tier) : undefined;
        const items = await gachaWheelAdminService.listGachaItems(Number.isInteger(tier) ? tier : undefined);
        res.json({ items });
    } catch (error) { next(error); }
});

router.post('/gacha', validate(createGachaItemSchema), async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
        const item = await gachaWheelAdminService.createGachaItem(req.body, req.userId);
        res.status(201).json({ item });
    } catch (error) { next(error); }
});

router.put('/gacha/:id', validate(updateGachaItemSchema), async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
        const item = await gachaWheelAdminService.updateGachaItem(req.params.id, req.body);
        res.json({ item });
    } catch (error) { next(error); }
});

router.delete('/gacha/:id', async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
        await gachaWheelAdminService.deleteGachaItem(req.params.id);
        res.json({ message: 'Gacha item deleted' });
    } catch (error) { next(error); }
});

export default router;
