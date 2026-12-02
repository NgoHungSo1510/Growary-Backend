import { Types } from 'mongoose';
import {
    evaluateUserGachaTierDecay,
    previewGachaTierDecay,
    runBatchGachaTierDecay,
    GACHA_TIER_DECAY_DAYS,
    GACHA_SAFE_LOCK_TIER,
} from '../../services/gachaTierService';
import { grantGachaWarehouseReward, updateGachaItem } from '../../services/gachaWheelAdminService';
import { updateGachaItemSchema } from '../../validators/gachaValidator';
import { spinGacha } from '../../controllers/gachaController';
import {
    User,
    UserInventory,
    GachaItem,
    GachaHistory,
    Notification,
    Voucher,
    MysteryBox,
    SpecialItem,
    Reward,
} from '../../models';
import type { IInventoryItem } from '../../models/UserInventory';

interface MockUserDoc {
    _id: Types.ObjectId | string;
    username: string;
    email: string;
    gachaTier: number;
    gachaTierEnteredAt?: Date | null;
    gachaTickets: number;
    coins: number;
    xp: number;
    currentPoints: number;
    totalPointsEarned: number;
    updatedAt: Date;
    save: jest.Mock;
}

const makeMockUser = (overrides: Partial<MockUserDoc> & { _id: Types.ObjectId; username: string; email: string; gachaTier: number; updatedAt: Date }): MockUserDoc => ({
    gachaTierEnteredAt: null,
    gachaTickets: 1,
    coins: 0,
    xp: 0,
    currentPoints: 0,
    totalPointsEarned: 0,
    save: jest.fn().mockResolvedValue(true),
    ...overrides,
});

const DAY_MS = 24 * 60 * 60 * 1000;

let mockUsersStore: MockUserDoc[] = [];
let mockInventoryDoc: { user: string; items: IInventoryItem[] } | null = null;

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn().mockResolvedValue([]),
}));

jest.mock('../../services/gachaRevampService', () => ({
    calculateGachaPoints: jest.fn().mockReturnValue(5),
    recordSpinScore: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/seasonPassHooks', () => ({
    onGachaSpun: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../models', () => ({
    User: {
        findById: jest.fn(),
        find: jest.fn(),
        bulkWrite: jest.fn(),
    },
    UserInventory: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    GachaItem: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        findByIdAndUpdate: jest.fn(),
    },
    GachaHistory: {
        create: jest.fn(),
    },
    Notification: {
        create: jest.fn(),
        insertMany: jest.fn(),
    },
    Voucher: {
        create: jest.fn(),
    },
    MysteryBox: {
        findById: jest.fn(),
    },
    SpecialItem: {
        findById: jest.fn(),
    },
    Reward: {
        findById: jest.fn(),
    },
}));

function matchesElemMatch(item: IInventoryItem, cond: Record<string, unknown>): boolean {
    if (cond.itemType && item.itemType !== cond.itemType) return false;
    if (cond.mysteryBox && item.mysteryBox?.toString() !== cond.mysteryBox.toString()) return false;
    if (cond.specialItem && item.specialItem?.toString() !== cond.specialItem.toString()) return false;
    if (cond.rewardForm && item.rewardForm !== cond.rewardForm) return false;
    return true;
}

function setupInMemoryModelMocks(): void {
    (User.findById as jest.Mock).mockImplementation((id: string) => {
        const found = mockUsersStore.find((u) => u._id.toString() === id.toString()) || null;
        return Promise.resolve(found);
    });

    (User.find as jest.Mock).mockImplementation((query: Record<string, unknown> = {}) => {
        const filterUsers = () =>
            mockUsersStore.filter((u) => {
                const tierCond = query.gachaTier as { $gt?: number; $ne?: number } | undefined;
                if (tierCond) {
                    if (tierCond.$gt !== undefined && !(u.gachaTier > tierCond.$gt)) return false;
                    if (tierCond.$ne !== undefined && u.gachaTier === tierCond.$ne) return false;
                }
                return true;
            });

        const result = filterUsers();
        return {
            select: jest.fn().mockReturnValue({
                lean: jest.fn().mockResolvedValue(result),
            }),
            lean: jest.fn().mockResolvedValue(result),
            then: (resolve: (val: MockUserDoc[]) => unknown) => Promise.resolve(resolve(result)),
        };
    });

    (User.bulkWrite as jest.Mock).mockImplementation(
        (ops: Array<{ updateOne: { filter: { _id: Types.ObjectId | string }; update: { $set: Partial<MockUserDoc> } } }>) => {
            for (const op of ops) {
                const target = mockUsersStore.find(
                    (u) => u._id.toString() === op.updateOne.filter._id.toString()
                );
                if (target) {
                    Object.assign(target, op.updateOne.update.$set);
                }
            }
            return Promise.resolve({ modifiedCount: ops.length });
        }
    );

    (UserInventory.findOne as jest.Mock).mockImplementation((query: { user: unknown }) => {
        if (!mockInventoryDoc || mockInventoryDoc.user.toString() !== String(query.user)) {
            return Promise.resolve(null);
        }
        return Promise.resolve(mockInventoryDoc);
    });

    (UserInventory.findOneAndUpdate as jest.Mock).mockImplementation(
        (
            query: { user: unknown; items?: { $elemMatch?: Record<string, unknown> } },
            update: {
                $inc?: Record<string, number>;
                $set?: Record<string, unknown>;
                $push?: { items: IInventoryItem };
                $setOnInsert?: { user: unknown };
            },
            options?: { upsert?: boolean }
        ) => {
            const userIdStr = String(query.user);

            if (query.items?.$elemMatch) {
                if (!mockInventoryDoc || mockInventoryDoc.user.toString() !== userIdStr) {
                    return Promise.resolve(null);
                }
                const idx = mockInventoryDoc.items.findIndex((it) =>
                    matchesElemMatch(it, query.items!.$elemMatch!)
                );
                if (idx === -1) return Promise.resolve(null);

                if (update.$inc?.['items.$.quantity'] !== undefined) {
                    mockInventoryDoc.items[idx].quantity += update.$inc['items.$.quantity'];
                }
                if (update.$set?.['items.$.lastUpdated'] instanceof Date) {
                    mockInventoryDoc.items[idx].lastUpdated = update.$set['items.$.lastUpdated'];
                }
                return Promise.resolve(mockInventoryDoc);
            }

            if (!mockInventoryDoc || mockInventoryDoc.user.toString() !== userIdStr) {
                if (!options?.upsert) return Promise.resolve(null);
                mockInventoryDoc = {
                    user: userIdStr,
                    items: [],
                };
            }

            if (update.$push?.items) {
                mockInventoryDoc.items.push(update.$push.items);
            }
            return Promise.resolve(mockInventoryDoc);
        }
    );

    (Notification.create as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });
    (Notification.insertMany as jest.Mock).mockResolvedValue([]);
    (GachaHistory.create as jest.Mock).mockImplementation((doc: unknown) =>
        Promise.resolve({ _id: new Types.ObjectId(), ...(doc as object) })
    );
}

describe('Gacha Warehouse Integration & 10-Tier Decay', () => {
    const fixedNow = new Date('2026-12-02T00:05:00.000Z');

    beforeEach(() => {
        jest.clearAllMocks();
        mockUsersStore = [];
        mockInventoryDoc = null;
        setupInMemoryModelMocks();
    });

    it('should decay tier 2 to tier 1 after 14 days', async () => {
        const userId = new Types.ObjectId();
        const userDoc = makeMockUser({
            _id: userId,
            username: 'tier2_user',
            email: 'tier2@growary.test',
            gachaTier: 2,
            gachaTierEnteredAt: new Date(fixedNow.getTime() - GACHA_TIER_DECAY_DAYS * DAY_MS - 1000),
            updatedAt: fixedNow,
        });
        mockUsersStore.push(userDoc);

        const result = await evaluateUserGachaTierDecay(userId.toString(), fixedNow);

        expect(result.decayed).toBe(true);
        expect(result.previousTier).toBe(2);
        expect(result.newTier).toBe(1);
        expect(result.currentTier).toBe(1);
        expect(userDoc.gachaTier).toBe(1);
        expect(userDoc.gachaTierEnteredAt).toEqual(fixedNow);
        expect(userDoc.save).toHaveBeenCalledTimes(1);
        expect(Notification.create).toHaveBeenCalledWith(
            expect.objectContaining({
                userId,
                type: 'system',
            })
        );
    });

    it('should decay tier 5 to tier 4 after 14 days and never drop below tier 3 safe lock', async () => {
        const userId = new Types.ObjectId();
        const userDoc = makeMockUser({
            _id: userId,
            username: 'tier5_user',
            email: 'tier5@growary.test',
            gachaTier: 5,
            gachaTierEnteredAt: new Date(fixedNow.getTime() - 15 * DAY_MS),
            updatedAt: fixedNow,
        });
        mockUsersStore.push(userDoc);

        const res5to4 = await evaluateUserGachaTierDecay(userId.toString(), fixedNow);
        expect(res5to4.decayed).toBe(true);
        expect(res5to4.previousTier).toBe(5);
        expect(res5to4.newTier).toBe(4);
        expect(userDoc.gachaTier).toBe(4);

        const later = new Date(fixedNow.getTime() + 15 * DAY_MS);
        const res4to3 = await evaluateUserGachaTierDecay(userId.toString(), later);
        expect(res4to3.decayed).toBe(true);
        expect(res4to3.previousTier).toBe(4);
        expect(res4to3.newTier).toBe(GACHA_SAFE_LOCK_TIER);
        expect(userDoc.gachaTier).toBe(3);

        const muchLater = new Date(later.getTime() + 30 * DAY_MS);
        const res3Stay = await evaluateUserGachaTierDecay(userId.toString(), muchLater);
        expect(res3Stay.decayed).toBe(false);
        expect(res3Stay.newTier).toBe(3);
        expect(userDoc.gachaTier).toBe(3);
    });

    it('should keep tier 3 locked indefinitely even after 60 days', async () => {
        const userId = new Types.ObjectId();
        const userDoc = makeMockUser({
            _id: userId,
            username: 'tier3_locked',
            email: 'tier3@growary.test',
            gachaTier: 3,
            gachaTierEnteredAt: new Date(fixedNow.getTime() - 60 * DAY_MS),
            updatedAt: fixedNow,
        });
        mockUsersStore.push(userDoc);

        const evalRes = await evaluateUserGachaTierDecay(userId.toString(), fixedNow);
        expect(evalRes.decayed).toBe(false);
        expect(evalRes.newTier).toBe(3);
        expect(userDoc.save).not.toHaveBeenCalled();

        const preview = await previewGachaTierDecay(fixedNow);
        expect(preview).toHaveLength(0);

        const batchRes = await runBatchGachaTierDecay(fixedNow);
        expect(batchRes.decayedCount).toBe(0);
        expect(userDoc.gachaTier).toBe(3);
    });

    it('should backfill missing gachaTierEnteredAt without decaying immediately and be idempotent on repeated manual runs', async () => {
        const legacyUserId = new Types.ObjectId();
        const legacyUser = makeMockUser({
            _id: legacyUserId,
            username: 'legacy_tier4',
            email: 'legacy@growary.test',
            gachaTier: 4,
            gachaTierEnteredAt: null,
            gachaTickets: 2,
            updatedAt: new Date(fixedNow.getTime() - 40 * DAY_MS),
        });

        const staleUserId = new Types.ObjectId();
        const staleUser = makeMockUser({
            _id: staleUserId,
            username: 'stale_tier6',
            email: 'stale@growary.test',
            gachaTier: 6,
            gachaTierEnteredAt: new Date(fixedNow.getTime() - 20 * DAY_MS),
            gachaTickets: 2,
            updatedAt: fixedNow,
        });
        mockUsersStore.push(legacyUser, staleUser);

        const previewBefore = await previewGachaTierDecay(fixedNow);
        expect(previewBefore).toHaveLength(1);
        expect(previewBefore[0].userId).toBe(staleUserId.toString());
        expect(previewBefore[0].currentTier).toBe(6);
        expect(previewBefore[0].nextTier).toBe(5);

        const firstRun = await runBatchGachaTierDecay(fixedNow);
        expect(firstRun.checkedUsers).toBe(2);
        expect(firstRun.backfilledCount).toBe(1);
        expect(firstRun.decayedCount).toBe(1);
        expect(legacyUser.gachaTier).toBe(4);
        expect(legacyUser.gachaTierEnteredAt).toEqual(fixedNow);
        expect(staleUser.gachaTier).toBe(5);
        expect(staleUser.gachaTierEnteredAt).toEqual(fixedNow);

        const secondRun = await runBatchGachaTierDecay(fixedNow);
        expect(secondRun.decayedCount).toBe(0);
        expect(secondRun.backfilledCount).toBe(0);
        expect(legacyUser.gachaTier).toBe(4);
        expect(staleUser.gachaTier).toBe(5);
    });

    it('should grant mystery_box and special_item (full and fragment separately) into UserInventory on gacha spin even when user has no prior inventory', async () => {
        const userId = new Types.ObjectId();
        const boxId = new Types.ObjectId();
        const specialItemId = new Types.ObjectId();

        const spinner: MockUserDoc = {
            _id: userId,
            username: 'warehouse_spinner',
            email: 'spinner@growary.test',
            gachaTier: 1,
            gachaTierEnteredAt: fixedNow,
            gachaTickets: 5,
            coins: 100,
            xp: 0,
            currentPoints: 0,
            totalPointsEarned: 0,
            updatedAt: fixedNow,
            save: jest.fn().mockResolvedValue(true),
        };
        mockUsersStore.push(spinner);

        const boxGachaItem = {
            _id: new Types.ObjectId(),
            name: 'Rương Tân Thủ',
            type: 'mystery_box' as const,
            mysteryBoxId: { _id: boxId, name: 'Rương Tân Thủ', rarity: 'common', imageUrl: '📦' },
            quantity: 1,
            rarity: 'normal' as const,
            probability: 100,
            tier: 1,
            isActive: true,
        };

        const fullSpecialGachaItem = {
            _id: new Types.ObjectId(),
            name: 'Vé Free Ship (Toàn phần)',
            type: 'special_item' as const,
            specialItemId: { _id: specialItemId, name: 'Vé Free Ship (Toàn phần)', type: 'coupon_freeship', imageUrl: '📦' },
            rewardForm: 'full' as const,
            quantity: 1,
            rarity: 'rare' as const,
            probability: 100,
            tier: 1,
            isActive: true,
        };

        const fragSpecialGachaItem = {
            _id: new Types.ObjectId(),
            name: 'Mảnh Vé Free Ship x3',
            type: 'special_item' as const,
            specialItemId: { _id: specialItemId, name: 'Vé Free Ship (Toàn phần)', type: 'coupon_freeship', imageUrl: '📦' },
            rewardForm: 'fragment' as const,
            quantity: 3,
            rarity: 'normal' as const,
            probability: 100,
            tier: 1,
            isActive: true,
        };

        // 1. Spin via controller for mystery_box with NO prior UserInventory document
        (GachaItem.find as jest.Mock).mockReturnValue({
            populate: jest.fn().mockResolvedValue([boxGachaItem]),
        });
        const req = { userId: userId.toString() } as never;
        const res = {
            json: jest.fn(),
            status: jest.fn().mockReturnThis(),
        } as never;
        const next = jest.fn();

        await spinGacha(req, res, next);
        expect(next).not.toHaveBeenCalled();
        expect(mockInventoryDoc).not.toBeNull();
        expect(mockInventoryDoc?.items).toHaveLength(1);
        expect(mockInventoryDoc?.items[0]).toMatchObject({
            itemType: 'mystery_box',
            mysteryBox: boxId,
            quantity: 1,
        });
        expect(GachaHistory.create).toHaveBeenCalledWith(
            expect.objectContaining({
                userId,
                itemDetails: expect.objectContaining({
                    type: 'mystery_box',
                    name: 'Rương Tân Thủ',
                }),
            })
        );

        // 2. Grant full special_item via spinGacha
        (GachaItem.find as jest.Mock).mockReturnValue({
            populate: jest.fn().mockResolvedValue([fullSpecialGachaItem]),
        });
        await spinGacha(req, res, next);
        expect(next).not.toHaveBeenCalled();
        expect(mockInventoryDoc?.items).toHaveLength(2);

        // 3. Grant fragment of the SAME special_item via spinGacha -> must be a SEPARATE entry
        (GachaItem.find as jest.Mock).mockReturnValue({
            populate: jest.fn().mockResolvedValue([fragSpecialGachaItem]),
        });
        await spinGacha(req, res, next);
        expect(next).not.toHaveBeenCalled();
        expect(mockInventoryDoc?.items).toHaveLength(3);

        // 4. Grant another 2 fragments -> increments fragment entry to 5 without touching full entry
        await grantGachaWarehouseReward(userId.toString(), {
            ...fragSpecialGachaItem,
            quantity: 2,
        } as never);

        const fullEntry = mockInventoryDoc?.items.find(
            (i) => i.itemType === 'special_item' && i.rewardForm === 'full'
        );
        const fragEntry = mockInventoryDoc?.items.find(
            (i) => i.itemType === 'special_item' && i.rewardForm === 'fragment'
        );
        expect(fullEntry?.quantity).toBe(1);
        expect(fragEntry?.quantity).toBe(5);
    });

    it('should guard $push with $not $elemMatch and retry $inc on E11000 duplicate key race', async () => {
        const userId = new Types.ObjectId().toString();
        const boxId = new Types.ObjectId();
        let attempt = 0;

        (UserInventory.findOneAndUpdate as jest.Mock).mockImplementation(
            (query: { items?: { $elemMatch?: unknown; $not?: { $elemMatch?: unknown } } }) => {
                attempt++;
                if (attempt === 1) {
                    // Step 1: initial $inc misses (doc/item doesn't exist yet)
                    expect(query.items?.$elemMatch).toBeDefined();
                    return Promise.resolve(null);
                }
                if (attempt === 2) {
                    // Step 2: guarded $push must use $not: { $elemMatch } and simulate E11000 race
                    expect(query.items?.$not?.$elemMatch).toMatchObject({
                        itemType: 'mystery_box',
                        mysteryBox: boxId,
                    });
                    const dupErr = Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
                    return Promise.reject(dupErr);
                }
                // Step 3: retry $inc succeeds after concurrent writer created the doc/item
                expect(query.items?.$elemMatch).toMatchObject({
                    itemType: 'mystery_box',
                    mysteryBox: boxId,
                });
                return Promise.resolve({
                    user: userId,
                    items: [{ itemType: 'mystery_box', mysteryBox: boxId, quantity: 2 }],
                });
            }
        );

        const res = await grantGachaWarehouseReward(userId, {
            _id: new Types.ObjectId(),
            name: 'Rương Đồng Cỏ',
            type: 'mystery_box',
            mysteryBoxId: boxId,
            quantity: 1,
        } as never);

        expect(res.addedToInventory).toBe(true);
        expect(attempt).toBe(3);
    });

    it('should execute batch decay via bulkWrite + insertMany and still count committed decays if notifications fail', async () => {
        const u1 = new Types.ObjectId();
        const u2 = new Types.ObjectId();
        mockUsersStore.push(
            makeMockUser({
                _id: u1,
                username: 'batch_decay',
                email: 'b1@growary.test',
                gachaTier: 5,
                gachaTierEnteredAt: new Date(fixedNow.getTime() - 16 * DAY_MS),
                updatedAt: fixedNow,
            }),
            makeMockUser({
                _id: u2,
                username: 'batch_backfill',
                email: 'b2@growary.test',
                gachaTier: 4,
                gachaTierEnteredAt: null,
                updatedAt: fixedNow,
            })
        );

        (Notification.insertMany as jest.Mock).mockRejectedValueOnce(new Error('Notification write failed'));

        const res = await runBatchGachaTierDecay(fixedNow);

        expect(User.bulkWrite).toHaveBeenCalledTimes(1);
        expect(Notification.insertMany).toHaveBeenCalledTimes(1);
        expect(res.decayedCount).toBe(1);
        expect(res.backfilledCount).toBe(1);
        expect(res.decayedUsers).toHaveLength(1);
        expect(res.decayedUsers[0].nextTier).toBe(4);
    });

    it('should not default isActive to true on partial update and should validate ref against existing type when type is omitted', async () => {
        const parsed = updateGachaItemSchema.parse({ probability: 25 });
        expect(parsed.isActive).toBeUndefined();

        const itemId = new Types.ObjectId().toString();
        const missingBoxId = new Types.ObjectId().toString();
        (GachaItem.findById as jest.Mock).mockResolvedValueOnce({
            _id: itemId,
            type: 'mystery_box',
        });
        (MysteryBox.findById as jest.Mock).mockResolvedValueOnce(null);

        await expect(updateGachaItem(itemId, { mysteryBoxId: missingBoxId })).rejects.toThrow(
            /Mystery box not found/i
        );
    });
});
