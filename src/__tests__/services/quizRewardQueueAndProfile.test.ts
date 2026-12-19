import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { errorHandler } from '../../middleware/errorHandler';
import adminQuizRoutes from '../../routes/admin/quiz';
import adminWeeklyRewardPoolRoutes from '../../routes/admin/weeklyRewardPool';
import { rollQuizContestProfile } from '../../services/quizContestProfileService';
import {
    cancelPendingQuizSlot,
    claimOldestQueuedSlot,
    confirmPendingQuizSlotAndCreateEvent,
    enqueueManualQuizRewardSlot,
    getQuizQueueAndHistory,
    initiateAdminWeeklyQuizCreation,
    releaseClaimedSlot,
    rerollQuizQueueSlot,
} from '../../services/quizRewardQueueService';
import {
    createWeeklyQuizEventForCurrentWeek,
    distributeWeeklyQuizRewards,
    getQuizWeekRange,
    scheduleThreeMonthQuizSeries,
} from '../../services/quizWeeklyService';
import { pickTopicAndQuestionsForAttempt } from '../../services/quizSessionHelper';
import { getOfflineQuizPackForUser } from '../../services/quizOfflineService';
import { toQuizEventDTO } from '../../services/quizEventLifecycleService';
import { generateUnifiedWeeklyRewards } from '../../services/weeklyRewardPoolService';
import {
    AvatarFrame,
    GachaItem,
    GachaLeaderboard,
    GachaWeeklyEvent,
    MysteryBox,
    Notification,
    QuizAttempt,
    QuizEvent,
    QuizQuestion,
    QuizRewardQueue,
    QuizTopic,
    SystemConfig,
    User,
    UserInventory,
} from '../../models';

interface StoreDoc {
    _id: mongoose.Types.ObjectId;
    [key: string]: unknown;
}

const stores = {
    avatarFrames: [] as StoreDoc[],
    gachaEvents: [] as StoreDoc[],
    mysteryBoxes: [] as StoreDoc[],
    quizAttempts: [] as StoreDoc[],
    quizEvents: [] as StoreDoc[],
    quizQuestions: [] as StoreDoc[],
    quizQueue: [] as StoreDoc[],
    quizTopics: [] as StoreDoc[],
    systemConfigs: [] as StoreDoc[],
    users: [] as StoreDoc[],
};

function matchesQuery(doc: StoreDoc, filter: Record<string, unknown>): boolean {
    for (const [key, cond] of Object.entries(filter)) {
        if (key === '$or' && Array.isArray(cond)) {
            if (!cond.some((sub) => matchesQuery(doc, sub as Record<string, unknown>))) return false;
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
            if ('$exists' in ops) {
                const exists = val !== undefined;
                if (Boolean(ops.$exists) !== exists) return false;
            }
            if ('$ne' in ops) {
                if (ops.$ne === null) {
                    if (val === null || val === undefined) return false;
                } else if (String(val) === String(ops.$ne)) {
                    return false;
                }
            }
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
    if (update.$unset && typeof update.$unset === 'object') {
        for (const k of Object.keys(update.$unset as Record<string, unknown>)) {
            delete doc[k];
        }
    }
    doc.updatedAt = new Date();
}

function sortList<T extends StoreDoc>(items: T[], spec?: Record<string, 1 | -1>): T[] {
    if (!spec) return [...items];
    return [...items].sort((a, b) => {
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
}

function makeChainableList<T extends StoreDoc>(items: T[]) {
    let working = [...items];
    const chain = {
        sort(spec: Record<string, 1 | -1>) {
            working = sortList(working, spec);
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

function attachSave(doc: StoreDoc): StoreDoc {
    doc.save = jest.fn(async () => {
        doc.updatedAt = new Date();
        return doc;
    });
    return doc;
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
    Notification: { create: jest.fn() },
    QuizAttempt: { aggregate: jest.fn(), distinct: jest.fn(), find: jest.fn() },
    QuizEvent: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
    },
    QuizQuestion: { aggregate: jest.fn(), find: jest.fn() },
    QuizRewardQueue: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        findOneAndUpdate: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findOneAndDelete: jest.fn(),
        deleteMany: jest.fn(),
        deleteOne: jest.fn(),
        countDocuments: jest.fn(),
        create: jest.fn(),
    },
    QuizTopic: { find: jest.fn(), findOne: jest.fn() },
    SystemConfig: { findOne: jest.fn(), findOneAndUpdate: jest.fn() },
    User: {
        find: jest.fn(),
        findById: jest.fn(),
        findByIdAndUpdate: jest.fn(),
        findOneAndUpdate: jest.fn(),
        countDocuments: jest.fn(),
        aggregate: jest.fn(),
    },
    UserInventory: { findOne: jest.fn(), findOneAndUpdate: jest.fn() },
    Level: {
        find: jest.fn().mockReturnValue({
            sort: jest.fn().mockReturnValue({ populate: jest.fn().mockResolvedValue([]) }),
        }),
    },
}));

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn(async () => ({ coins: 0, gachaTickets: 0, items: [], levelUps: [] })),
}));

function seedTopicsWithQuestions(topicCounts: number[]): StoreDoc[] {
    const createdTopics: StoreDoc[] = [];
    topicCounts.forEach((qCount, idx) => {
        const topicId = new mongoose.Types.ObjectId();
        const topic: StoreDoc = {
            _id: topicId,
            name: `Chủ đề ${idx + 1}`,
            description: `Mô tả chủ đề ${idx + 1}`,
            colorAccent: '#2563EB',
            iconName: 'quiz',
            isActive: true,
        };
        stores.quizTopics.push(topic);
        createdTopics.push(topic);
        for (let q = 0; q < qCount; q++) {
            stores.quizQuestions.push({
                _id: new mongoose.Types.ObjectId(),
                topic: topicId,
                question: `Câu hỏi ${q + 1} của chủ đề ${idx + 1}?`,
                options: ['A', 'B', 'C', 'D'],
                correctIndex: 0,
                difficulty: 'medium',
            });
        }
    });
    return createdTopics;
}

function makeEventFrame(id: string, rarity: 'common' | 'rare' | 'epic' | 'legend'): StoreDoc {
    return {
        _id: new mongoose.Types.ObjectId(),
        frameId: id,
        name: `Frame ${id}`,
        rarity,
        sourcePool: 'event',
        visualMode: rarity === 'legend' ? 'animated' : 'solid',
        colors: ['#F59E0B'],
        animationType: rarity === 'legend' ? 'spin' : 'none',
        isActive: true,
    };
}

function resetAndWireStores(): void {
    Object.values(stores).forEach((arr) => {
        arr.length = 0;
    });

    stores.mysteryBoxes.push(
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Gỗ', rarity: 'common', isActive: true },
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Lam', rarity: 'rare', isActive: true },
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Sử Thi', rarity: 'epic', isActive: true },
        { _id: new mongoose.Types.ObjectId(), name: 'Rương Huyền Thoại', rarity: 'legendary', isActive: true }
    );
    stores.avatarFrames.push(
        makeEventFrame('ev_l1', 'legend'),
        makeEventFrame('ev_l2', 'legend'),
        makeEventFrame('ev_l3', 'legend'),
        makeEventFrame('ev_l4', 'legend'),
        makeEventFrame('ev_e1', 'epic'),
        makeEventFrame('ev_e2', 'epic'),
        makeEventFrame('ev_e3', 'epic'),
        makeEventFrame('ev_r1', 'rare'),
        makeEventFrame('ev_r2', 'rare'),
        makeEventFrame('ev_c1', 'common')
    );

    (AvatarFrame.find as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        stores.avatarFrames.filter((d) => matchesQuery(d, filter))
    );
    (AvatarFrame.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        stores.avatarFrames.find((d) => matchesQuery(d, filter)) ?? null
    );
    (GachaItem.find as jest.Mock).mockImplementation(() => makeChainableList([]));
    (GachaLeaderboard.find as jest.Mock).mockImplementation(() => makeChainableList([]));
    (MysteryBox.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(stores.mysteryBoxes.filter((d) => matchesQuery(d, filter)))
    );
    (MysteryBox.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        stores.mysteryBoxes.find((d) => matchesQuery(d, filter)) ?? null
    );
    (Notification.create as jest.Mock).mockResolvedValue({});
    (UserInventory.findOne as jest.Mock).mockResolvedValue(null);
    (UserInventory.findOneAndUpdate as jest.Mock).mockResolvedValue({});

    (GachaWeeklyEvent.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(stores.gachaEvents.filter((d) => matchesQuery(d, filter)))
    );
    (GachaWeeklyEvent.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        stores.gachaEvents.find((d) => matchesQuery(d, filter)) ?? null
    );
    (GachaWeeklyEvent.findOneAndUpdate as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: { upsert?: boolean }) => {
            const existing = stores.gachaEvents.find((d) => matchesQuery(d, filter));
            if (existing) {
                applyUpdate(existing, update);
                return existing;
            }
            if (options?.upsert) {
                const doc = attachSave({
                    _id: new mongoose.Types.ObjectId(),
                    isActive: true,
                    isDistributed: false,
                    distributedWinners: [],
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    ...filter,
                    ...((update.$setOnInsert as Record<string, unknown>) ?? {}),
                });
                if (update.$set) applyUpdate(doc, update);
                stores.gachaEvents.push(doc);
                return doc;
            }
            return null;
        }
    );

    (QuizTopic.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(stores.quizTopics.filter((d) => matchesQuery(d, filter)))
    );
    (QuizTopic.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        stores.quizTopics.find((d) => matchesQuery(d, filter)) ?? null
    );

    (QuizQuestion.aggregate as jest.Mock).mockImplementation(async (pipeline: Array<Record<string, unknown>>) => {
        const groupStage = pipeline.find((s) => '$group' in s)?.$group as Record<string, unknown> | undefined;
        if (groupStage && groupStage._id === '$topic') {
            const counts = new Map<string, { _id: mongoose.Types.ObjectId; count: number }>();
            for (const q of stores.quizQuestions) {
                const k = String(q.topic);
                const prev = counts.get(k);
                if (prev) prev.count += 1;
                else counts.set(k, { _id: q.topic as mongoose.Types.ObjectId, count: 1 });
            }
            return Array.from(counts.values());
        }
        const matchStage = pipeline.find((s) => '$match' in s)?.$match as Record<string, unknown> | undefined;
        const sampleStage = pipeline.find((s) => '$sample' in s)?.$sample as { size: number } | undefined;
        let matched = matchStage
            ? stores.quizQuestions.filter((q) => matchesQuery(q, matchStage))
            : [...stores.quizQuestions];
        if (sampleStage) matched = matched.slice(0, sampleStage.size);
        return matched;
    });

    (QuizAttempt.distinct as jest.Mock).mockResolvedValue([]);
    (QuizAttempt.aggregate as jest.Mock).mockImplementation(async (pipeline: Array<Record<string, unknown>>) => {
        const matchStage = pipeline.find((s) => '$match' in s)?.$match as Record<string, unknown> | undefined;
        const groupStage = pipeline.find((s) => '$group' in s)?.$group as Record<string, unknown> | undefined;
        const limitStage = pipeline.find((s) => '$limit' in s)?.$limit as number | undefined;
        const filtered = matchStage
            ? stores.quizAttempts.filter((a) => matchesQuery(a, matchStage))
            : [...stores.quizAttempts];

        // Multi-event grouping for Quiz history legacy fallback
        if (groupStage && typeof groupStage._id === 'object' && groupStage._id !== null) {
            const grouped = new Map<
                string,
                {
                    _id: { quizEvent: mongoose.Types.ObjectId; user: mongoose.Types.ObjectId };
                    totalScore: number;
                    bestStreak: number;
                    lastCompletedAt: Date;
                }
            >();
            for (const a of filtered) {
                const key = `${String(a.quizEvent)}:${String(a.user)}`;
                const ts = (a.completedAt as Date | undefined) ?? (a.updatedAt as Date);
                const prev = grouped.get(key);
                if (!prev) {
                    grouped.set(key, {
                        _id: {
                            quizEvent: a.quizEvent as mongoose.Types.ObjectId,
                            user: a.user as mongoose.Types.ObjectId,
                        },
                        totalScore: Number(a.score ?? 0),
                        bestStreak: Number(a.maxStreak ?? 0),
                        lastCompletedAt: ts,
                    });
                } else {
                    prev.totalScore += Number(a.score ?? 0);
                    prev.bestStreak = Math.max(prev.bestStreak, Number(a.maxStreak ?? 0));
                    if (ts > prev.lastCompletedAt) prev.lastCompletedAt = ts;
                }
            }
            const sorted = Array.from(grouped.values()).sort((a, b) => {
                const evCmp = String(a._id.quizEvent).localeCompare(String(b._id.quizEvent));
                if (evCmp !== 0) return evCmp;
                if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
                if (b.bestStreak !== a.bestStreak) return b.bestStreak - a.bestStreak;
                return a.lastCompletedAt.getTime() - b.lastCompletedAt.getTime();
            });
            return typeof limitStage === 'number' ? sorted.slice(0, limitStage) : sorted;
        }

        // Single-event grouping for distributeWeeklyQuizRewards
        const grouped = new Map<
            string,
            { _id: mongoose.Types.ObjectId; totalScore: number; bestStreak: number; lastCompletedAt: Date }
        >();
        for (const a of filtered) {
            const key = String(a.user);
            const ts = (a.completedAt as Date | undefined) ?? (a.updatedAt as Date);
            const prev = grouped.get(key);
            if (!prev) {
                grouped.set(key, {
                    _id: a.user as mongoose.Types.ObjectId,
                    totalScore: Number(a.score ?? 0),
                    bestStreak: Number(a.maxStreak ?? 0),
                    lastCompletedAt: ts,
                });
            } else {
                prev.totalScore += Number(a.score ?? 0);
                prev.bestStreak = Math.max(prev.bestStreak, Number(a.maxStreak ?? 0));
                if (ts > prev.lastCompletedAt) prev.lastCompletedAt = ts;
            }
        }
        const sorted = Array.from(grouped.values()).sort((a, b) =>
            b.totalScore !== a.totalScore
                ? b.totalScore - a.totalScore
                : b.bestStreak !== a.bestStreak
                ? b.bestStreak - a.bestStreak
                : a.lastCompletedAt.getTime() - b.lastCompletedAt.getTime()
        );
        return typeof limitStage === 'number' ? sorted.slice(0, limitStage) : sorted;
    });

    (QuizEvent.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(stores.quizEvents.filter((d) => matchesQuery(d, filter)))
    );
    (QuizEvent.findOne as jest.Mock).mockImplementation(
        async (
            filter: Record<string, unknown> = {},
            _proj?: unknown,
            options?: { sort?: Record<string, 1 | -1> }
        ) => sortList(stores.quizEvents.filter((d) => matchesQuery(d, filter)), options?.sort)[0] ?? null
    );
    (QuizEvent.findById as jest.Mock).mockImplementation(async (id: unknown) =>
        stores.quizEvents.find((d) => String(d._id) === String(id)) ?? null
    );
    (QuizEvent.updateMany as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
            let modifiedCount = 0;
            for (const ev of stores.quizEvents) {
                if (matchesQuery(ev, filter)) {
                    applyUpdate(ev, update);
                    modifiedCount++;
                }
            }
            return { modifiedCount };
        }
    );
    (QuizEvent.findOneAndUpdate as jest.Mock).mockImplementation(
        async (
            filter: Record<string, unknown>,
            update: Record<string, unknown>,
            options?: { sort?: Record<string, 1 | -1> }
        ) => {
            const target = sortList(stores.quizEvents.filter((d) => matchesQuery(d, filter)), options?.sort)[0];
            if (!target) return null;
            applyUpdate(target, update);
            return target;
        }
    );
    (QuizEvent.create as jest.Mock).mockImplementation(async (payload: Record<string, unknown>) => {
        const doc = attachSave({
            _id: new mongoose.Types.ObjectId(),
            description: '',
            colorBg: '#4F46E5',
            colorIcon: '#FDE047',
            iconName: 'emoji-events',
            rewardPerCorrect: 50,
            maxAttemptsPerUser: 3,
            attemptCooldownHours: 24,
            questionsPerAttempt: 5,
            isWeekly: false,
            isDistributed: false,
            distributedAt: null,
            distributedWinners: [],
            pausedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...payload,
        });
        stores.quizEvents.push(doc);
        return doc;
    });

    (QuizRewardQueue.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(stores.quizQueue.filter((d) => matchesQuery(d, filter)))
    );
    (QuizRewardQueue.findOne as jest.Mock).mockImplementation(
        async (
            filter: Record<string, unknown> = {},
            _proj?: unknown,
            options?: { sort?: Record<string, 1 | -1> }
        ) => sortList(stores.quizQueue.filter((d) => matchesQuery(d, filter)), options?.sort)[0] ?? null
    );
    (QuizRewardQueue.findById as jest.Mock).mockImplementation(async (id: unknown) =>
        stores.quizQueue.find((d) => String(d._id) === String(id)) ?? null
    );
    (QuizRewardQueue.countDocuments as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        stores.quizQueue.filter((d) => matchesQuery(d, filter)).length
    );
    (QuizRewardQueue.create as jest.Mock).mockImplementation(async (payload: Record<string, unknown>) => {
        // Mirror Mongoose PendingQuizEventOptionsSchema default: topicIds defaults to [] when pendingEventOptions is present!
        const rawPendingOpts = payload.pendingEventOptions as Record<string, unknown> | null | undefined;
        const normalizedPendingOpts = rawPendingOpts
            ? { topicIds: [], ...rawPendingOpts }
            : rawPendingOpts ?? null;
        const doc = attachSave({
            _id: new mongoose.Types.ObjectId(),
            status: 'queued',
            pendingProfile: null,
            quizEventId: null,
            quizEventTitle: null,
            consumedAt: null,
            createdAt: new Date(Date.now() + stores.quizQueue.length * 1000),
            updatedAt: new Date(),
            ...payload,
            pendingEventOptions: normalizedPendingOpts,
        });
        stores.quizQueue.push(doc);
        return doc;
    });
    (QuizRewardQueue.findOneAndUpdate as jest.Mock).mockImplementation(
        async (
            filter: Record<string, unknown>,
            update: Record<string, unknown>,
            options?: { sort?: Record<string, 1 | -1> }
        ) => {
            const target = sortList(stores.quizQueue.filter((d) => matchesQuery(d, filter)), options?.sort)[0];
            if (!target) return null;
            applyUpdate(target, update);
            return target;
        }
    );
    (QuizRewardQueue.findByIdAndUpdate as jest.Mock).mockImplementation(
        async (id: unknown, update: Record<string, unknown>) => {
            const target = stores.quizQueue.find((d) => String(d._id) === String(id));
            if (!target) return null;
            applyUpdate(target, update);
            return target;
        }
    );
    (QuizRewardQueue.findOneAndDelete as jest.Mock).mockImplementation(async (filter: Record<string, unknown>) => {
        const idx = stores.quizQueue.findIndex((d) => matchesQuery(d, filter));
        if (idx === -1) return null;
        return stores.quizQueue.splice(idx, 1)[0];
    });
    (QuizRewardQueue.deleteOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown>) => {
        const idx = stores.quizQueue.findIndex((d) => matchesQuery(d, filter));
        if (idx === -1) return { deletedCount: 0 };
        stores.quizQueue.splice(idx, 1);
        return { deletedCount: 1 };
    });
    (QuizRewardQueue.deleteMany as jest.Mock).mockImplementation(async (filter: Record<string, unknown>) => {
        let deletedCount = 0;
        for (let i = stores.quizQueue.length - 1; i >= 0; i--) {
            if (matchesQuery(stores.quizQueue[i], filter)) {
                stores.quizQueue.splice(i, 1);
                deletedCount++;
            }
        }
        return { deletedCount };
    });

    (SystemConfig.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        stores.systemConfigs.find((d) => matchesQuery(d, filter)) ?? null
    );
    (SystemConfig.findOneAndUpdate as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: { upsert?: boolean }) => {
            const existing = stores.systemConfigs.find((d) => matchesQuery(d, filter));
            if (existing) {
                applyUpdate(existing, update);
                return existing;
            }
            if (options?.upsert) {
                const doc: StoreDoc = {
                    _id: new mongoose.Types.ObjectId(),
                    key: String(filter.key ?? ''),
                    value: '',
                    createdAt: new Date(),
                    updatedAt: new Date(),
                };
                applyUpdate(doc, update);
                stores.systemConfigs.push(doc);
                return doc;
            }
            return null;
        }
    );

    (User.countDocuments as jest.Mock).mockResolvedValue(10);
    (User.aggregate as jest.Mock).mockResolvedValue([]);
    (User.find as jest.Mock).mockImplementation((filter: Record<string, unknown> = {}) =>
        makeChainableList(stores.users.filter((d) => matchesQuery(d, filter)))
    );
    (User.findById as jest.Mock).mockImplementation(async (id: unknown) =>
        stores.users.find((d) => String(d._id) === String(id)) ?? null
    );
    (User.findOneAndUpdate as jest.Mock).mockImplementation(async (filter: Record<string, unknown>) =>
        stores.users.find((d) => String(d._id) === String(filter._id)) ?? null
    );
    (User.findByIdAndUpdate as jest.Mock).mockResolvedValue({});
}

describe('V3.4 Task 4: Quiz 3-Slot Reward Queue, Contest Profile Randomizer, Jump-to-Confirm & Winner History', () => {
    const monday = new Date('2026-12-21T03:00:00+07:00'); // weekStart = 2026-12-21

    beforeEach(() => {
        jest.clearAllMocks();
        resetAndWireStores();
    });

    it('1. rollQuizContestProfile selects valid questionsPerAttempt, rewardPerCorrect, clamped topic count [1,3,5,7,9], and preserves explicit overrides', async () => {
        // 6 eligible active topics (each with 12 questions) -> allowed topic count modes = [1, 3, 5, 6]
        const topics = seedTopicsWithQuestions([12, 12, 12, 12, 12, 12]);
        const seenCounts = new Set<number>();

        for (let i = 0; i < 40; i++) {
            const p = await rollQuizContestProfile(undefined, () => (i * 0.173) % 1);
            expect([5, 6, 8, 10, 12]).toContain(p.questionsPerAttempt);
            expect([40, 50, 60, 70, 80, 90, 100]).toContain(p.rewardPerCorrect);
            expect([1, 3, 5, 6]).toContain(p.topicIds.length);
            expect(p.topicNames).toHaveLength(p.topicIds.length);
            expect(new Set(p.topicIds).size).toBe(p.topicIds.length);
            seenCounts.add(p.topicIds.length);
        }
        expect(seenCounts.size).toBeGreaterThanOrEqual(3);

        // Explicit overrides take precedence; empty topicIds: [] is NOT treated as an explicit override
        const overridden = await rollQuizContestProfile({
            questionsPerAttempt: 9,
            rewardPerCorrect: 75,
            topicIds: [String(topics[0]._id), String(topics[2]._id)],
        });
        expect(overridden.questionsPerAttempt).toBe(9);
        expect(overridden.rewardPerCorrect).toBe(75);
        expect(overridden.topicIds).toEqual([String(topics[0]._id), String(topics[2]._id)]);
        expect(overridden.topicNames).toEqual(['Chủ đề 1', 'Chủ đề 3']);

        const ignoredEmptyTopics = await rollQuizContestProfile({ topicIds: [] });
        expect(ignoredEmptyTopics.topicIds.length).toBeGreaterThan(0);

        // Small bank fallback (max 3 questions across topics) -> falls back to 3
        stores.quizTopics.length = 0;
        stores.quizQuestions.length = 0;
        seedTopicsWithQuestions([3, 2]);
        const smallBank = await rollQuizContestProfile();
        expect(smallBank.questionsPerAttempt).toBe(3);
        expect(smallBank.topicIds).toHaveLength(1);
    });

    it('2. Review Focus #5: pickTopicAndQuestionsForAttempt & getOfflineQuizPackForUser strictly respect event.topicIds and fall back gracefully if deactivated', async () => {
        const topics = seedTopicsWithQuestions([8, 8, 8]);
        const userId = new mongoose.Types.ObjectId().toString();
        const range = getQuizWeekRange(monday);

        const singleTopicEvent = await QuizEvent.create({
            title: 'Chuyên đề 1 chủ đề',
            startTime: range.startTime,
            endTime: range.endTime,
            status: 'active',
            questionsPerAttempt: 5,
            rewardPerCorrect: 60,
            topicIds: [topics[1]._id],
        });

        // 1-topic contest MUST always pick topics[1]
        for (let i = 0; i < 8; i++) {
            const picked = await pickTopicAndQuestionsForAttempt(userId, singleTopicEvent);
            expect(String(picked.topic._id)).toBe(String(topics[1]._id));
            expect(picked.selectedQuestions).toHaveLength(5);
        }

        // Offline quiz pack MUST strictly return only topics[1]
        const offlineSingle = await getOfflineQuizPackForUser(userId, monday);
        expect(offlineSingle.hasActiveEvent).toBe(true);
        expect(offlineSingle.bundles).toHaveLength(1);
        expect(offlineSingle.bundles[0].topic._id).toBe(String(topics[1]._id));

        // Deactivate topics[1] -> graceful fallback to remaining eligible active topics (0 & 2)
        topics[1].isActive = false;
        const fallbackPicked = await pickTopicAndQuestionsForAttempt(userId, singleTopicEvent);
        expect([String(topics[0]._id), String(topics[2]._id)]).toContain(String(fallbackPicked.topic._id));

        const offlineFallback = await getOfflineQuizPackForUser(userId, monday);
        expect(offlineFallback.bundles.length).toBeGreaterThanOrEqual(1);
        expect(offlineFallback.bundles.every((b) => b.topic._id !== String(topics[1]._id))).toBe(true);
    });

    it('3. initiateAdminWeeklyQuizCreation consumes oldest queued slot FIFO, links quizEventId, and creates QuizEvent with exact rewards & profile', async () => {
        seedTopicsWithQuestions([12, 12, 12, 12, 12]);
        const rA = await generateUnifiedWeeklyRewards();
        const rB = await generateUnifiedWeeklyRewards();
        const slotA = await QuizRewardQueue.create({
            status: 'queued',
            source: 'auto_weekly',
            weeklyRewards: rA,
            createdAt: new Date('2026-12-14T00:00:00Z'),
        });
        const slotB = await QuizRewardQueue.create({
            status: 'queued',
            source: 'manual_queue',
            weeklyRewards: rB,
            createdAt: new Date('2026-12-15T00:00:00Z'),
        });

        const res = await initiateAdminWeeklyQuizCreation(undefined, monday);
        expect(res.created).toBe(true);
        if (!res.created) return;

        expect(res.consumedSlotId).toBe(String(slotA._id));
        expect(res.event.isWeekly).toBe(true);
        expect(res.event.weekStart).toBe('2026-12-21');
        expect(res.event.weeklyRewards?.top1.coins).toBe(rA.top1.coins);
        expect(res.event.weeklyRewards?.top1.box.name).toBe(rA.top1.box.name);
        expect(res.event.topicIds && res.event.topicIds.length).toBeGreaterThan(0);

        const updatedA = stores.quizQueue.find((q) => String(q._id) === String(slotA._id));
        const updatedB = stores.quizQueue.find((q) => String(q._id) === String(slotB._id));
        expect(updatedA?.status).toBe('consumed');
        expect(String(updatedA?.quizEventId)).toBe(String(res.event._id));
        expect(updatedA?.quizEventTitle).toBe(res.event.title);
        expect(updatedB?.status).toBe('queued');
    });

    it('4. Empty-queue jump-to-confirm: creates pending_confirm without QuizEvent, rerolls rewards+profile (without empty topicIds shadowing!), confirms into QuizEvent, and supports cancel', async () => {
        seedTopicsWithQuestions([12, 12, 12, 12, 12]);

        const first = await initiateAdminWeeklyQuizCreation({ title: 'Tuần Đỉnh Cao' }, monday);
        expect(first.created).toBe(false);
        expect(stores.quizEvents).toHaveLength(0);
        if (first.created) return;

        expect(first.requiresConfirmation).toBe(true);
        expect(first.pendingSlot.status).toBe('pending_confirm');
        expect(first.pendingSlot.pendingProfile).toBeTruthy();
        expect(first.pendingSlot.pendingProfile!.topicIds.length).toBeGreaterThan(0);

        // Second fast-create replaces stale pending_confirm rather than duplicating
        const second = await initiateAdminWeeklyQuizCreation({ title: 'Tuần Mới' }, monday);
        expect(second.created).toBe(false);
        expect(stores.quizQueue.filter((q) => q.status === 'pending_confirm')).toHaveLength(1);
        if (second.created) return;

        // Reroll pending_confirm updates rewards AND pendingProfile (empty pendingEventOptions.topicIds=[] must NOT wipe topicIds!)
        const rerolled = await rerollQuizQueueSlot(second.pendingSlot._id);
        expect(rerolled.status).toBe('pending_confirm');
        expect(rerolled.pendingProfile).toBeTruthy();
        expect(rerolled.pendingProfile!.topicIds.length).toBeGreaterThan(0);

        // Confirm creates QuizEvent with exact rewards + pendingProfile and marks slot consumed
        const confirmed = await confirmPendingQuizSlotAndCreateEvent(rerolled._id, monday);
        expect(confirmed.event.title).toBe('Tuần Mới');
        expect(confirmed.event.weeklyRewards?.top1.coins).toBe(rerolled.weeklyRewards.top1.coins);
        expect(confirmed.event.questionsPerAttempt).toBe(rerolled.pendingProfile!.questionsPerAttempt);
        expect(confirmed.event.rewardPerCorrect).toBe(rerolled.pendingProfile!.rewardPerCorrect);
        expect(confirmed.event.topicIds?.map((id) => String(id))).toEqual(rerolled.pendingProfile!.topicIds);
        expect(confirmed.slot.status).toBe('consumed');
        expect(confirmed.slot.quizEventId).toBe(String(confirmed.event._id));

        // Reroll or cancel on consumed slot throws 409; missing throws 404
        await expect(rerollQuizQueueSlot(confirmed.slot._id)).rejects.toMatchObject({ statusCode: 409 });
        await expect(cancelPendingQuizSlot(confirmed.slot._id)).rejects.toMatchObject({ statusCode: 409 });
        await expect(cancelPendingQuizSlot(new mongoose.Types.ObjectId().toString())).rejects.toMatchObject({
            statusCode: 404,
        });

        // Cancel deletes pending_confirm without creating QuizEvent
        stores.quizEvents.length = 0;
        const third = await initiateAdminWeeklyQuizCreation(undefined, monday);
        expect(third.created).toBe(false);
        if (third.created) return;
        await cancelPendingQuizSlot(third.pendingSlot._id);
        expect(stores.quizQueue.filter((q) => q.status === 'pending_confirm')).toHaveLength(0);
        expect(stores.quizEvents).toHaveLength(0);
    });

    it('5. Precondition guard throws 409 BEFORE consuming queued slot or creating pending_confirm', async () => {
        seedTopicsWithQuestions([10, 10, 10]);
        const range = getQuizWeekRange(monday);
        await QuizEvent.create({
            title: 'Already Exists This Week',
            startTime: range.startTime,
            endTime: range.endTime,
            status: 'paused',
            isWeekly: true,
            weekStart: range.weekStart,
            weekEnd: range.weekEnd,
        });

        await expect(initiateAdminWeeklyQuizCreation(undefined, monday)).rejects.toMatchObject({
            statusCode: 409,
            code: 'QUIZ_WEEKLY_ALREADY_EXISTS',
        });
        expect(stores.quizQueue).toHaveLength(0);

        // Active non-weekly conflict guard also refuses before touching queue
        stores.quizEvents.length = 0;
        await QuizEvent.create({
            title: 'Active Special Event',
            startTime: new Date(monday.getTime() - 3600_000),
            endTime: new Date(monday.getTime() + 3600_000),
            status: 'active',
            isWeekly: false,
        });
        const queued = await enqueueManualQuizRewardSlot();
        await expect(initiateAdminWeeklyQuizCreation(undefined, monday)).rejects.toMatchObject({
            statusCode: 409,
            code: 'QUIZ_ACTIVE_EVENT_CONFLICT',
        });
        expect(stores.quizQueue.find((q) => String(q._id) === queued._id)?.status).toBe('queued');
    });

    it('6. Review Focus #3: releaseClaimedSlot rolls claimed slot back to queued if QuizEvent.create rejects', async () => {
        seedTopicsWithQuestions([10, 10, 10]);
        const queued = await enqueueManualQuizRewardSlot();

        // Direct claim + release check
        const directClaim = await claimOldestQueuedSlot();
        expect(directClaim?.status).toBe('consumed');
        await releaseClaimedSlot(String(directClaim!._id));
        expect(stores.quizQueue.find((q) => String(q._id) === queued._id)?.status).toBe('queued');

        // Failure during initiateAdminWeeklyQuizCreation rolls slot back to queued
        (QuizEvent.create as jest.Mock).mockRejectedValueOnce(new Error('DB write failure'));
        await expect(initiateAdminWeeklyQuizCreation(undefined, monday)).rejects.toThrow('DB write failure');
        const afterRollback = stores.quizQueue.find((q) => String(q._id) === queued._id);
        expect(afterRollback?.status).toBe('queued');
        expect(afterRollback?.consumedAt).toBeUndefined();
        expect(afterRollback?.quizEventId).toBeUndefined();

        // Failure during createWeeklyQuizEventForCurrentWeek also rolls slot back
        (QuizEvent.create as jest.Mock).mockRejectedValueOnce(
            Object.assign(new Error('E11000 duplicate'), { code: 11000 })
        );
        await expect(createWeeklyQuizEventForCurrentWeek(monday, true)).rejects.toMatchObject({
            statusCode: 409,
            code: 'QUIZ_WEEKLY_ALREADY_EXISTS',
        });
        expect(stores.quizQueue.find((q) => String(q._id) === queued._id)?.status).toBe('queued');
    });

    it('7. Max 3 queue cap throws 409 QUIZ_QUEUE_FULL on 4th manual enqueue & scheduleThreeMonthQuizSeries consumes queued slots FIFO first', async () => {
        seedTopicsWithQuestions([12, 12, 12, 12, 12]);
        const s1 = await enqueueManualQuizRewardSlot();
        const s2 = await enqueueManualQuizRewardSlot();
        await enqueueManualQuizRewardSlot();

        await expect(enqueueManualQuizRewardSlot()).rejects.toMatchObject({
            statusCode: 409,
            code: 'QUIZ_QUEUE_FULL',
        });

        // Remove 3rd slot so 2 queued slots remain, then run 12-week scheduler
        stores.quizQueue.pop();
        const result = await scheduleThreeMonthQuizSeries({ startDate: monday }, monday);
        expect(result.createdCount).toBe(12);
        expect(result.events[0].weeklyRewards?.top1.coins).toBe(s1.weeklyRewards.top1.coins);
        expect(result.events[1].weeklyRewards?.top1.coins).toBe(s2.weeklyRewards.top1.coins);
        expect(stores.quizQueue.filter((q) => q.status === 'queued')).toHaveLength(0);
        expect(stores.quizQueue.filter((q) => q.status === 'consumed')).toHaveLength(2);
        expect(String(stores.quizQueue[0].quizEventId)).toBe(String(result.events[0]._id));
        expect(String(stores.quizQueue[1].quizEventId)).toBe(String(result.events[1]._id));
        expect(result.events.every((ev) => Array.isArray(ev.topicIds) && ev.topicIds.length > 0)).toBe(true);
    });

    it('8. distributeWeeklyQuizRewards persists distributedWinners & getQuizQueueAndHistory returns persisted + legacy fallback winners and topicNames', async () => {
        const topics = seedTopicsWithQuestions([10, 10, 10]);
        const u1 = attachSave({
            _id: new mongoose.Types.ObjectId(),
            username: 'quiz_legend',
            coins: 0,
            currentPoints: 0,
            totalPointsEarned: 0,
            gachaTickets: 0,
        });
        const uLegacy = attachSave({
            _id: new mongoose.Types.ObjectId(),
            username: 'old_champ',
            coins: 0,
            currentPoints: 0,
            totalPointsEarned: 0,
            gachaTickets: 0,
        });
        stores.users.push(u1, uLegacy);

        const rewards = await generateUnifiedWeeklyRewards();
        // Legacy distributed contest (no distributedWinners persisted)
        const legacyEv = await QuizEvent.create({
            title: 'Legacy Quiz Week',
            startTime: new Date('2026-12-07T00:00:00+07:00'),
            endTime: new Date('2026-12-13T23:59:59+07:00'),
            status: 'completed',
            isWeekly: true,
            weekStart: '2026-12-07',
            weekEnd: '2026-12-13',
            weeklyRewards: rewards,
            topicIds: [topics[0]._id],
            isDistributed: true,
            distributedAt: new Date('2026-12-13T17:00:00Z'),
            distributedWinners: [],
        });
        stores.quizAttempts.push({
            _id: new mongoose.Types.ObjectId(),
            user: uLegacy._id,
            quizEvent: legacyEv._id,
            status: 'completed',
            score: 520,
            maxStreak: 5,
            completedAt: new Date('2026-12-12T10:00:00Z'),
            updatedAt: new Date('2026-12-12T10:00:00Z'),
        });

        // Newly distributed contest via distributeWeeklyQuizRewards
        const recentEv = await QuizEvent.create({
            title: 'Recent Quiz Week',
            startTime: new Date('2026-12-14T00:00:00+07:00'),
            endTime: new Date('2026-12-20T23:59:59+07:00'),
            status: 'active',
            isWeekly: true,
            weekStart: '2026-12-14',
            weekEnd: '2026-12-20',
            weeklyRewards: rewards,
            topicIds: [topics[0]._id, topics[1]._id, topics[2]._id],
            isDistributed: false,
        });
        stores.quizAttempts.push({
            _id: new mongoose.Types.ObjectId(),
            user: u1._id,
            quizEvent: recentEv._id,
            status: 'completed',
            score: 790,
            maxStreak: 6,
            completedAt: new Date('2026-12-19T09:00:00Z'),
            updatedAt: new Date('2026-12-19T09:00:00Z'),
        });

        await distributeWeeklyQuizRewards(String(recentEv._id), monday);
        const persisted = stores.quizEvents.find((e) => String(e._id) === String(recentEv._id));
        expect(persisted?.distributedWinners).toEqual([
            expect.objectContaining({ rank: 1, username: 'quiz_legend', score: 790 }),
        ]);

        const dto = toQuizEventDTO(persisted as unknown as Parameters<typeof toQuizEventDTO>[0]);
        expect(dto.topicIds).toEqual([String(topics[0]._id), String(topics[1]._id), String(topics[2]._id)]);
        expect(dto.distributedWinners).toEqual([
            { rank: 1, userId: String(u1._id), username: 'quiz_legend', score: 790 },
        ]);

        const payload = await getQuizQueueAndHistory(20, monday);
        expect(payload.maxQueueSize).toBe(3);
        // Monday rotation top-up adds 1 queued slot
        expect(payload.queuedSlots.length).toBeGreaterThanOrEqual(1);
        expect(payload.history.map((h) => h.title)).toEqual(['Recent Quiz Week', 'Legacy Quiz Week']);
        expect(payload.history[0].topicNames).toEqual(['Chủ đề 1', 'Chủ đề 2', 'Chủ đề 3']);
        expect(payload.history[0].winners).toEqual([
            { rank: 1, userId: String(u1._id), username: 'quiz_legend', score: 790 },
        ]);
        expect(payload.history[1].topicNames).toEqual(['Chủ đề 1']);
        expect(payload.history[1].winners).toEqual([
            { rank: 1, userId: String(uLegacy._id), username: 'old_champ', score: 520 },
        ]);
    });

    it('9. Express routes: POST /api/admin/quiz/events/weekly (202 vs 201) & /api/admin/weekly-reward-pool/quiz/* endpoints', async () => {
        seedTopicsWithQuestions([10, 10, 10]);
        const app = express();
        app.use(express.json());
        app.use('/api/admin', adminQuizRoutes);
        app.use('/api/admin/weekly-reward-pool', adminWeeklyRewardPoolRoutes);
        app.use(errorHandler);

        // Empty queue -> 202 requiresConfirmation
        const fastEmpty = await request(app).post('/api/admin/quiz/events/weekly').send({});
        expect(fastEmpty.status).toBe(202);
        expect(fastEmpty.body.requiresConfirmation).toBe(true);
        expect(fastEmpty.body.pendingSlot.status).toBe('pending_confirm');
        const pendingId = fastEmpty.body.pendingSlot._id as string;

        // GET /quiz/schedule shows pendingSlot + auto-topped-up queued slot
        const schedRes = await request(app).get('/api/admin/weekly-reward-pool/quiz/schedule?limit=10');
        expect(schedRes.status).toBe(200);
        expect(schedRes.body.maxQueueSize).toBe(3);
        expect(schedRes.body.pendingSlot._id).toBe(pendingId);

        // Reroll pending slot (200) and invalid slotId (400)
        const rerollBad = await request(app).post('/api/admin/weekly-reward-pool/quiz/slots/bad-id/reroll').send({});
        expect(rerollBad.status).toBe(400);
        const rerollOk = await request(app)
            .post(`/api/admin/weekly-reward-pool/quiz/slots/${pendingId}/reroll`)
            .send({});
        expect(rerollOk.status).toBe(200);
        expect(rerollOk.body.slot._id).toBe(pendingId);

        // Cancel pending slot (200)
        const cancelRes = await request(app).delete(`/api/admin/weekly-reward-pool/quiz/slots/${pendingId}`);
        expect(cancelRes.status).toBe(200);
        expect(cancelRes.body.success).toBe(true);

        // Manual enqueue up to 3 (201) and 4th returns 409
        stores.quizQueue.length = 0;
        const q1 = await request(app).post('/api/admin/weekly-reward-pool/quiz/queue').send({});
        const q2 = await request(app).post('/api/admin/weekly-reward-pool/quiz/queue').send({});
        const q3 = await request(app).post('/api/admin/weekly-reward-pool/quiz/queue').send({});
        const q4 = await request(app).post('/api/admin/weekly-reward-pool/quiz/queue').send({});
        expect([q1.status, q2.status, q3.status, q4.status]).toEqual([201, 201, 201, 409]);

        // Now queue is non-empty -> POST /api/admin/quiz/events/weekly returns 201 and consumes q1
        const fastCreated = await request(app).post('/api/admin/quiz/events/weekly').send({});
        expect(fastCreated.status).toBe(201);
        expect(fastCreated.body.event).toBeDefined();
        expect(fastCreated.body.consumedSlotId).toBe(q1.body.slot._id);

        // Clear events + queue, trigger 202 via /create-weekly alias, then confirm via POST /quiz/slots/:id/confirm (201)
        stores.quizEvents.length = 0;
        stores.quizQueue.length = 0;
        const fastAlias = await request(app).post('/api/admin/quiz/events/create-weekly').send({});
        expect(fastAlias.status).toBe(202);
        const confirmRes = await request(app)
            .post(`/api/admin/weekly-reward-pool/quiz/slots/${fastAlias.body.pendingSlot._id}/confirm`)
            .send({});
        expect(confirmRes.status).toBe(201);
        expect(confirmRes.body.event).toBeDefined();
        expect(confirmRes.body.slot.status).toBe('consumed');
    });

    it('10. getOfflineQuizPackForUser skips active under-populated configured topics (no premature limit(3)) and falls back to active topics when none meet sampleSize', async () => {
        const userId = new mongoose.Types.ObjectId().toString();
        const range = getQuizWeekRange(monday);
        // Topics 0, 1, 2 are active with < 5 questions; Topic 3 is active with 6 questions; Topic 4 is active with 7 questions (unconfigured)
        const topics = seedTopicsWithQuestions([2, 0, 3, 6, 7]);

        // Case A: 4 configured topics where first 3 are under-populated (< 5) and 4th has 6 -> must NOT drop 4th via premature limit(3)
        await QuizEvent.create({
            title: 'Mixed Configured Offline Contest',
            startTime: range.startTime,
            endTime: range.endTime,
            status: 'active',
            questionsPerAttempt: 5,
            rewardPerCorrect: 50,
            topicIds: [topics[0]._id, topics[1]._id, topics[2]._id, topics[3]._id],
        });

        const packA = await getOfflineQuizPackForUser(userId, monday);
        expect(packA.hasActiveEvent).toBe(true);
        expect(packA.bundles).toHaveLength(1);
        expect(packA.bundles[0].topic._id).toBe(String(topics[3]._id));
        expect(packA.bundles[0].questions).toHaveLength(5);

        // Case B: Only under-populated active topic(s) configured -> falls back cleanly to active topics with sufficient questions
        stores.quizEvents.length = 0;
        await QuizEvent.create({
            title: 'Under-Populated Configured Offline Contest',
            startTime: range.startTime,
            endTime: range.endTime,
            status: 'active',
            questionsPerAttempt: 5,
            rewardPerCorrect: 50,
            topicIds: [topics[0]._id, topics[1]._id],
        });

        const packB = await getOfflineQuizPackForUser(userId, monday);
        expect(packB.hasActiveEvent).toBe(true);
        expect(packB.bundles.length).toBeGreaterThanOrEqual(1);
        expect(packB.bundles.some((b) => b.topic._id === String(topics[3]._id) || b.topic._id === String(topics[4]._id))).toBe(true);
        expect(packB.bundles.every((b) => b.questions.length >= 5)).toBe(true);
    });

    it('11. Non-fatal linkClaimedSlotToEvent DB failure after QuizEvent.create succeeds NEVER rolls consumed slot back to queued or pending_confirm', async () => {
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        seedTopicsWithQuestions([10, 10, 10]);

        // Case A: initiateAdminWeeklyQuizCreation with a queued slot -> link fails transiently after QuizEvent.create
        const queued = await enqueueManualQuizRewardSlot();
        (QuizRewardQueue.findByIdAndUpdate as jest.Mock).mockRejectedValueOnce(new Error('Transient link failure'));

        const fastRes = await initiateAdminWeeklyQuizCreation(undefined, monday);
        expect(fastRes.created).toBe(true);
        expect(stores.quizEvents).toHaveLength(1);
        expect(stores.quizQueue.find((q) => String(q._id) === queued._id)?.status).toBe('consumed');

        // Case B: confirmPendingQuizSlotAndCreateEvent -> link fails transiently after QuizEvent.create
        stores.quizEvents.length = 0;
        stores.quizQueue.length = 0;
        const pendingRes = await initiateAdminWeeklyQuizCreation(undefined, monday);
        expect(pendingRes.created).toBe(false);
        if (pendingRes.created) return;

        (QuizRewardQueue.findByIdAndUpdate as jest.Mock).mockRejectedValueOnce(new Error('Transient confirm link failure'));
        const confirmed = await confirmPendingQuizSlotAndCreateEvent(pendingRes.pendingSlot._id, monday);
        expect(confirmed.event).toBeDefined();
        expect(confirmed.slot.status).toBe('consumed');
        expect(stores.quizQueue.find((q) => String(q._id) === pendingRes.pendingSlot._id)?.status).toBe('consumed');

        // Case C: createWeeklyQuizEventForCurrentWeek -> link fails transiently after QuizEvent.create
        stores.quizEvents.length = 0;
        stores.quizQueue.length = 0;
        const queued2 = await enqueueManualQuizRewardSlot();
        (QuizRewardQueue.findByIdAndUpdate as jest.Mock).mockRejectedValueOnce(new Error('Transient weekly link failure'));

        const createdWeekly = await createWeeklyQuizEventForCurrentWeek(monday, true);
        expect(createdWeekly).toBeDefined();
        expect(stores.quizQueue.find((q) => String(q._id) === queued2._id)?.status).toBe('consumed');

        expect(warnSpy).toHaveBeenCalled();
        warnSpy.mockRestore();
    });
});
