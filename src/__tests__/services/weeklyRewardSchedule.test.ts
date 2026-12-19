import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { errorHandler } from '../../middleware/errorHandler';
import adminWeeklyRewardPoolRoutes from '../../routes/admin/weeklyRewardPool';
import { pickLeastOwnedEventFrame } from '../../services/avatarFrameService';
import { generateUnifiedWeeklyRewards } from '../../services/weeklyRewardPoolService';
import {
    checkWeeklyRewardRotation,
    collectReservedWeeklyFrameIds,
    getGachaWeeklyScheduleAndHistory,
    getNextWeekRange,
    rerollNextWeekGachaRewards,
} from '../../services/weeklyRewardScheduleService';
import * as quizWeeklyService from '../../services/quizWeeklyService';
import { getCurrentWeekRange, getOrCreateCurrentWeeklyEvent } from '../../services/gachaRevampService';
import { GachaWeeklyEvent as DirectGachaWeeklyEvent } from '../../models/GachaWeeklyEvent';
import { MysteryBox as DirectMysteryBox } from '../../models/MysteryBox';
import { GachaItem as DirectGachaItem } from '../../models/GachaItem';
import { distributeWeeklyGachaRewards } from '../../jobs/gachaWeeklyJob';
import {
    AvatarFrame,
    GachaItem,
    GachaLeaderboard,
    GachaWeeklyEvent,
    MysteryBox,
    QuizEvent,
    QuizRewardQueue,
    SystemConfig,
    User,
} from '../../models';

interface StoreDoc {
    _id: mongoose.Types.ObjectId;
    [key: string]: unknown;
}

const gachaEventStore: StoreDoc[] = [];
const gachaLeaderboardStore: StoreDoc[] = [];
const quizEventStore: StoreDoc[] = [];
const quizQueueStore: StoreDoc[] = [];
const systemConfigStore: StoreDoc[] = [];
const userStore: StoreDoc[] = [];
const mysteryBoxStore: StoreDoc[] = [];
const avatarFrameStore: StoreDoc[] = [];

function matchesQuery(doc: StoreDoc, filter: Record<string, unknown>): boolean {
    for (const [key, cond] of Object.entries(filter)) {
        if (key === '$or' && Array.isArray(cond)) {
            const matched = cond.some((sub) => matchesQuery(doc, sub as Record<string, unknown>));
            if (!matched) return false;
            continue;
        }
        const val = doc[key];
        if (
            cond !== null &&
            typeof cond === 'object' &&
            !(cond instanceof Date) &&
            !(cond instanceof mongoose.Types.ObjectId)
        ) {
            const ops = cond as Record<string, unknown>;
            if ('$ne' in ops && String(val) === String(ops.$ne)) return false;
            if ('$in' in ops && Array.isArray(ops.$in)) {
                const list = ops.$in.map((x) => String(x));
                if (!list.includes(String(val))) return false;
            }
            if ('$nin' in ops && Array.isArray(ops.$nin)) {
                const list = ops.$nin.map((x) => String(x));
                if (list.includes(String(val))) return false;
            }
            if ('$lte' in ops) {
                if (val instanceof Date && ops.$lte instanceof Date) {
                    if (!(val.getTime() <= ops.$lte.getTime())) return false;
                } else if (!(String(val) <= String(ops.$lte))) {
                    return false;
                }
            }
            if ('$lt' in ops) {
                if (val instanceof Date && ops.$lt instanceof Date) {
                    if (!(val.getTime() < ops.$lt.getTime())) return false;
                } else if (!(String(val) < String(ops.$lt))) {
                    return false;
                }
            }
            if ('$gt' in ops) {
                if (val instanceof Date && ops.$gt instanceof Date) {
                    if (!(val.getTime() > ops.$gt.getTime())) return false;
                } else if (!(String(val) > String(ops.$gt))) {
                    return false;
                }
            }
        } else if (String(val) !== String(cond)) {
            return false;
        }
    }
    return true;
}

function applyUpdate(doc: StoreDoc, update: Record<string, unknown>): void {
    const setFields = (update.$set as Record<string, unknown> | undefined) ?? update;
    for (const [k, v] of Object.entries(setFields)) {
        if (!k.startsWith('$')) doc[k] = v;
    }
    doc.updatedAt = new Date();
}

function attachSave(doc: StoreDoc): StoreDoc {
    doc.save = jest.fn(async () => {
        doc.updatedAt = new Date();
        return doc;
    });
    return doc;
}

function makeChainableList<T extends StoreDoc>(items: T[]) {
    let working = [...items];
    const chain = {
        sort(spec: Record<string, 1 | -1>) {
            working = [...working].sort((a, b) => {
                for (const [field, dir] of Object.entries(spec)) {
                    const av = a[field];
                    const bv = b[field];
                    if (av === bv) continue;
                    if (av instanceof Date && bv instanceof Date) {
                        return dir === 1 ? av.getTime() - bv.getTime() : bv.getTime() - av.getTime();
                    }
                    if (typeof av === 'number' && typeof bv === 'number') {
                        return dir === 1 ? av - bv : bv - av;
                    }
                    return dir === 1
                        ? String(av ?? '').localeCompare(String(bv ?? ''))
                        : String(bv ?? '').localeCompare(String(av ?? ''));
                }
                return 0;
            });
            return chain;
        },
        limit(n: number) {
            working = working.slice(0, n);
            return chain;
        },
        select(_fields: string) {
            return chain;
        },
        then<TResult1 = T[], TResult2 = never>(
            onfulfilled?: ((value: T[]) => TResult1 | PromiseLike<TResult1>) | null,
            onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
        ) {
            return Promise.resolve(working).then(onfulfilled, onrejected);
        },
    };
    return chain;
}

jest.mock('../../models', () => ({
    AvatarFrame: { find: jest.fn(), findOne: jest.fn() },
    GachaItem: { find: jest.fn() },
    GachaLeaderboard: { find: jest.fn() },
    GachaWeeklyEvent: {
        find: jest.fn(),
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn(),
        create: jest.fn(),
    },
    MysteryBox: { find: jest.fn(), findOne: jest.fn() },
    Notification: { create: jest.fn().mockResolvedValue({}) },
    QuizAttempt: { aggregate: jest.fn().mockResolvedValue([]) },
    QuizEvent: {
        find: jest.fn(),
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
        create: jest.fn(),
    },
    QuizRewardQueue: {
        find: jest.fn(),
        findOne: jest.fn(),
        countDocuments: jest.fn(),
        create: jest.fn(),
    },
    SystemConfig: {
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
    },
    User: {
        find: jest.fn(),
        findById: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findOneAndUpdate: jest.fn(),
        countDocuments: jest.fn(),
        aggregate: jest.fn(),
    },
    UserInventory: {
        findOne: jest.fn().mockResolvedValue(null),
        findOneAndUpdate: jest.fn().mockResolvedValue({}),
    },
    Level: {
        find: jest.fn().mockReturnValue({
            sort: jest.fn().mockReturnValue({
                populate: jest.fn().mockResolvedValue([]),
            }),
        }),
    },
}));

function makeEventFrame(id: string, rarity: 'common' | 'rare' | 'epic' | 'legend', pool: 'event' | 'vip' = 'event'): StoreDoc {
    return {
        _id: new mongoose.Types.ObjectId(),
        frameId: id,
        name: `Frame ${id}`,
        description: 'Test frame',
        rarity,
        sourcePool: pool,
        visualMode: rarity === 'legend' ? 'animated' : 'solid',
        colors: ['#F59E0B'],
        animationType: rarity === 'legend' ? 'spin' : 'none',
        isActive: true,
        order: 1,
    };
}

function seedDefaultFixtures(): void {
    gachaEventStore.length = 0;
    gachaLeaderboardStore.length = 0;
    quizEventStore.length = 0;
    quizQueueStore.length = 0;
    systemConfigStore.length = 0;
    userStore.length = 0;
    mysteryBoxStore.length = 0;
    avatarFrameStore.length = 0;

    mysteryBoxStore.push(
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Gỗ', rarity: 'common', isActive: true },
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Lam', rarity: 'rare', isActive: true },
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Sử Thi', rarity: 'epic', isActive: true },
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Huyền Thoại', rarity: 'legendary', isActive: true }
    );

    avatarFrameStore.push(
        makeEventFrame('frame_ev_l1', 'legend'),
        makeEventFrame('frame_ev_l2', 'legend'),
        makeEventFrame('frame_ev_l3', 'legend'),
        makeEventFrame('frame_ev_l4', 'legend'),
        makeEventFrame('frame_ev_e1', 'epic'),
        makeEventFrame('frame_ev_e2', 'epic'),
        makeEventFrame('frame_ev_e3', 'epic'),
        makeEventFrame('frame_ev_e4', 'epic'),
        makeEventFrame('frame_ev_r1', 'rare'),
        makeEventFrame('frame_ev_r2', 'rare'),
        makeEventFrame('frame_ev_r3', 'rare'),
        makeEventFrame('frame_ev_r4', 'rare'),
        makeEventFrame('frame_ev_c1', 'common'),
        makeEventFrame('frame_ev_c2', 'common'),
        makeEventFrame('frame_ev_c3', 'common'),
        makeEventFrame('frame_ev_c4', 'common'),
        makeEventFrame('frame_vip_0', 'legend', 'vip')
    );
}

function wireStores(): void {
    (AvatarFrame.find as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        avatarFrameStore.filter((d) => matchesQuery(d, filter))
    );
    (AvatarFrame.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        avatarFrameStore.find((d) => matchesQuery(d, filter)) ?? null
    );
    (MysteryBox.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(mysteryBoxStore.filter((d) => matchesQuery(d, filter)))
    );
    (MysteryBox.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        mysteryBoxStore.find((d) => matchesQuery(d, filter)) ?? null
    );
    (GachaItem.find as jest.Mock).mockImplementation(() => makeChainableList([]));

    (GachaWeeklyEvent.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(gachaEventStore.filter((d) => matchesQuery(d, filter)))
    );
    (GachaWeeklyEvent.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        gachaEventStore.find((d) => matchesQuery(d, filter)) ?? null
    );
    (GachaWeeklyEvent.findOneAndUpdate as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: { upsert?: boolean }) => {
            const existing = gachaEventStore.find((d) => matchesQuery(d, filter));
            if (existing) {
                if (update.$set || Object.keys(update).some((k) => !k.startsWith('$'))) {
                    applyUpdate(existing, update);
                }
                return existing;
            }
            if (options?.upsert) {
                const insertFields = (update.$setOnInsert as Record<string, unknown> | undefined) ?? {};
                const doc = attachSave({
                    _id: new mongoose.Types.ObjectId(),
                    isActive: true,
                    isDistributed: false,
                    distributedWinners: [],
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    ...filter,
                    ...insertFields,
                });
                if (update.$set || Object.keys(update).some((k) => !k.startsWith('$'))) {
                    applyUpdate(doc, update);
                }
                gachaEventStore.push(doc);
                return doc;
            }
            return null;
        }
    );
    (GachaWeeklyEvent.updateOne as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
            const doc = gachaEventStore.find((d) => matchesQuery(d, filter));
            if (!doc) return { modifiedCount: 0 };
            applyUpdate(doc, update);
            return { modifiedCount: 1 };
        }
    );
    (GachaWeeklyEvent.create as jest.Mock).mockImplementation(async (payload: Record<string, unknown>) => {
        const doc = attachSave({
            _id: new mongoose.Types.ObjectId(),
            isActive: true,
            isDistributed: false,
            distributedWinners: [],
            createdAt: new Date(),
            updatedAt: new Date(),
            ...payload,
        });
        gachaEventStore.push(doc);
        return doc;
    });

    (GachaLeaderboard.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(gachaLeaderboardStore.filter((d) => matchesQuery(d, filter)))
    );

    (QuizEvent.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(quizEventStore.filter((d) => matchesQuery(d, filter)))
    );
    (QuizEvent.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        quizEventStore.find((d) => matchesQuery(d, filter)) ?? null
    );
    (QuizEvent.create as jest.Mock).mockImplementation(async (payload: Record<string, unknown>) => {
        const doc = attachSave({
            _id: new mongoose.Types.ObjectId(),
            createdAt: new Date(),
            updatedAt: new Date(),
            ...payload,
        });
        quizEventStore.push(doc);
        return doc;
    });

    (QuizRewardQueue.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(quizQueueStore.filter((d) => matchesQuery(d, filter)))
    );
    (QuizRewardQueue.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        quizQueueStore.find((d) => matchesQuery(d, filter)) ?? null
    );
    (QuizRewardQueue.countDocuments as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        quizQueueStore.filter((d) => matchesQuery(d, filter)).length
    );
    (QuizRewardQueue.create as jest.Mock).mockImplementation(async (payload: Record<string, unknown>) => {
        const doc = attachSave({
            _id: new mongoose.Types.ObjectId(),
            status: 'queued',
            createdAt: new Date(Date.now() + quizQueueStore.length * 1000),
            updatedAt: new Date(),
            ...payload,
        });
        quizQueueStore.push(doc);
        return doc;
    });

    (SystemConfig.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        systemConfigStore.find((d) => matchesQuery(d, filter)) ?? null
    );
    (SystemConfig.findOneAndUpdate as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: { upsert?: boolean }) => {
            const matched = systemConfigStore.find((d) => matchesQuery(d, filter));
            if (matched) {
                applyUpdate(matched, update);
                return matched;
            }
            if (options?.upsert) {
                const key = String(filter.key ?? '');
                const duplicate = systemConfigStore.find((d) => d.key === key);
                if (duplicate) {
                    const err = new Error('E11000 duplicate key error') as Error & { code?: number };
                    err.code = 11000;
                    throw err;
                }
                const doc: StoreDoc = {
                    _id: new mongoose.Types.ObjectId(),
                    key,
                    value: '',
                    createdAt: new Date(),
                    updatedAt: new Date(),
                };
                applyUpdate(doc, update);
                systemConfigStore.push(doc);
                return doc;
            }
            return null;
        }
    );

    (User.countDocuments as jest.Mock).mockResolvedValue(10);
    (User.aggregate as jest.Mock).mockResolvedValue([]);
    (User.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(userStore.filter((d) => matchesQuery(d, filter)))
    );
    (User.findById as jest.Mock).mockImplementation(async (id: unknown) =>
        userStore.find((u) => String(u._id) === String(id)) ?? null
    );
    (User.findOneAndUpdate as jest.Mock).mockImplementation(async (filter: Record<string, unknown>) => {
        const u = userStore.find((x) => String(x._id) === String(filter._id));
        return u ?? null;
    });
    (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({});
}

describe('Weekly Reward Schedule, Rotation, Soft Frame Dedup & Gacha History (V3.4 Task 3)', () => {
    const mondayW1 = new Date('2026-12-21T01:00:00+07:00'); // weekStart = 2026-12-21, next = 2026-12-28
    const mondayW2 = new Date('2026-12-28T01:00:00+07:00'); // weekStart = 2026-12-28, next = 2027-01-04

    beforeEach(() => {
        jest.clearAllMocks();
        seedDefaultFixtures();
        wireStores();
    });

    it('1. getNextWeekRange computes currentWeekStart + 7 days in VN UTC+7', () => {
        expect(getNextWeekRange(mondayW1)).toEqual({
            weekStart: '2026-12-28',
            weekEnd: '2027-01-03',
        });
        expect(getNextWeekRange(mondayW2)).toEqual({
            weekStart: '2027-01-04',
            weekEnd: '2027-01-10',
        });
    });

    it('2. Monday rotation is idempotent within the same week and respects atomic lock', async () => {
        const first = await checkWeeklyRewardRotation(mondayW1);
        expect(first).toEqual({ rotated: true, weekStart: '2026-12-21' });
        expect(gachaEventStore.find((e) => e.weekStart === '2026-12-21')).toBeDefined();
        const nextWeekAfterFirst = gachaEventStore.find((e) => e.weekStart === '2026-12-28');
        expect(nextWeekAfterFirst).toBeDefined();
        expect(quizQueueStore.filter((q) => q.status === 'queued')).toHaveLength(1);
        expect(quizQueueStore[0].source).toBe('auto_weekly');

        const snapshotNextRewards = JSON.stringify(nextWeekAfterFirst?.weeklyRewards);

        // Second call in the same week must be a complete no-op
        const second = await checkWeeklyRewardRotation(new Date('2026-12-23T14:00:00+07:00'));
        expect(second).toEqual({ rotated: false, weekStart: '2026-12-21' });
        expect(quizQueueStore.filter((q) => q.status === 'queued')).toHaveLength(1);
        expect(JSON.stringify(gachaEventStore.find((e) => e.weekStart === '2026-12-28')?.weeklyRewards)).toBe(
            snapshotNextRewards
        );

        // Fresh lock blocks rotation for a new week
        systemConfigStore.find((c) => c.key === 'weeklyRewardRotationLock')!.value = 'locked';
        systemConfigStore.find((c) => c.key === 'weeklyRewardRotationLock')!.updatedAt = new Date();
        const blocked = await checkWeeklyRewardRotation(mondayW2);
        expect(blocked).toEqual({ rotated: false, weekStart: '2026-12-28' });
        expect(gachaEventStore.find((e) => e.weekStart === '2027-01-04')).toBeUndefined();

        // Stale lock (> 60s) is reclaimed cleanly
        systemConfigStore.find((c) => c.key === 'weeklyRewardRotationLock')!.updatedAt = new Date(
            Date.now() - 120_000
        );
        const recovered = await checkWeeklyRewardRotation(mondayW2);
        expect(recovered).toEqual({ rotated: true, weekStart: '2026-12-28' });
        expect(gachaEventStore.find((e) => e.weekStart === '2027-01-04')).toBeDefined();
    });

    it('3. Cold-start Monday ordering runs createWeeklyQuizEventForCurrentWeek(now, false) BEFORE +1 QuizRewardQueue top-up', async () => {
        systemConfigStore.push({
            _id: new mongoose.Types.ObjectId(),
            key: 'quiz_weekly_auto_rotate',
            value: JSON.stringify({
                autoRotateWeekly: true,
                defaultAttemptsPerDay: 3,
                defaultQuestionsPerAttempt: 5,
                defaultRewardPerCorrect: 50,
            }),
            updatedAt: new Date(),
        });

        const orderLog: string[] = [];
        const origCreateWeekly = quizWeeklyService.createWeeklyQuizEventForCurrentWeek;
        const quizSpy = jest
            .spyOn(quizWeeklyService, 'createWeeklyQuizEventForCurrentWeek')
            .mockImplementation(async (nowArg, forceManualArg, optionsArg) => {
                orderLog.push(`quiz_auto_create:queueCount=${quizQueueStore.length}`);
                return origCreateWeekly(nowArg, forceManualArg, optionsArg);
            });
        const origQueueCreate = QuizRewardQueue.create as jest.Mock;
        const origQueueImpl = origQueueCreate.getMockImplementation();
        origQueueCreate.mockImplementation(async (payload: Record<string, unknown>) => {
            orderLog.push(`queue_top_up:quizEvents=${quizEventStore.length}`);
            return origQueueImpl ? origQueueImpl(payload) : payload;
        });

        await checkWeeklyRewardRotation(mondayW1);

        expect(quizSpy).toHaveBeenCalledWith(mondayW1, false);
        expect(orderLog).toEqual(['quiz_auto_create:queueCount=0', 'queue_top_up:quizEvents=1']);
        expect(quizEventStore).toHaveLength(1);
        expect(quizEventStore[0].weekStart).toBe('2026-12-21');
        expect(quizQueueStore.filter((q) => q.status === 'queued')).toHaveLength(1);

        quizSpy.mockRestore();
    });

    it('4. Quiz queue top-up strictly enforces max 3 queued slots and ignores pending_confirm toward cap', async () => {
        const rewards = await generateUnifiedWeeklyRewards();
        for (let i = 0; i < 3; i++) {
            await QuizRewardQueue.create({ status: 'queued', source: 'auto_weekly', weeklyRewards: rewards });
        }

        await checkWeeklyRewardRotation(mondayW1);
        expect(quizQueueStore.filter((q) => q.status === 'queued')).toHaveLength(3);

        // With 2 queued + 1 pending_confirm on next Monday, top-up adds 1 queued (reaches 3 queued)
        quizQueueStore[2].status = 'pending_confirm';
        await checkWeeklyRewardRotation(mondayW2);
        expect(quizQueueStore.filter((q) => q.status === 'queued')).toHaveLength(3);
        expect(quizQueueStore.filter((q) => q.status === 'pending_confirm')).toHaveLength(1);
    });

    it('5. Current week preservation never re-rolls a pre-rolled GachaWeeklyEvent when Monday arrives', async () => {
        await checkWeeklyRewardRotation(mondayW1);
        const preRolledW2 = gachaEventStore.find((e) => e.weekStart === '2026-12-28');
        expect(preRolledW2).toBeDefined();
        const exactPreRolledRewards = JSON.stringify(preRolledW2?.weeklyRewards);

        // Rotate into Week 2: 2026-12-28 becomes currentWeek and MUST keep exact rewards
        await checkWeeklyRewardRotation(mondayW2);
        const currentW2 = gachaEventStore.find((e) => e.weekStart === '2026-12-28');
        expect(JSON.stringify(currentW2?.weeklyRewards)).toBe(exactPreRolledRewards);
        expect(gachaEventStore.find((e) => e.weekStart === '2027-01-04')).toBeDefined();
    });

    it('6. rerollNextWeekGachaRewards updates only nextWeek, excludes previous & sibling frames, and falls back gracefully with 1 frame', async () => {
        // Force 100% frame drop on all 3 tiers so every roll picks 3 distinct frames
        systemConfigStore.push({
            _id: new mongoose.Types.ObjectId(),
            key: 'weekly_reward_pool_config',
            value: JSON.stringify({
                top1: {
                    rarityWeights: { common: 0, rare: 0, epic: 50, legendary: 50 },
                    candidateBoxIds: [],
                    coins: { min: 1200, max: 2000 },
                    xp: { min: 400, max: 700 },
                    tickets: { min: 2, max: 5 },
                    frameDropChance: 100,
                    frameRarities: ['legend', 'epic'],
                },
                top2: {
                    rarityWeights: { common: 0, rare: 50, epic: 50, legendary: 0 },
                    candidateBoxIds: [],
                    coins: { min: 800, max: 1300 },
                    xp: { min: 200, max: 350 },
                    tickets: { min: 1, max: 2 },
                    frameDropChance: 100,
                    frameRarities: ['epic', 'rare'],
                },
                top3: {
                    rarityWeights: { common: 50, rare: 50, epic: 0, legendary: 0 },
                    candidateBoxIds: [],
                    coins: { min: 400, max: 700 },
                    xp: { min: 100, max: 200 },
                    tickets: { min: 0, max: 1 },
                    frameDropChance: 100,
                    frameRarities: ['rare', 'common'],
                },
                ownerAlertThresholdPercent: 80,
            }),
        });

        await checkWeeklyRewardRotation(mondayW1);
        const currentBefore = JSON.stringify(gachaEventStore.find((e) => e.weekStart === '2026-12-21')?.weeklyRewards);
        const nextBefore = gachaEventStore.find((e) => e.weekStart === '2026-12-28')?.weeklyRewards as {
            top1: { frame?: { frameId: string } | null };
            top2: { frame?: { frameId: string } | null };
            top3: { frame?: { frameId: string } | null };
        };
        const prevFrameIds = new Set(
            [nextBefore.top1.frame?.frameId, nextBefore.top2.frame?.frameId, nextBefore.top3.frame?.frameId].filter(
                Boolean
            ) as string[]
        );
        expect(prevFrameIds.size).toBe(3);

        // Verify collectReservedWeeklyFrameIds gathers nextWeek + queued Quiz slots
        const reserved = await collectReservedWeeklyFrameIds({ now: mondayW1 });
        for (const fid of prevFrameIds) expect(reserved.has(fid)).toBe(true);

        // Reroll nextWeek with 8 eligible event frames -> frames must change and never pick 'vip'
        const rerolled = await rerollNextWeekGachaRewards(mondayW1);
        expect(rerolled.weekStart).toBe('2026-12-28');
        expect(rerolled.status).toBe('upcoming');
        expect(JSON.stringify(gachaEventStore.find((e) => e.weekStart === '2026-12-21')?.weeklyRewards)).toBe(
            currentBefore
        );

        const nextFrameIds = [
            rerolled.weeklyRewards.top1.frame?.frameId,
            rerolled.weeklyRewards.top2.frame?.frameId,
            rerolled.weeklyRewards.top3.frame?.frameId,
        ].filter(Boolean) as string[];
        expect(nextFrameIds).toHaveLength(3);
        expect(new Set(nextFrameIds).size).toBe(3);
        expect(nextFrameIds).not.toContain('frame_vip_0');
        expect(nextFrameIds.every((id) => !prevFrameIds.has(id))).toBe(true);
        // Also verify sibling QuizRewardQueue slot frames were avoided
        const siblingQuizIds = new Set(
            quizQueueStore.flatMap((slot) => {
                const wr = slot.weeklyRewards as {
                    top1?: { frame?: { frameId?: string } | null };
                    top2?: { frame?: { frameId?: string } | null };
                    top3?: { frame?: { frameId?: string } | null };
                };
                return [wr.top1?.frame?.frameId, wr.top2?.frame?.frameId, wr.top3?.frame?.frameId].filter(Boolean) as string[];
            })
        );
        expect(nextFrameIds.every((id) => !siblingQuizIds.has(id))).toBe(true);

        // Exactly 4 eligible 'event' frames (no sibling slots): reroll still changes Top 1 away from prior bundle
        quizQueueStore.length = 0;
        avatarFrameStore.length = 0;
        avatarFrameStore.push(
            makeEventFrame('frame_four_1', 'legend'),
            makeEventFrame('frame_four_2', 'legend'),
            makeEventFrame('frame_four_3', 'legend'),
            makeEventFrame('frame_four_4', 'legend')
        );
        const rerollFourA = await rerollNextWeekGachaRewards(mondayW1);
        const rerollFourB = await rerollNextWeekGachaRewards(mondayW1);
        expect(rerollFourA.weeklyRewards.top1.frame?.frameId).toBeDefined();
        expect(rerollFourB.weeklyRewards.top1.frame?.frameId).toBeDefined();
        expect(rerollFourB.weeklyRewards.top1.frame?.frameId).not.toBe(rerollFourA.weeklyRewards.top1.frame?.frameId);

        // Tiny pool soft-fallback: only 1 eligible 'event' frame exists -> Top 1 still gets it on reroll!
        avatarFrameStore.length = 0;
        avatarFrameStore.push(makeEventFrame('frame_only_one', 'legend'), makeEventFrame('frame_vip_only', 'legend', 'vip'));
        const directPicked = await pickLeastOwnedEventFrame(['legend'], new Set(['frame_only_one']));
        expect(directPicked?.frameId).toBe('frame_only_one');

        const rerolledTiny = await rerollNextWeekGachaRewards(mondayW1);
        expect(rerolledTiny.weeklyRewards.top1.frame?.frameId).toBe('frame_only_one');
        expect(rerolledTiny.weeklyRewards.top2.frame).toBeNull();
    });

    it('7. distributeWeeklyGachaRewards persists distributedWinners & getGachaWeeklyScheduleAndHistory returns persisted + legacy fallback winners', async () => {
        const u1 = attachSave({
            _id: new mongoose.Types.ObjectId(),
            username: 'alpha_champ',
            coins: 0,
            currentPoints: 0,
            totalPointsEarned: 0,
            gachaTickets: 0,
        });
        const u2 = attachSave({
            _id: new mongoose.Types.ObjectId(),
            username: 'beta_runner',
            coins: 0,
            currentPoints: 0,
            totalPointsEarned: 0,
            gachaTickets: 0,
        });
        const uLegacy = attachSave({
            _id: new mongoose.Types.ObjectId(),
            username: 'legacy_king',
            coins: 0,
            currentPoints: 0,
            totalPointsEarned: 0,
            gachaTickets: 0,
        });
        userStore.push(u1, u2, uLegacy);

        const rewards = await generateUnifiedWeeklyRewards();
        // Legacy distributed event (empty distributedWinners)
        await GachaWeeklyEvent.create({
            weekStart: '2026-12-07',
            weekEnd: '2026-12-13',
            weeklyRewards: rewards,
            isActive: false,
            isDistributed: true,
            distributedAt: new Date('2026-12-13T16:59:59Z'),
            distributedWinners: [],
        });
        gachaLeaderboardStore.push({
            _id: new mongoose.Types.ObjectId(),
            userId: uLegacy._id,
            weekStart: '2026-12-07',
            totalScore: 880,
            spinCount: 20,
            bestRarity: 'legend',
            tierUps: 2,
            updatedAt: new Date('2026-12-13T10:00:00Z'),
        });

        // Newly distributed event via distributeWeeklyGachaRewards
        await GachaWeeklyEvent.create({
            weekStart: '2026-12-14',
            weekEnd: '2026-12-20',
            weeklyRewards: rewards,
            isActive: true,
            isDistributed: false,
            distributedWinners: [],
        });
        gachaLeaderboardStore.push(
            {
                _id: new mongoose.Types.ObjectId(),
                userId: u1._id,
                weekStart: '2026-12-14',
                totalScore: 650,
                spinCount: 15,
                bestRarity: 'legend',
                tierUps: 1,
                updatedAt: new Date('2026-12-19T08:00:00Z'),
            },
            {
                _id: new mongoose.Types.ObjectId(),
                userId: u2._id,
                weekStart: '2026-12-14',
                totalScore: 420,
                spinCount: 12,
                bestRarity: 'epic',
                tierUps: 0,
                updatedAt: new Date('2026-12-19T09:00:00Z'),
            }
        );

        const distRes = await distributeWeeklyGachaRewards('2026-12-14');
        expect(distRes.success).toBe(true);
        expect(distRes.distributedCount).toBe(2);

        const persistedEvent = gachaEventStore.find((e) => e.weekStart === '2026-12-14');
        expect(persistedEvent?.distributedWinners).toEqual([
            expect.objectContaining({ rank: 1, username: 'alpha_champ', score: 650 }),
            expect.objectContaining({ rank: 2, username: 'beta_runner', score: 420 }),
        ]);

        const schedule = await getGachaWeeklyScheduleAndHistory(20, mondayW1);
        expect(schedule.currentWeekStart).toBe('2026-12-21');
        expect(schedule.nextWeekStart).toBe('2026-12-28');
        expect(schedule.nextWeek?.weekStart).toBe('2026-12-28');
        expect(schedule.nextWeek?.status).toBe('upcoming');
        expect(schedule.currentWeek?.weekStart).toBe('2026-12-21');
        expect(schedule.currentWeek?.status).toBe('active');

        const historyWeeks = schedule.history.map((h) => h.weekStart);
        expect(historyWeeks).toEqual(['2026-12-21', '2026-12-14', '2026-12-07']);

        const wNew = schedule.history.find((h) => h.weekStart === '2026-12-14');
        expect(wNew?.winners).toEqual([
            { rank: 1, userId: u1._id.toString(), username: 'alpha_champ', score: 650 },
            { rank: 2, userId: u2._id.toString(), username: 'beta_runner', score: 420 },
        ]);

        const wLegacy = schedule.history.find((h) => h.weekStart === '2026-12-07');
        expect(wLegacy?.winners).toEqual([
            { rank: 1, userId: uLegacy._id.toString(), username: 'legacy_king', score: 880 },
        ]);
    });

    it('8. Express routes serve GET /gacha/schedule and POST /gacha/reroll-next', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/admin/weekly-reward-pool', adminWeeklyRewardPoolRoutes);
        app.use(errorHandler);

        const getRes = await request(app).get('/api/admin/weekly-reward-pool/gacha/schedule?limit=10');
        expect(getRes.status).toBe(200);
        expect(getRes.body.currentWeekStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(getRes.body.nextWeekStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(getRes.body.nextWeek).toBeDefined();
        expect(getRes.body.currentWeek).toBeDefined();
        expect(Array.isArray(getRes.body.history)).toBe(true);

        const currentBefore = JSON.stringify(getRes.body.currentWeek.weeklyRewards);

        const rerollRes = await request(app).post('/api/admin/weekly-reward-pool/gacha/reroll-next').send({});
        expect(rerollRes.status).toBe(200);
        expect(rerollRes.body.nextWeek.weekStart).toBe(getRes.body.nextWeekStart);
        expect(rerollRes.body.nextWeek.status).toBe('upcoming');

        const afterRes = await request(app).get('/api/admin/weekly-reward-pool/gacha/schedule');
        expect(afterRes.status).toBe(200);
        expect(JSON.stringify(afterRes.body.currentWeek.weeklyRewards)).toBe(currentBefore);

        const badLimitRes = await request(app).get('/api/admin/weekly-reward-pool/gacha/schedule?limit=0');
        expect(badLimitRes.status).toBe(400);
    });

    it('9. Quiz error during Monday rotation never blocks Gacha pre-roll or Quiz queue top-up, and reroll rejects distributed nextWeek with 409', async () => {
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const quizSpy = jest
            .spyOn(quizWeeklyService, 'createWeeklyQuizEventForCurrentWeek')
            .mockRejectedValueOnce(new Error('Simulated quiz guard failure'));

        const res = await checkWeeklyRewardRotation(mondayW1);
        expect(res).toEqual({ rotated: true, weekStart: '2026-12-21' });
        expect(gachaEventStore.find((e) => e.weekStart === '2026-12-28')).toBeDefined();
        expect(quizQueueStore.filter((q) => q.status === 'queued')).toHaveLength(1);

        quizSpy.mockRestore();
        errSpy.mockRestore();

        // Mark nextWeek as already distributed -> reroll MUST throw 409
        const nextDoc = gachaEventStore.find((e) => e.weekStart === '2026-12-28')!;
        nextDoc.isDistributed = true;
        await expect(rerollNextWeekGachaRewards(mondayW1)).rejects.toMatchObject({
            statusCode: 409,
            code: 'GACHA_WEEK_ALREADY_DISTRIBUTED',
        });
    });

    it('10. Cold-start concurrent getOrCreateCurrentWeeklyEvent() and checkWeeklyRewardRotation() upsert atomically without duplicating current week', async () => {
        const now = new Date();
        const { weekStart: currentWeekStart } = getCurrentWeekRange(now);
        const { weekStart: nextWeekStart } = getNextWeekRange(now);

        // Route direct model imports used by gachaRevampService to the same in-memory stores
        const spyFindOne = jest
            .spyOn(DirectGachaWeeklyEvent, 'findOne')
            .mockImplementation(((filter: Record<string, unknown>) =>
                (GachaWeeklyEvent.findOne as jest.Mock)(filter)) as unknown as typeof DirectGachaWeeklyEvent.findOne);
        const spyFindOneAndUpdate = jest
            .spyOn(DirectGachaWeeklyEvent, 'findOneAndUpdate')
            .mockImplementation(((filter: Record<string, unknown>, update: Record<string, unknown>, opts?: { upsert?: boolean }) =>
                (GachaWeeklyEvent.findOneAndUpdate as jest.Mock)(filter, update, opts)) as unknown as typeof DirectGachaWeeklyEvent.findOneAndUpdate);
        const spyBoxFind = jest
            .spyOn(DirectMysteryBox, 'find')
            .mockImplementation(((filter: Record<string, unknown>) =>
                (MysteryBox.find as jest.Mock)(filter)) as unknown as typeof DirectMysteryBox.find);
        const spyItemFind = jest
            .spyOn(DirectGachaItem, 'find')
            .mockImplementation((() => (GachaItem.find as jest.Mock)()) as unknown as typeof DirectGachaItem.find);

        try {
            const [createdFromGacha, rotationRes] = await Promise.all([
                getOrCreateCurrentWeeklyEvent(),
                checkWeeklyRewardRotation(now),
            ]);

            expect(rotationRes.weekStart).toBe(currentWeekStart);
            expect(createdFromGacha.weekStart).toBe(currentWeekStart);

            const currentWeekDocs = gachaEventStore.filter((e) => e.weekStart === currentWeekStart);
            const nextWeekDocs = gachaEventStore.filter((e) => e.weekStart === nextWeekStart);
            expect(currentWeekDocs).toHaveLength(1);
            expect(nextWeekDocs).toHaveLength(1);
            expect(JSON.stringify(currentWeekDocs[0].weeklyRewards)).toBe(
                JSON.stringify(createdFromGacha.weeklyRewards)
            );
        } finally {
            spyFindOne.mockRestore();
            spyFindOneAndUpdate.mockRestore();
            spyBoxFind.mockRestore();
            spyItemFind.mockRestore();
        }
    });
});
