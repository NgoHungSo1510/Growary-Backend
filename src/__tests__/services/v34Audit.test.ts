import express from 'express';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import request from 'supertest';

jest.mock('../../models', () => ({
    AvatarFrame: { find: jest.fn(), findOne: jest.fn() },
    BossEvent: { find: jest.fn().mockResolvedValue([]) },
    BossRecord: { findOne: jest.fn().mockResolvedValue(null) },
    DailyPlan: { findOne: jest.fn(), findById: jest.fn(), create: jest.fn() },
    GachaItem: { find: jest.fn() },
    GachaLeaderboard: { find: jest.fn() },
    GachaWeeklyEvent: { find: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn(), create: jest.fn() },
    Journal: { findOneAndUpdate: jest.fn().mockResolvedValue({}) },
    Level: { find: jest.fn().mockReturnValue({ sort: jest.fn().mockReturnValue({ populate: jest.fn().mockResolvedValue([]) }) }) },
    MilestoneReward: { find: jest.fn().mockReturnValue({ populate: jest.fn().mockResolvedValue([]) }) },
    MysteryBox: { find: jest.fn(), findOne: jest.fn() },
    Notification: { create: jest.fn().mockResolvedValue({}), insertMany: jest.fn().mockResolvedValue([]) },
    PenaltyConfig: { findOne: jest.fn().mockResolvedValue(null) },
    ProcessedAction: { findOne: jest.fn(), create: jest.fn(), deleteOne: jest.fn() },
    QuizAttempt: { find: jest.fn(), findOne: jest.fn(), countDocuments: jest.fn(), create: jest.fn(), findOneAndUpdate: jest.fn(), aggregate: jest.fn().mockResolvedValue([]) },
    QuizEvent: { find: jest.fn(), findOne: jest.fn(), findById: jest.fn(), findOneAndUpdate: jest.fn(), updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }), create: jest.fn() },
    QuizQuestion: { find: jest.fn(), aggregate: jest.fn() },
    QuizRewardQueue: { find: jest.fn(), findOne: jest.fn(), findById: jest.fn(), countDocuments: jest.fn(), create: jest.fn(), findOneAndUpdate: jest.fn(), findByIdAndUpdate: jest.fn(), findOneAndDelete: jest.fn(), deleteMany: jest.fn() },
    QuizTopic: { find: jest.fn() },
    SystemConfig: { findOne: jest.fn(), findOneAndUpdate: jest.fn() },
    User: { find: jest.fn(), findById: jest.fn(), findByIdAndUpdate: jest.fn(), findOneAndUpdate: jest.fn(), countDocuments: jest.fn(), aggregate: jest.fn() },
    UserInventory: { findOne: jest.fn().mockResolvedValue(null), findOneAndUpdate: jest.fn().mockResolvedValue({}) },
}));

jest.mock('../../services/seasonPassHooks', () => ({
    onTaskCompleted: jest.fn().mockResolvedValue(undefined),
    onDailyStreakAchieved: jest.fn().mockResolvedValue(undefined),
    onQuizCompleted: jest.fn().mockResolvedValue(undefined),
}));

import {
    AvatarFrame, DailyPlan, GachaItem, GachaLeaderboard, GachaWeeklyEvent, MysteryBox,
    ProcessedAction, QuizAttempt, QuizEvent, QuizQuestion, QuizRewardQueue, QuizTopic, SystemConfig, User,
} from '../../models';
import { getJwtSecret } from '../../constants';
import { errorHandler } from '../../middleware/errorHandler';
import planRoutes from '../../routes/plans';
import { ALL_AVATAR_FRAMES } from '../../seeds/avatarFramesSeed';
import { CHEST_AVATAR_FRAMES } from '../../seeds/data/avatarFramesChest';
import { EVENT_AVATAR_FRAMES } from '../../seeds/data/avatarFramesEvent';
import { GACHA_AVATAR_FRAMES } from '../../seeds/data/avatarFramesGacha';
import { VIP_AVATAR_FRAMES } from '../../seeds/data/avatarFramesVip';
import { DEFAULT_VIP_TIERS } from '../../utils/vipUtils';
import { pickLeastOwnedEventFrame } from '../../services/avatarFrameService';
import { distributeWeeklyGachaRewards } from '../../jobs/gachaWeeklyJob';
import { checkWeeklyRewardRotation, getGachaWeeklyScheduleAndHistory, rerollNextWeekGachaRewards } from '../../services/weeklyRewardScheduleService';
import * as quizWeeklyService from '../../services/quizWeeklyService';
import { confirmPendingQuizSlotAndCreateEvent, initiateAdminWeeklyQuizCreation, rerollQuizQueueSlot } from '../../services/quizRewardQueueService';
import { QUIZ_QUESTION_COUNT_CHOICES, QUIZ_REWARD_PER_CORRECT_CHOICES, QUIZ_TOPIC_COUNT_MODES, rollQuizContestProfile } from '../../services/quizContestProfileService';
import { DEFAULT_QUIZ_STREAK_REWARD_CONFIG, getQuizStreakRewardConfig, updateQuizStreakRewardConfig } from '../../services/quizStreakConfigService';
import { scoreAnswer, summarizeAttempt } from '../../utils/quizScoring';
import { finalizeQuizAttempt } from '../../services/quizService';
import { settleOfflineQuizAttempt } from '../../services/quizOfflineService';

interface StoreDoc {
    _id: Types.ObjectId;
    [key: string]: unknown;
}

const stores = {
    avatarFrames: [] as StoreDoc[],
    mysteryBoxes: [] as StoreDoc[],
    gachaEvents: [] as StoreDoc[],
    gachaLeaderboards: [] as StoreDoc[],
    quizTopics: [] as StoreDoc[],
    quizEvents: [] as StoreDoc[],
    quizQueue: [] as StoreDoc[],
    systemConfigs: [] as StoreDoc[],
    users: [] as StoreDoc[],
    processedActions: [] as StoreDoc[],
};

function matchesQuery(doc: StoreDoc, filter: Record<string, unknown>): boolean {
    for (const [key, cond] of Object.entries(filter)) {
        if (key === '$or' && Array.isArray(cond)) {
            if (!cond.some((sub) => matchesQuery(doc, sub as Record<string, unknown>))) return false;
            continue;
        }
        const val = doc[key];
        if (cond !== null && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof Types.ObjectId)) {
            const ops = cond as Record<string, unknown>;
            if ('$exists' in ops && Boolean(val !== undefined) !== Boolean(ops.$exists)) return false;
            if ('$ne' in ops && String(val) === String(ops.$ne)) return false;
            if ('$in' in ops && Array.isArray(ops.$in) && !ops.$in.map(String).includes(String(val))) return false;
            if ('$nin' in ops && Array.isArray(ops.$nin) && ops.$nin.map(String).includes(String(val))) return false;
            if ('$lte' in ops) {
                const ok = val instanceof Date && ops.$lte instanceof Date ? val.getTime() <= ops.$lte.getTime() : String(val) <= String(ops.$lte);
                if (!ok) return false;
            }
            if ('$lt' in ops) {
                const ok = val instanceof Date && ops.$lt instanceof Date ? val.getTime() < ops.$lt.getTime() : String(val) < String(ops.$lt);
                if (!ok) return false;
            }
        } else if (String(val) !== String(cond)) {
            return false;
        }
    }
    return true;
}

function applyUpdate(doc: StoreDoc, update: Record<string, unknown>): void {
    const setFields = (update.$set as Record<string, unknown> | undefined) ?? update;
    for (const [k, v] of Object.entries(setFields)) if (!k.startsWith('$')) doc[k] = v;
    const unsetFields = update.$unset as Record<string, unknown> | undefined;
    if (unsetFields) for (const k of Object.keys(unsetFields)) delete doc[k];
    doc.updatedAt = new Date();
}

function attachSave(doc: StoreDoc): StoreDoc {
    doc.save = jest.fn(async () => {
        doc.updatedAt = new Date();
        return doc;
    });
    return doc;
}

function makeChain<T extends StoreDoc>(items: T[]) {
    let working = [...items];
    const chain = {
        sort(spec: Record<string, 1 | -1>) {
            working = [...working].sort((a, b) => {
                for (const [field, dir] of Object.entries(spec)) {
                    const [av, bv] = [a[field], b[field]];
                    if (av === bv) continue;
                    if (av instanceof Date && bv instanceof Date) return dir === 1 ? av.getTime() - bv.getTime() : bv.getTime() - av.getTime();
                    if (typeof av === 'number' && typeof bv === 'number') return dir === 1 ? av - bv : bv - av;
                    return dir === 1 ? String(av ?? '').localeCompare(String(bv ?? '')) : String(bv ?? '').localeCompare(String(av ?? ''));
                }
                return 0;
            });
            return chain;
        },
        limit(n: number) { working = working.slice(0, n); return chain; },
        select(_fields: string) { return chain; },
        then<TResult1 = T[], TResult2 = never>(
            onfulfilled?: ((value: T[]) => TResult1 | PromiseLike<TResult1>) | null,
            onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
        ) {
            return Promise.resolve(working).then(onfulfilled, onrejected);
        },
    };
    return chain;
}

function makeFrame(id: string, rarity: 'common' | 'rare' | 'epic' | 'legend', pool: 'event' | 'vip' = 'event'): StoreDoc {
    return {
        _id: new Types.ObjectId(), frameId: id, name: `Khung ${id}`, description: 'V3.4 audit frame',
        rarity, sourcePool: pool, visualMode: rarity === 'legend' ? 'animated' : 'solid',
        colors: ['#F59E0B'], animationType: rarity === 'legend' ? 'spin' : 'none', isActive: true, order: 1,
    };
}

function makeSeededRng(seed: number): () => number {
    let state = seed >>> 0;
    return () => { state = (1664525 * state + 1013904223) >>> 0; return state / 0x100000000; };
}

function resetAndWireStores(): void {
    Object.values(stores).forEach((arr) => { arr.length = 0; });

    stores.mysteryBoxes.push(
        { _id: new Types.ObjectId(), name: 'Rương Gỗ', rarity: 'common', isActive: true },
        { _id: new Types.ObjectId(), name: 'Rương Lam', rarity: 'rare', isActive: true },
        { _id: new Types.ObjectId(), name: 'Rương Sử Thi', rarity: 'epic', isActive: true },
        { _id: new Types.ObjectId(), name: 'Rương Huyền Thoại', rarity: 'legendary', isActive: true }
    );
    for (const r of ['legend', 'epic', 'rare', 'common'] as const) {
        for (let i = 1; i <= 4; i++) stores.avatarFrames.push(makeFrame(`frame_ev_${r}_${i}`, r, 'event'));
    }
    for (const vip of VIP_AVATAR_FRAMES) stores.avatarFrames.push({ _id: new Types.ObjectId(), ...vip, isActive: true });
    for (let i = 1; i <= 10; i++) stores.quizTopics.push({ _id: new Types.ObjectId(), name: `Chủ đề ${i}`, isActive: true });

    (AvatarFrame.find as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => stores.avatarFrames.filter((d) => matchesQuery(d, f)));
    (AvatarFrame.findOne as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => stores.avatarFrames.find((d) => matchesQuery(d, f)) ?? null);
    (MysteryBox.find as jest.Mock).mockImplementation((f: Record<string, unknown> = {}) => makeChain(stores.mysteryBoxes.filter((d) => matchesQuery(d, f))));
    (MysteryBox.findOne as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => stores.mysteryBoxes.find((d) => matchesQuery(d, f)) ?? null);
    (GachaItem.find as jest.Mock).mockImplementation(() => makeChain([]));
    (GachaLeaderboard.find as jest.Mock).mockImplementation((f: Record<string, unknown> = {}) => makeChain(stores.gachaLeaderboards.filter((d) => matchesQuery(d, f))));

    (GachaWeeklyEvent.find as jest.Mock).mockImplementation((f: Record<string, unknown> = {}) => makeChain(stores.gachaEvents.filter((d) => matchesQuery(d, f))));
    (GachaWeeklyEvent.findOne as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => stores.gachaEvents.find((d) => matchesQuery(d, f)) ?? null);
    (GachaWeeklyEvent.create as jest.Mock).mockImplementation(async (payload: Record<string, unknown>) => {
        const doc = attachSave({ _id: new Types.ObjectId(), isActive: true, isDistributed: false, distributedWinners: [], createdAt: new Date(), updatedAt: new Date(), ...payload });
        stores.gachaEvents.push(doc);
        return doc;
    });
    (GachaWeeklyEvent.updateOne as jest.Mock).mockImplementation(async (f: Record<string, unknown>, u: Record<string, unknown>) => {
        const doc = stores.gachaEvents.find((d) => matchesQuery(d, f));
        if (!doc) return { modifiedCount: 0 };
        applyUpdate(doc, u);
        return { modifiedCount: 1 };
    });
    (GachaWeeklyEvent.findOneAndUpdate as jest.Mock).mockImplementation(async (f: Record<string, unknown>, u: Record<string, unknown>, opts?: { upsert?: boolean }) => {
        const existing = stores.gachaEvents.find((d) => matchesQuery(d, f));
        if (existing) {
            if (u.$set || Object.keys(u).some((k) => !k.startsWith('$'))) applyUpdate(existing, u);
            return existing;
        }
        if (!opts?.upsert) return null;
        const doc = attachSave({
            _id: new Types.ObjectId(), isActive: true, isDistributed: false, distributedWinners: [], createdAt: new Date(), updatedAt: new Date(),
            ...f, ...((u.$setOnInsert as Record<string, unknown> | undefined) ?? {}),
        });
        if (u.$set || Object.keys(u).some((k) => !k.startsWith('$'))) applyUpdate(doc, u);
        stores.gachaEvents.push(doc);
        return doc;
    });

    (QuizTopic.find as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => stores.quizTopics.filter((d) => matchesQuery(d, f)));
    (QuizQuestion.aggregate as jest.Mock).mockImplementation(async () => stores.quizTopics.map((t) => ({ _id: t._id, count: 15 })));
    (QuizEvent.find as jest.Mock).mockImplementation((f: Record<string, unknown> = {}) => makeChain(stores.quizEvents.filter((d) => matchesQuery(d, f))));
    (QuizEvent.findOne as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => stores.quizEvents.find((d) => matchesQuery(d, f)) ?? null);
    (QuizEvent.findById as jest.Mock).mockImplementation(async (id: unknown) => stores.quizEvents.find((d) => String(d._id) === String(id)) ?? null);
    (QuizEvent.create as jest.Mock).mockImplementation(async (payload: Record<string, unknown>) => {
        const doc = attachSave({ _id: new Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...payload });
        stores.quizEvents.push(doc);
        return doc;
    });

    (QuizRewardQueue.find as jest.Mock).mockImplementation((f: Record<string, unknown> = {}) => makeChain(stores.quizQueue.filter((d) => matchesQuery(d, f))));
    (QuizRewardQueue.findOne as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => stores.quizQueue.find((d) => matchesQuery(d, f)) ?? null);
    (QuizRewardQueue.findById as jest.Mock).mockImplementation(async (id: unknown) => stores.quizQueue.find((d) => String(d._id) === String(id)) ?? null);
    (QuizRewardQueue.countDocuments as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => stores.quizQueue.filter((d) => matchesQuery(d, f)).length);
    (QuizRewardQueue.create as jest.Mock).mockImplementation(async (payload: Record<string, unknown>) => {
        const doc = attachSave({ _id: new Types.ObjectId(), status: 'queued', createdAt: new Date(Date.now() + stores.quizQueue.length * 1000), updatedAt: new Date(), ...payload });
        stores.quizQueue.push(doc);
        return doc;
    });
    (QuizRewardQueue.findOneAndUpdate as jest.Mock).mockImplementation(async (f: Record<string, unknown>, u: Record<string, unknown>, opts?: { sort?: Record<string, 1 | -1> }) => {
        let matched = stores.quizQueue.filter((d) => matchesQuery(d, f));
        if (opts?.sort?.createdAt === 1) matched = [...matched].sort((a, b) => (a.createdAt as Date).getTime() - (b.createdAt as Date).getTime());
        if (!matched[0]) return null;
        applyUpdate(matched[0], u);
        return matched[0];
    });
    (QuizRewardQueue.findByIdAndUpdate as jest.Mock).mockImplementation(async (id: unknown, u: Record<string, unknown>) => {
        const target = stores.quizQueue.find((d) => String(d._id) === String(id));
        if (!target) return null;
        applyUpdate(target, u);
        return target;
    });
    (QuizRewardQueue.deleteMany as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => {
        for (let i = stores.quizQueue.length - 1; i >= 0; i--) if (matchesQuery(stores.quizQueue[i], f)) stores.quizQueue.splice(i, 1);
        return { deletedCount: 1 };
    });

    (SystemConfig.findOne as jest.Mock).mockImplementation(async (f: Record<string, unknown> = {}) => stores.systemConfigs.find((d) => matchesQuery(d, f)) ?? null);
    (SystemConfig.findOneAndUpdate as jest.Mock).mockImplementation(async (f: Record<string, unknown>, u: Record<string, unknown>, opts?: { upsert?: boolean }) => {
        const matched = stores.systemConfigs.find((d) => matchesQuery(d, f));
        if (matched) { applyUpdate(matched, u); return matched; }
        if (!opts?.upsert) return null;
        const key = String(f.key ?? '');
        if (stores.systemConfigs.some((d) => d.key === key)) throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
        const doc: StoreDoc = { _id: new Types.ObjectId(), key, value: '', createdAt: new Date(), updatedAt: new Date() };
        applyUpdate(doc, u);
        stores.systemConfigs.push(doc);
        return doc;
    });

    (User.countDocuments as jest.Mock).mockResolvedValue(10);
    (User.aggregate as jest.Mock).mockResolvedValue([]);
    (User.find as jest.Mock).mockImplementation((f: Record<string, unknown> = {}) => makeChain(stores.users.filter((d) => matchesQuery(d, f))));
    (User.findById as jest.Mock).mockImplementation((id: unknown) => {
        const user = stores.users.find((u) => String(u._id) === String(id)) ?? null;
        return Object.assign(Promise.resolve(user), { select: jest.fn().mockResolvedValue(user) });
    });
    (User.findOneAndUpdate as jest.Mock).mockImplementation(async (f: Record<string, unknown>) => stores.users.find((u) => String(u._id) === String(f._id)) ?? null);
    (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({});

    (ProcessedAction.findOne as jest.Mock).mockImplementation(async (q: { idempotencyKey?: string; userId?: string }) =>
        stores.processedActions.find((d) => d.idempotencyKey === q.idempotencyKey && (!q.userId || String(d.userId) === String(q.userId))) ?? null
    );
    (ProcessedAction.create as jest.Mock).mockImplementation(async (payload: { idempotencyKey: string; userId: string; actionType: string; processedAt?: Date }) => {
        if (stores.processedActions.some((d) => d.idempotencyKey === payload.idempotencyKey)) {
            throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
        }
        const doc: StoreDoc = { _id: new Types.ObjectId(), ...payload, userId: String(payload.userId), processedAt: payload.processedAt ?? new Date() };
        stores.processedActions.push(doc);
        return doc;
    });
    (ProcessedAction.deleteOne as jest.Mock).mockImplementation(async (q: { idempotencyKey?: string; userId?: string }) => {
        const idx = stores.processedActions.findIndex((d) => d.idempotencyKey === q.idempotencyKey && (!q.userId || String(d.userId) === String(q.userId)));
        if (idx >= 0) { stores.processedActions.splice(idx, 1); return { deletedCount: 1 }; }
        return { deletedCount: 0 };
    });
}

describe('Growary V3.4 Cross-Subsystem Regression Audit (6 Invariants)', () => {
    const mondayW1 = new Date('2026-12-21T01:00:00+07:00');
    const mondayW2 = new Date('2026-12-28T01:00:00+07:00');

    beforeEach(() => {
        jest.clearAllMocks();
        resetAndWireStores();
    });

    it('1. 78-Frame Seed & VIP Pool Isolation: 24 chest + 12 gacha + 30 event + 12 vip matching DEFAULT_VIP_TIERS, zero VIP leak in pickLeastOwnedEventFrame', async () => {
        expect(CHEST_AVATAR_FRAMES).toHaveLength(24);
        expect(GACHA_AVATAR_FRAMES).toHaveLength(12);
        expect(EVENT_AVATAR_FRAMES).toHaveLength(30);
        expect(VIP_AVATAR_FRAMES).toHaveLength(12);
        expect(ALL_AVATAR_FRAMES).toHaveLength(78);
        expect(new Set(ALL_AVATAR_FRAMES.map((f) => f.frameId)).size).toBe(78);

        expect(VIP_AVATAR_FRAMES).toHaveLength(DEFAULT_VIP_TIERS.length);
        DEFAULT_VIP_TIERS.forEach((tier, idx) => {
            const frame = VIP_AVATAR_FRAMES[idx];
            expect(frame.sourcePool).toBe('vip');
            expect(frame.name).toBe(`Khung ${tier.name}`);
            expect(frame.colors[0]).toBe(tier.color);
            expect(frame.badgeIcon).toBe(tier.icon);
        });

        // Heavily owned event frames vs 0-owner VIP frames -> pickLeastOwnedEventFrame NEVER picks VIP
        (User.aggregate as jest.Mock).mockResolvedValue(
            stores.avatarFrames.filter((f) => f.sourcePool === 'event').map((f) => ({ _id: String(f.frameId), count: 9 }))
        );
        for (let i = 0; i < 10; i++) {
            const picked = await pickLeastOwnedEventFrame(['common', 'rare', 'epic', 'legend']);
            expect(picked?.sourcePool).toBe('event');
        }

        // Only VIP frames in DB -> returns null, never leaks VIP
        stores.avatarFrames.splice(0, stores.avatarFrames.length, ...stores.avatarFrames.filter((f) => f.sourcePool === 'vip'));
        expect(await pickLeastOwnedEventFrame(['legend'])).toBeNull();
    });

    it('2. Monday Auto-Rotation & Deterministic Cold-Start Ordering: Quiz auto-create runs BEFORE +1 queue top-up (cap 3) and creates next-week Gacha preview', async () => {
        stores.systemConfigs.push({
            _id: new Types.ObjectId(),
            key: 'quiz_weekly_auto_rotate',
            value: JSON.stringify({ autoRotateWeekly: true, defaultAttemptsPerDay: 3, defaultQuestionsPerAttempt: 5, defaultRewardPerCorrect: 50 }),
            updatedAt: new Date(),
        });

        const orderLog: string[] = [];
        const origCreateWeekly = quizWeeklyService.createWeeklyQuizEventForCurrentWeek;
        const quizSpy = jest.spyOn(quizWeeklyService, 'createWeeklyQuizEventForCurrentWeek').mockImplementation(async (nowArg, forceArg, optsArg) => {
            orderLog.push(`quiz_auto_create:queued=${stores.quizQueue.filter((q) => q.status === 'queued').length}`);
            return origCreateWeekly(nowArg, forceArg, optsArg);
        });
        const origQueueCreate = QuizRewardQueue.create as jest.Mock;
        const origQueueImpl = origQueueCreate.getMockImplementation();
        origQueueCreate.mockImplementation(async (payload: Record<string, unknown>) => {
            orderLog.push(`queue_top_up:quizEvents=${stores.quizEvents.length}`);
            return origQueueImpl ? origQueueImpl(payload) : payload;
        });

        expect(await checkWeeklyRewardRotation(mondayW1)).toEqual({ rotated: true, weekStart: '2026-12-21' });
        expect(quizSpy).toHaveBeenCalledWith(mondayW1, false);
        expect(orderLog).toEqual(['quiz_auto_create:queued=0', 'queue_top_up:quizEvents=1']);
        expect(stores.gachaEvents.find((e) => e.weekStart === '2026-12-28')).toBeDefined();
        expect(stores.quizQueue.filter((q) => q.status === 'queued')).toHaveLength(1);

        expect(await checkWeeklyRewardRotation(new Date('2026-12-23T10:00:00+07:00'))).toEqual({ rotated: false, weekStart: '2026-12-21' });

        await QuizRewardQueue.create({ status: 'queued', source: 'manual_queue', weeklyRewards: stores.quizQueue[0].weeklyRewards });
        await QuizRewardQueue.create({ status: 'queued', source: 'manual_queue', weeklyRewards: stores.quizQueue[0].weeklyRewards });
        stores.systemConfigs.find((c) => c.key === 'quiz_weekly_auto_rotate')!.value = JSON.stringify({ autoRotateWeekly: false });
        await checkWeeklyRewardRotation(mondayW2);
        expect(stores.quizQueue.filter((q) => q.status === 'queued')).toHaveLength(3);

        quizSpy.mockRestore();
    });

    it('3. Gacha Next-Week Reroll, Current-Week Lock & Winners History: soft-excludes frames, locks current/distributed weeks, resolves Top 1-2-3 winners', async () => {
        stores.systemConfigs.push({
            _id: new Types.ObjectId(),
            key: 'weekly_reward_pool_config',
            value: JSON.stringify({
                top1: { rarityWeights: { common: 0, rare: 0, epic: 50, legendary: 50 }, candidateBoxIds: [], coins: { min: 1200, max: 2000 }, xp: { min: 400, max: 700 }, tickets: { min: 2, max: 5 }, frameDropChance: 100, frameRarities: ['legend', 'epic'] },
                top2: { rarityWeights: { common: 0, rare: 50, epic: 50, legendary: 0 }, candidateBoxIds: [], coins: { min: 800, max: 1300 }, xp: { min: 200, max: 350 }, tickets: { min: 1, max: 2 }, frameDropChance: 100, frameRarities: ['epic', 'rare'] },
                top3: { rarityWeights: { common: 50, rare: 50, epic: 0, legendary: 0 }, candidateBoxIds: [], coins: { min: 400, max: 700 }, xp: { min: 100, max: 200 }, tickets: { min: 0, max: 1 }, frameDropChance: 100, frameRarities: ['rare', 'common'] },
                ownerAlertThresholdPercent: 80,
            }),
        });

        await checkWeeklyRewardRotation(mondayW1);
        const currentSnapshot = JSON.stringify(stores.gachaEvents.find((e) => e.weekStart === '2026-12-21')?.weeklyRewards);
        const nextBefore = stores.gachaEvents.find((e) => e.weekStart === '2026-12-28')?.weeklyRewards as {
            top1: { frame?: { frameId: string } | null }; top2: { frame?: { frameId: string } | null }; top3: { frame?: { frameId: string } | null };
        };
        const prevFrames = new Set([nextBefore.top1.frame?.frameId, nextBefore.top2.frame?.frameId, nextBefore.top3.frame?.frameId].filter(Boolean) as string[]);

        const rerolled = await rerollNextWeekGachaRewards(mondayW1);
        const nextFrames = [rerolled.weeklyRewards.top1.frame?.frameId, rerolled.weeklyRewards.top2.frame?.frameId, rerolled.weeklyRewards.top3.frame?.frameId].filter(Boolean) as string[];
        expect(nextFrames).toHaveLength(3);
        expect(nextFrames.every((fid) => !prevFrames.has(fid) && !fid.startsWith('frame_vip_'))).toBe(true);
        expect(JSON.stringify(stores.gachaEvents.find((e) => e.weekStart === '2026-12-21')?.weeklyRewards)).toBe(currentSnapshot);

        const winners = [1, 2, 3].map((r) => attachSave({ _id: new Types.ObjectId(), username: `top_${r}_player`, coins: 0, currentPoints: 0, totalPointsEarned: 0, gachaTickets: 0 }));
        stores.users.push(...winners);
        await GachaWeeklyEvent.create({ weekStart: '2026-12-14', weekEnd: '2026-12-20', weeklyRewards: stores.gachaEvents[0].weeklyRewards, isActive: true, isDistributed: false, distributedWinners: [] });
        stores.gachaLeaderboards.push(
            { _id: new Types.ObjectId(), userId: winners[0]._id, weekStart: '2026-12-14', totalScore: 900, updatedAt: new Date('2026-12-19T08:00:00Z') },
            { _id: new Types.ObjectId(), userId: winners[1]._id, weekStart: '2026-12-14', totalScore: 700, updatedAt: new Date('2026-12-19T08:05:00Z') },
            { _id: new Types.ObjectId(), userId: winners[2]._id, weekStart: '2026-12-14', totalScore: 500, updatedAt: new Date('2026-12-19T08:10:00Z') }
        );
        expect((await distributeWeeklyGachaRewards('2026-12-14')).distributedCount).toBe(3);

        const schedule = await getGachaWeeklyScheduleAndHistory(10, mondayW1);
        expect(schedule.history.find((h) => h.weekStart === '2026-12-14')?.winners).toEqual([
            { rank: 1, userId: String(winners[0]._id), username: 'top_1_player', score: 900 },
            { rank: 2, userId: String(winners[1]._id), username: 'top_2_player', score: 700 },
            { rank: 3, userId: String(winners[2]._id), username: 'top_3_player', score: 500 },
        ]);

        stores.gachaEvents.find((e) => e.weekStart === '2026-12-28')!.isDistributed = true;
        await expect(rerollNextWeekGachaRewards(mondayW1)).rejects.toMatchObject({ statusCode: 409, code: 'GACHA_WEEK_ALREADY_DISTRIBUTED' });
    });

    it('4. Quiz Empty-Queue Jump-to-Confirm + Diverse Profile (1/3/5/7/9 Topics): pending_confirm -> reroll -> confirm creates QuizEvent & marks consumed', async () => {
        const observedCounts = new Set<number>();
        const rng = makeSeededRng(20261219);
        for (let i = 0; i < 40; i++) {
            const p = await rollQuizContestProfile(undefined, rng);
            expect(QUIZ_QUESTION_COUNT_CHOICES).toContain(p.questionsPerAttempt);
            expect(QUIZ_REWARD_PER_CORRECT_CHOICES).toContain(p.rewardPerCorrect);
            expect(QUIZ_TOPIC_COUNT_MODES).toContain(p.topicIds.length);
            expect(p.topicNames).toHaveLength(p.topicIds.length);
            observedCounts.add(p.topicIds.length);
        }
        expect(observedCounts).toEqual(new Set([1, 3, 5, 7, 9]));

        const initiated = await initiateAdminWeeklyQuizCreation(undefined, mondayW1);
        expect(initiated.created).toBe(false);
        if (initiated.created) throw new Error('Expected pending confirmation');
        expect(initiated.requiresConfirmation).toBe(true);
        expect(initiated.pendingSlot.status).toBe('pending_confirm');
        expect(QUIZ_TOPIC_COUNT_MODES).toContain(initiated.pendingSlot.pendingProfile!.topicIds.length);
        expect(stores.quizEvents).toHaveLength(0);

        const rerolled = await rerollQuizQueueSlot(initiated.pendingSlot._id);
        expect(rerolled.status).toBe('pending_confirm');
        expect(QUIZ_TOPIC_COUNT_MODES).toContain(rerolled.pendingProfile!.topicIds.length);
        expect(rerolled.weeklyRewards.top1.frame?.frameId).toBeDefined();
        expect(rerolled.weeklyRewards.top1.frame?.frameId).not.toBe(initiated.pendingSlot.weeklyRewards.top1.frame?.frameId);
        expect(QuizRewardQueue.findOneAndUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'pending_confirm' }),
            expect.objectContaining({
                $set: expect.objectContaining({
                    weeklyRewards: expect.any(Object),
                    pendingProfile: expect.objectContaining({ questionsPerAttempt: expect.any(Number), rewardPerCorrect: expect.any(Number) }),
                }),
            }),
            { new: true }
        );

        const confirmed = await confirmPendingQuizSlotAndCreateEvent(rerolled._id, mondayW1);
        expect(confirmed.slot.status).toBe('consumed');
        expect(confirmed.slot.quizEventId).toBe(String(confirmed.event._id));
        expect(confirmed.event.questionsPerAttempt).toBe(rerolled.pendingProfile!.questionsPerAttempt);
        expect(confirmed.event.rewardPerCorrect).toBe(rerolled.pendingProfile!.rewardPerCorrect);
        expect((confirmed.event.topicIds ?? []).map(String)).toEqual(rerolled.pendingProfile!.topicIds);
    });

    it('5. Quiz Streak Milestones (3/5/10/15/20) & Anti-Inflation (perfectTickets = 0): exact milestone payouts + 0 tickets / perfectBonus=null on 100% run', async () => {
        expect(await getQuizStreakRewardConfig()).toEqual(DEFAULT_QUIZ_STREAK_REWARD_CONFIG);
        const cfg = await updateQuizStreakRewardConfig({
            enabled: true,
            milestones: [{ streak: 3, bonusCoins: 30 }, { streak: 5, bonusCoins: 50 }, { streak: 10, bonusCoins: 100 }, { streak: 15, bonusCoins: 150 }, { streak: 20, bonusCoins: 200 }],
            perfectTickets: 0,
            perfectXpBonus: 100,
            speedBonusCoins: 10,
        });

        expect(scoreAnswer({ isCorrect: true, effectiveTimeSec: 12, previousStreak: 2, rewardPerCorrect: 50, speedBonusAllowed: true, streakConfig: cfg }).streakBonusCoins).toBe(30);
        expect(scoreAnswer({ isCorrect: true, effectiveTimeSec: 12, previousStreak: 3, rewardPerCorrect: 50, speedBonusAllowed: true, streakConfig: cfg }).streakBonusCoins).toBe(0);
        expect(scoreAnswer({ isCorrect: true, effectiveTimeSec: 12, previousStreak: 4, rewardPerCorrect: 50, speedBonusAllowed: true, streakConfig: cfg }).streakBonusCoins).toBe(50);

        const perfectAnswers = Array.from({ length: 5 }, (_, idx) => ({
            questionId: new Types.ObjectId(), isCorrect: true, answeredAt: mondayW1,
            speedBonusCoins: 10, streakBonusCoins: idx === 2 ? 30 : idx === 4 ? 50 : 0, isSpeedAnswer: true,
        }));
        const summary = summarizeAttempt({ answers: perfectAnswers, rewardPerCorrect: 50, questionsPerAttempt: 5, maxStreak: 5, endReason: 'finished', streakConfig: cfg });
        expect(summary).toMatchObject({ isPerfect: true, ticketsEarned: 0, streakBonusCoins: 80 });

        const player = attachSave({ _id: new Types.ObjectId(), username: 'streak_master', coins: 0, gachaTickets: 4, currentPoints: 0, totalPointsEarned: 0 });
        stores.users.push(player);
        const eventId = new Types.ObjectId();
        stores.quizEvents.push({ _id: eventId, title: 'Quiz Streak Audit', rewardPerCorrect: 50, questionsPerAttempt: 5 });

        const attemptId = new Types.ObjectId();
        const attemptDoc = { _id: attemptId, user: player._id, quizEvent: eventId, status: 'in_progress', answeredCount: 5, maxStreak: 5, answers: perfectAnswers };
        (QuizAttempt.findOne as jest.Mock).mockResolvedValue(attemptDoc);
        (QuizAttempt.findOneAndUpdate as jest.Mock).mockResolvedValue({ ...attemptDoc, status: 'completed', endReason: 'finished' });

        const finalized = await finalizeQuizAttempt(String(player._id), String(attemptId), 'finished', mondayW1);
        expect(finalized.perfectBonus).toBeNull();
        expect(player.gachaTickets).toBe(4);

        const qIds = perfectAnswers.map((a) => a.questionId);
        (QuizQuestion.find as jest.Mock).mockResolvedValue(qIds.map((id) => ({ _id: id, correctIndex: 0 })));
        (QuizAttempt.countDocuments as jest.Mock).mockResolvedValue(0);
        (QuizAttempt.create as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });

        const settledOffline = await settleOfflineQuizAttempt(
            String(player._id),
            {
                eventId: String(eventId), topicId: String(stores.quizTopics[0]._id),
                startedAt: new Date(mondayW1.getTime() - 25_000).toISOString(), completedAt: mondayW1.toISOString(),
                answers: qIds.map((id) => ({ questionId: String(id), selectedIndex: 0, timeSpent: 4 })),
            },
            mondayW1
        );
        expect(settledOffline.coinsEarned).toBe(380);
        expect(settledOffline.ticketsEarned).toBe(0);
        expect(player.gachaTickets).toBe(4);
    });

    it('6. Hybrid 2s Task Completion Idempotency (ProcessedAction): online PATCH + offline-sync batch with same idempotencyKey returns duplicate_skipped & zero double-credit', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/plans', planRoutes);
        app.use(errorHandler);

        const userId = new Types.ObjectId();
        const planId = new Types.ObjectId();
        const token = jwt.sign({ userId: String(userId), role: 'user' }, getJwtSecret());
        const user = attachSave({
            _id: userId, username: 'hybrid_user', role: 'user', coins: 100, xp: 0, level: 1,
            currentPoints: 200, totalPointsEarned: 200, currentStreak: 1, longestStreak: 2,
        });
        stores.users.push(user);
        const plan = attachSave({
            _id: planId, user: String(userId), date: new Date(), isDailyScoreCalculated: false,
            tasks: [{ _id: new Types.ObjectId(), title: 'Tập thể dục 30 phút', pointsReward: 40, coinReward: 25, isCustomTask: false, adminApprovalStatus: 'approved', isCompleted: false }],
        });
        (DailyPlan.findOne as jest.Mock).mockResolvedValue(plan);

        const key = 'idem_v34_hybrid_2s_001';
        const onlineRes = await request(app)
            .patch(`/api/plans/${String(planId)}/tasks/0/complete`)
            .set('Authorization', `Bearer ${token}`)
            .send({ isCompleted: true, idempotencyKey: key });
        expect(onlineRes.status).toBe(200);
        expect(onlineRes.body.plan.tasks[0].isCompleted).toBe(true);
        expect(user.coins).toBe(125);
        expect(user.currentPoints).toBe(240);
        expect(stores.processedActions).toHaveLength(1);

        const syncRes = await request(app)
            .post('/api/plans/offline-sync')
            .set('Authorization', `Bearer ${token}`)
            .send({ actions: [{ idempotencyKey: key, type: 'COMPLETE_TASK', clientTimestamp: new Date().toISOString(), payload: { planId: String(planId), taskIndex: 0 } }] });
        expect(syncRes.status).toBe(200);
        expect(syncRes.body.results).toEqual([expect.objectContaining({ idempotencyKey: key, status: 'duplicate_skipped' })]);
        expect(user.coins).toBe(125);
        expect(user.currentPoints).toBe(240);
        expect(user.totalPointsEarned).toBe(240);

        const dupOnline = await request(app)
            .patch(`/api/plans/${String(planId)}/tasks/0/complete`)
            .set('Authorization', `Bearer ${token}`)
            .send({ isCompleted: true, idempotencyKey: key });
        expect(dupOnline.status).toBe(200);
        expect(dupOnline.body.alreadyProcessed).toBe(true);
        expect(user.coins).toBe(125);
        expect(user.currentPoints).toBe(240);
    });
});
