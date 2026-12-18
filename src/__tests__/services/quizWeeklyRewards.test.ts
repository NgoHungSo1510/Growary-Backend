import mongoose from 'mongoose';
import {
    generateQuizWeeklyRewards,
    createWeeklyQuizEventForCurrentWeek,
    distributeWeeklyQuizRewards,
    settlePendingWeeklyQuizEvents,
    getQuizWeekRange,
} from '../../services/quizWeeklyService';
import { triggerWeeklyQuizMaintenance } from '../../services/quizEventLifecycleService';
import { QuizEvent, QuizAttempt, User, UserInventory, MysteryBox, Notification, SystemConfig } from '../../models';
import { processLevelUp } from '../../services/levelService';

interface InMemoryEvent {
    _id: mongoose.Types.ObjectId;
    title: string;
    description: string;
    startTime: Date;
    endTime: Date;
    status: 'upcoming' | 'active' | 'paused' | 'completed';
    colorBg: string;
    colorIcon: string;
    iconName: string;
    rewardPerCorrect: number;
    maxAttemptsPerUser: number;
    attemptCooldownHours: number;
    questionsPerAttempt: number;
    isWeekly?: boolean;
    weekStart?: string;
    weekEnd?: string;
    weeklyRewards?: Record<string, unknown>;
    isDistributed?: boolean;
    distributedAt?: Date | null;
    pausedAt?: Date | null;
    pausedBy?: mongoose.Types.ObjectId | null;
}

interface InMemoryUser {
    _id: mongoose.Types.ObjectId;
    username: string;
    coins: number;
    xp: number;
    level: number;
    currentPoints: number;
    totalPointsEarned: number;
    gachaTickets: number;
    save: jest.Mock;
}

interface InMemoryInventory {
    user: mongoose.Types.ObjectId;
    items: Array<{
        itemType: 'mystery_box' | 'special_item';
        mysteryBox?: mongoose.Types.ObjectId;
        specialItem?: mongoose.Types.ObjectId;
        rewardForm?: 'full' | 'fragment';
        quantity: number;
        lastUpdated: Date;
    }>;
}

interface InMemoryAttempt {
    _id: mongoose.Types.ObjectId;
    user: mongoose.Types.ObjectId;
    quizEvent: mongoose.Types.ObjectId;
    status: 'in_progress' | 'completed' | 'abandoned';
    score: number;
    maxStreak: number;
    completedAt?: Date;
    updatedAt: Date;
}

const eventStore: InMemoryEvent[] = [];
const userStore: InMemoryUser[] = [];
const inventoryStore: InMemoryInventory[] = [];
const attemptStore: InMemoryAttempt[] = [];
const notificationStore: Array<Record<string, unknown>> = [];
const boxStore: Array<{ _id: mongoose.Types.ObjectId; name: string; rarity: string; isActive: boolean }> = [];
const configStore = new Map<string, string>();

function matchesEventFilter(ev: InMemoryEvent, filter: Record<string, unknown>): boolean {
    for (const [key, cond] of Object.entries(filter)) {
        const val = (ev as unknown as Record<string, unknown>)[key];
        if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof mongoose.Types.ObjectId)) {
            const ops = cond as Record<string, unknown>;
            if ('$lte' in ops && !((val as Date) <= (ops.$lte as Date))) return false;
            if ('$gt' in ops && !((val as Date) > (ops.$gt as Date))) return false;
            if ('$ne' in ops && val === ops.$ne) return false;
            if ('$in' in ops && !(ops.$in as unknown[]).includes(val)) return false;
        } else if (String(val) !== String(cond)) {
            return false;
        }
    }
    return true;
}

function applyEventUpdate(ev: InMemoryEvent, update: Record<string, unknown>): void {
    const setObj = (update.$set as Record<string, unknown> | undefined) ?? update;
    for (const [key, val] of Object.entries(setObj)) {
        if (!key.startsWith('$')) (ev as unknown as Record<string, unknown>)[key] = val;
    }
}

jest.mock('../../models', () => ({
    QuizEvent: {
        find: jest.fn(),
        findOne: jest.fn(),
        findById: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
    },
    QuizAttempt: { aggregate: jest.fn() },
    User: { find: jest.fn(), findById: jest.fn() },
    UserInventory: { findOneAndUpdate: jest.fn() },
    MysteryBox: { find: jest.fn(), findOne: jest.fn() },
    Notification: { create: jest.fn() },
    SystemConfig: { findOne: jest.fn(), findOneAndUpdate: jest.fn() },
}));

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn(async (user: InMemoryUser, addedXp: number) => {
        user.xp += addedXp;
        return { coins: 0, gachaTickets: 0, items: [], levelUps: [] };
    }),
}));

function wireStatefulMocks(): void {
    (SystemConfig.findOne as jest.Mock).mockImplementation(async ({ key }: { key: string }) => {
        const val = configStore.get(key);
        return val !== undefined ? { key, value: val } : null;
    });
    (SystemConfig.findOneAndUpdate as jest.Mock).mockImplementation(
        async ({ key }: { key: string }, update: { value: string }) => {
            configStore.set(key, update.value);
            return { key, value: update.value };
        }
    );

    (MysteryBox.find as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        boxStore.filter((b) => {
            if (filter.isActive !== undefined && b.isActive !== filter.isActive) return false;
            const rc = filter.rarity;
            if (typeof rc === 'string') return b.rarity === rc;
            if (rc && typeof rc === 'object' && '$in' in rc) return (rc as { $in: string[] }).$in.includes(b.rarity);
            return true;
        })
    );
    (MysteryBox.findOne as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        boxStore.find(
            (b) =>
                (filter.isActive === undefined || b.isActive === filter.isActive) &&
                (!filter.rarity || b.rarity === filter.rarity)
        ) ?? null
    );

    const sortEvents = (list: InMemoryEvent[], sort?: { startTime?: number; endTime?: number }): InMemoryEvent[] => {
        if (sort?.endTime) list.sort((a, b) => (b.endTime.getTime() - a.endTime.getTime()) * (sort.endTime === -1 ? 1 : -1));
        else if (sort?.startTime) list.sort((a, b) => (b.startTime.getTime() - a.startTime.getTime()) * (sort.startTime === -1 ? 1 : -1));
        return list;
    };

    (QuizEvent.find as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        eventStore.filter((ev) => matchesEventFilter(ev, filter))
    );
    (QuizEvent.findOne as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown> = {}, _proj?: unknown, options?: { sort?: { startTime?: number; endTime?: number } }) =>
            sortEvents(eventStore.filter((ev) => matchesEventFilter(ev, filter)), options?.sort)[0] ?? null
    );
    (QuizEvent.findById as jest.Mock).mockImplementation(async (id: string) =>
        eventStore.find((ev) => ev._id.toString() === id.toString()) ?? null
    );
    (QuizEvent.updateMany as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
            let modifiedCount = 0;
            for (const ev of eventStore) {
                if (matchesEventFilter(ev, filter)) {
                    applyEventUpdate(ev, update);
                    modifiedCount++;
                }
            }
            return { modifiedCount };
        }
    );
    (QuizEvent.findOneAndUpdate as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: { sort?: { startTime?: number; endTime?: number } }) => {
            const target = sortEvents(eventStore.filter((ev) => matchesEventFilter(ev, filter)), options?.sort)[0];
            if (!target) return null;
            applyEventUpdate(target, update);
            return target;
        }
    );
    (QuizEvent.create as jest.Mock).mockImplementation(async (doc: Record<string, unknown>) => {
        const created: InMemoryEvent = {
            _id: new mongoose.Types.ObjectId(),
            title: String(doc.title ?? 'Weekly Quiz'),
            description: String(doc.description ?? ''),
            startTime: doc.startTime as Date,
            endTime: doc.endTime as Date,
            status: (doc.status as InMemoryEvent['status']) ?? 'active',
            colorBg: String(doc.colorBg ?? '#4F46E5'),
            colorIcon: String(doc.colorIcon ?? '#FDE047'),
            iconName: String(doc.iconName ?? 'emoji-events'),
            rewardPerCorrect: Number(doc.rewardPerCorrect ?? 50),
            maxAttemptsPerUser: Number(doc.maxAttemptsPerUser ?? 3),
            attemptCooldownHours: Number(doc.attemptCooldownHours ?? 24),
            questionsPerAttempt: Number(doc.questionsPerAttempt ?? 5),
            isWeekly: Boolean(doc.isWeekly),
            weekStart: doc.weekStart as string | undefined,
            weekEnd: doc.weekEnd as string | undefined,
            weeklyRewards: doc.weeklyRewards as Record<string, unknown> | undefined,
            isDistributed: Boolean(doc.isDistributed),
            distributedAt: (doc.distributedAt as Date | null | undefined) ?? null,
            pausedAt: null,
            pausedBy: null,
        };
        eventStore.push(created);
        return created;
    });

    (QuizAttempt.aggregate as jest.Mock).mockImplementation(async (pipeline: Array<Record<string, unknown>>) => {
        const matchStage = pipeline.find((s) => '$match' in s)?.$match as Record<string, unknown> | undefined;
        const limitStage = pipeline.find((s) => '$limit' in s)?.$limit as number | undefined;
        const filtered = attemptStore.filter(
            (a) =>
                (!matchStage?.quizEvent || a.quizEvent.toString() === String(matchStage.quizEvent)) &&
                (!matchStage?.status || a.status === matchStage.status)
        );
        const grouped = new Map<string, { _id: mongoose.Types.ObjectId; totalScore: number; bestStreak: number; lastCompletedAt: Date }>();
        for (const attempt of filtered) {
            const key = attempt.user.toString();
            const ts = attempt.completedAt ?? attempt.updatedAt;
            const prev = grouped.get(key);
            if (!prev) {
                grouped.set(key, { _id: attempt.user, totalScore: attempt.score, bestStreak: attempt.maxStreak, lastCompletedAt: ts });
            } else {
                prev.totalScore += attempt.score;
                prev.bestStreak = Math.max(prev.bestStreak, attempt.maxStreak);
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

    (User.find as jest.Mock).mockImplementation(async (filter: { _id?: { $in?: mongoose.Types.ObjectId[] } }) => {
        const ids = filter._id?.$in?.map((id) => id.toString()) ?? [];
        return userStore.filter((u) => ids.includes(u._id.toString()));
    });
    (User.findById as jest.Mock).mockImplementation(async (id: string) =>
        userStore.find((u) => u._id.toString() === id.toString()) ?? null
    );

    (UserInventory.findOneAndUpdate as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>, options?: { upsert?: boolean }) => {
            const userIdStr = String(filter.user);
            const itemsCond = filter.items as Record<string, unknown> | undefined;
            let inv = inventoryStore.find((entry) => entry.user.toString() === userIdStr);
            if (itemsCond && '$elemMatch' in itemsCond) {
                const match = itemsCond.$elemMatch as Record<string, unknown>;
                const item = inv?.items.find((it) => it.itemType === match.itemType && String(it.mysteryBox) === String(match.mysteryBox));
                if (!item) return null;
                const incObj = update.$inc as Record<string, number> | undefined;
                if (incObj && typeof incObj['items.$.quantity'] === 'number') {
                    item.quantity += incObj['items.$.quantity'];
                    item.lastUpdated = new Date();
                }
                return inv;
            }
            if (itemsCond && '$not' in itemsCond) {
                const notMatch = (itemsCond.$not as { $elemMatch: Record<string, unknown> }).$elemMatch;
                if (inv?.items.some((it) => it.itemType === notMatch.itemType && String(it.mysteryBox) === String(notMatch.mysteryBox))) {
                    return null;
                }
                if (!inv) {
                    if (!options?.upsert) return null;
                    inv = { user: new mongoose.Types.ObjectId(userIdStr), items: [] };
                    inventoryStore.push(inv);
                }
                const pushObj = update.$push as { items: InMemoryInventory['items'][number] } | undefined;
                if (pushObj?.items) inv.items.push(pushObj.items);
                return inv;
            }
            return null;
        }
    );
    (Notification.create as jest.Mock).mockImplementation(async (doc: Record<string, unknown>) => {
        notificationStore.push(doc);
        return doc;
    });
}

function makeUser(username: string): InMemoryUser {
    const user: InMemoryUser = {
        _id: new mongoose.Types.ObjectId(),
        username,
        coins: 100,
        xp: 0,
        level: 1,
        currentPoints: 0,
        totalPointsEarned: 0,
        gachaTickets: 0,
        save: jest.fn().mockResolvedValue(true),
    };
    userStore.push(user);
    return user;
}

function seedBoxes() {
    const epicBox = { _id: new mongoose.Types.ObjectId(), name: 'Rương Sử Thi', rarity: 'epic', isActive: true };
    const rareBox = { _id: new mongoose.Types.ObjectId(), name: 'Rương Hiếm', rarity: 'rare', isActive: true };
    const commonBox = { _id: new mongoose.Types.ObjectId(), name: 'Rương Gỗ', rarity: 'common', isActive: true };
    boxStore.push(epicBox, rareBox, commonBox);
    return { epicBox, rareBox, commonBox };
}

describe('Quiz Weekly Contests & Top 1-2-3 Rewards', () => {
    const fixedNow = new Date('2026-12-16T10:00:00.000Z');

    beforeEach(() => {
        jest.clearAllMocks();
        eventStore.length = 0;
        userStore.length = 0;
        inventoryStore.length = 0;
        attemptStore.length = 0;
        notificationStore.length = 0;
        boxStore.length = 0;
        configStore.clear();
        wireStatefulMocks();
    });

    it('1. generateQuizWeeklyRewards selects active MysteryBoxes matching Top 1-2-3 pool weights and excludes inactive boxes', async () => {
        seedBoxes();
        const lockedBox = { _id: new mongoose.Types.ObjectId(), name: 'Rương Khóa', rarity: 'legendary', isActive: false };
        boxStore.push(lockedBox);

        const rewards = await generateQuizWeeklyRewards();
        const activeIds = new Set(boxStore.filter((b) => b.isActive).map((b) => b._id.toString()));

        expect(activeIds.has(rewards.top1.box.boxId ?? '')).toBe(true);
        expect(rewards.top1.box.boxId).not.toBe(lockedBox._id.toString());
        expect(['rare', 'epic', 'legendary']).toContain(rewards.top1.box.rarity);
        expect(rewards.top1.coins).toBeGreaterThanOrEqual(1200);
        expect(rewards.top1.coins).toBeLessThanOrEqual(2000);
        expect(rewards.top1.xp).toBeGreaterThanOrEqual(400);
        expect(rewards.top1.xp).toBeLessThanOrEqual(700);
        expect(rewards.top1.tickets).toBeGreaterThanOrEqual(2);
        expect(rewards.top1.tickets).toBeLessThanOrEqual(5);

        expect(activeIds.has(rewards.top2.box.boxId ?? '')).toBe(true);
        expect(['common', 'rare', 'epic']).toContain(rewards.top2.box.rarity);
        expect(rewards.top2.coins).toBeGreaterThanOrEqual(800);
        expect(rewards.top2.coins).toBeLessThanOrEqual(1300);

        expect(activeIds.has(rewards.top3.box.boxId ?? '')).toBe(true);
        expect(['common', 'rare']).toContain(rewards.top3.box.rarity);
        expect(rewards.top3.coins).toBeGreaterThanOrEqual(400);
        expect(rewards.top3.coins).toBeLessThanOrEqual(700);
    });

    it('2. distributeWeeklyQuizRewards credits Top 1, 2, 3 users with coins, XP (processLevelUp), tickets, MysteryBox in UserInventory, and mailbox reward notifications; tie-breaks by bestStreak DESC, lastCompletedAt ASC', async () => {
        seedBoxes();
        const rewards = await generateQuizWeeklyRewards();
        const { weekStart, weekEnd, startTime, endTime } = getQuizWeekRange(fixedNow);
        const event = await QuizEvent.create({
            title: 'Đấu Trường Tri Thức Tuần', startTime, endTime, status: 'active',
            isWeekly: true, weekStart, weekEnd, weeklyRewards: rewards, isDistributed: false,
        });

        const [uTop1, uTop2, uTop3, uFourth] = [makeUser('w1'), makeUser('w2'), makeUser('w3'), makeUser('w4')];
        attemptStore.push(
            { _id: new mongoose.Types.ObjectId(), user: uTop1._id, quizEvent: event._id, status: 'completed', score: 400, maxStreak: 3, completedAt: new Date('2026-12-16T12:00:00Z'), updatedAt: new Date('2026-12-16T12:00:00Z') },
            { _id: new mongoose.Types.ObjectId(), user: uTop2._id, quizEvent: event._id, status: 'completed', score: 300, maxStreak: 5, completedAt: new Date('2026-12-16T14:00:00Z'), updatedAt: new Date('2026-12-16T14:00:00Z') },
            { _id: new mongoose.Types.ObjectId(), user: uTop3._id, quizEvent: event._id, status: 'completed', score: 300, maxStreak: 4, completedAt: new Date('2026-12-16T11:00:00Z'), updatedAt: new Date('2026-12-16T11:00:00Z') },
            { _id: new mongoose.Types.ObjectId(), user: uFourth._id, quizEvent: event._id, status: 'completed', score: 300, maxStreak: 4, completedAt: new Date('2026-12-16T15:00:00Z'), updatedAt: new Date('2026-12-16T15:00:00Z') }
        );

        const result = await distributeWeeklyQuizRewards(event._id.toString());
        expect(result?.distributedCount).toBe(3);
        expect(result?.winners.map((w) => w.userId)).toEqual([uTop1._id.toString(), uTop2._id.toString(), uTop3._id.toString()]);
        expect(uTop1.coins).toBe(100 + rewards.top1.coins);
        expect(uTop1.gachaTickets).toBe(rewards.top1.tickets);
        expect(uTop1.currentPoints).toBe(rewards.top1.xp);
        expect(uTop1.totalPointsEarned).toBe(rewards.top1.xp);
        if (rewards.top1.xp > 0) expect(processLevelUp).toHaveBeenCalledWith(uTop1, rewards.top1.xp);
        expect(uTop2.coins).toBe(100 + rewards.top2.coins);
        expect(uTop2.gachaTickets).toBe(rewards.top2.tickets);
        if (rewards.top2.xp > 0) expect(processLevelUp).toHaveBeenCalledWith(uTop2, rewards.top2.xp);
        expect(uTop3.coins).toBe(100 + rewards.top3.coins);
        expect(uTop3.gachaTickets).toBe(rewards.top3.tickets);
        if (rewards.top3.xp > 0) expect(processLevelUp).toHaveBeenCalledWith(uTop3, rewards.top3.xp);
        expect(uFourth.coins).toBe(100);
        expect(uFourth.save).not.toHaveBeenCalled();

        expect(inventoryStore.find((i) => i.user.toString() === uTop1._id.toString())?.items[0].mysteryBox?.toString()).toBe(rewards.top1.box.boxId);
        expect(inventoryStore.find((i) => i.user.toString() === uTop2._id.toString())?.items[0].mysteryBox?.toString()).toBe(rewards.top2.box.boxId);
        expect(inventoryStore.find((i) => i.user.toString() === uTop3._id.toString())?.items[0].mysteryBox?.toString()).toBe(rewards.top3.box.boxId);
        expect(notificationStore).toHaveLength(3);
        expect(notificationStore.every((n) => n.type === 'reward')).toBe(true);
        expect(eventStore[0].isDistributed).toBe(true);
        expect(eventStore[0].status).toBe('completed');
    });

    it('3. distributeWeeklyQuizRewards is strictly idempotent under concurrent calls (only credits once) and handles weeks with < 3 participants cleanly', async () => {
        seedBoxes();
        const rewards = await generateQuizWeeklyRewards();
        const { weekStart, weekEnd, startTime, endTime } = getQuizWeekRange(fixedNow);
        const event = await QuizEvent.create({
            title: 'Weekly Quiz 2 Players', startTime, endTime, status: 'active',
            isWeekly: true, weekStart, weekEnd, weeklyRewards: rewards, isDistributed: false,
        });

        const [u1, u2] = [makeUser('solo_one'), makeUser('solo_two')];
        attemptStore.push(
            { _id: new mongoose.Types.ObjectId(), user: u1._id, quizEvent: event._id, status: 'completed', score: 250, maxStreak: 2, completedAt: new Date('2026-12-16T10:00:00Z'), updatedAt: new Date('2026-12-16T10:00:00Z') },
            { _id: new mongoose.Types.ObjectId(), user: u2._id, quizEvent: event._id, status: 'completed', score: 120, maxStreak: 1, completedAt: new Date('2026-12-16T10:30:00Z'), updatedAt: new Date('2026-12-16T10:30:00Z') }
        );

        const [resA, resB] = await Promise.all([
            distributeWeeklyQuizRewards(event._id.toString()),
            distributeWeeklyQuizRewards(event._id.toString()),
        ]);
        const nonNull = [resA, resB].filter((r) => r !== null);
        expect(nonNull).toHaveLength(1);
        expect(nonNull[0]?.distributedCount).toBe(2);
        expect(u1.coins).toBe(100 + rewards.top1.coins);
        expect(u2.coins).toBe(100 + rewards.top2.coins);
        expect(u1.save).toHaveBeenCalledTimes(1);
        expect(u2.save).toHaveBeenCalledTimes(1);
        expect(notificationStore).toHaveLength(2);
    });

    it('4. createWeeklyQuizEventForCurrentWeek does NOT create or reopen a contest when autoRotateWeekly=false OR when current week already has a paused event', async () => {
        expect(await createWeeklyQuizEventForCurrentWeek(fixedNow, false)).toBeNull();
        expect(eventStore).toHaveLength(0);

        configStore.set('quiz_weekly_auto_rotate', JSON.stringify({
            autoRotateWeekly: true, defaultAttemptsPerDay: 3, defaultQuestionsPerAttempt: 5, defaultRewardPerCorrect: 50,
        }));
        const { weekStart, weekEnd, startTime, endTime } = getQuizWeekRange(fixedNow);
        const pausedWeekly = await QuizEvent.create({
            title: 'Paused Weekly Contest', startTime, endTime, status: 'paused',
            isWeekly: true, weekStart, weekEnd, isDistributed: false, pausedAt: new Date(fixedNow.getTime() - 60_000),
        });

        expect(await createWeeklyQuizEventForCurrentWeek(fixedNow, false)).toBeNull();
        expect(eventStore).toHaveLength(1);
        expect(pausedWeekly.status).toBe('paused');

        await expect(createWeeklyQuizEventForCurrentWeek(fixedNow, true)).rejects.toMatchObject({ statusCode: 409 });
        expect(eventStore).toHaveLength(1);
        expect(pausedWeekly.status).toBe('paused');
    });

    it('5. settlePendingWeeklyQuizEvents lazily settles past ended weekly quiz contests on access without touching paused events', async () => {
        seedBoxes();
        const rewards = await generateQuizWeeklyRewards();
        const pastWinner = makeUser('past_champ');
        const pausedUser = makeUser('paused_player');

        const endedPastWeekly = await QuizEvent.create({
            title: 'Past Week Quiz', startTime: new Date('2026-12-06T17:00:00.000Z'), endTime: new Date('2026-12-13T16:59:59.999Z'),
            status: 'active', isWeekly: true, weekStart: '2026-12-07', weekEnd: '2026-12-13', weeklyRewards: rewards, isDistributed: false,
        });
        const pausedPastWeekly = await QuizEvent.create({
            title: 'Paused Past Week Quiz', startTime: new Date('2026-11-29T17:00:00.000Z'), endTime: new Date('2026-12-06T16:59:59.999Z'),
            status: 'paused', isWeekly: true, weekStart: '2026-11-30', weekEnd: '2026-12-06', weeklyRewards: rewards, isDistributed: false,
        });
        const currentUnendedWeekly = await QuizEvent.create({
            title: 'Current Week Quiz', startTime: new Date('2026-12-13T17:00:00.000Z'), endTime: new Date('2026-12-20T16:59:59.999Z'),
            status: 'active', isWeekly: true, weekStart: '2026-12-14', weekEnd: '2026-12-20', weeklyRewards: rewards, isDistributed: false,
        });

        attemptStore.push(
            { _id: new mongoose.Types.ObjectId(), user: pastWinner._id, quizEvent: endedPastWeekly._id, status: 'completed', score: 500, maxStreak: 5, completedAt: new Date('2026-12-12T10:00:00Z'), updatedAt: new Date('2026-12-12T10:00:00Z') },
            { _id: new mongoose.Types.ObjectId(), user: pausedUser._id, quizEvent: pausedPastWeekly._id, status: 'completed', score: 900, maxStreak: 5, completedAt: new Date('2026-12-05T10:00:00Z'), updatedAt: new Date('2026-12-05T10:00:00Z') }
        );

        const settledCount = await settlePendingWeeklyQuizEvents(fixedNow);
        expect(settledCount).toBe(1);
        expect(endedPastWeekly.isDistributed).toBe(true);
        expect(endedPastWeekly.status).toBe('completed');
        expect(pastWinner.coins).toBe(100 + rewards.top1.coins);
        expect(pausedPastWeekly.status).toBe('paused');
        expect(pausedPastWeekly.isDistributed).toBe(false);
        expect(pausedUser.coins).toBe(100);
        expect(currentUnendedWeekly.status).toBe('active');
        expect(currentUnendedWeekly.isDistributed).toBe(false);
    });

    it('6. distributeWeeklyQuizRewards() without eventId targets only started weekly events (startTime <= now) and ignores future upcoming weekly events', async () => {
        seedBoxes();
        const rewards = await generateQuizWeeklyRewards();
        const champ = makeUser('current_week_champ');

        const startedWeekly = await QuizEvent.create({
            title: 'Current Started Weekly',
            startTime: new Date('2026-12-13T17:00:00.000Z'),
            endTime: new Date('2026-12-20T16:59:59.999Z'),
            status: 'active',
            isWeekly: true,
            weekStart: '2026-12-14',
            weekEnd: '2026-12-20',
            weeklyRewards: rewards,
            isDistributed: false,
        });
        const futureUpcomingWeekly = await QuizEvent.create({
            title: 'Next Week Upcoming',
            startTime: new Date('2026-12-20T17:00:00.000Z'),
            endTime: new Date('2026-12-27T16:59:59.999Z'),
            status: 'upcoming',
            isWeekly: true,
            weekStart: '2026-12-21',
            weekEnd: '2026-12-27',
            weeklyRewards: rewards,
            isDistributed: false,
        });

        attemptStore.push({
            _id: new mongoose.Types.ObjectId(),
            user: champ._id,
            quizEvent: startedWeekly._id,
            status: 'completed',
            score: 350,
            maxStreak: 4,
            completedAt: new Date('2026-12-20T12:00:00Z'),
            updatedAt: new Date('2026-12-20T12:00:00Z'),
        });

        const sundayCronTime = new Date('2026-12-20T16:59:00.000Z');
        const result = await distributeWeeklyQuizRewards(undefined, sundayCronTime);

        expect(result?.eventId).toBe(startedWeekly._id.toString());
        expect(result?.distributedCount).toBe(1);
        expect(startedWeekly.isDistributed).toBe(true);
        expect(startedWeekly.status).toBe('completed');
        expect(champ.coins).toBe(100 + rewards.top1.coins);

        // Future upcoming contest must remain untouched
        expect(futureUpcomingWeekly.status).toBe('upcoming');
        expect(futureUpcomingWeekly.isDistributed).toBe(false);
    });

    it('7. createWeeklyQuizEventForCurrentWeek handles E11000 gracefully on auto-rotate and triggerWeeklyQuizMaintenance coalesces concurrent triggers', async () => {
        configStore.set('quiz_weekly_auto_rotate', JSON.stringify({
            autoRotateWeekly: true, defaultAttemptsPerDay: 3, defaultQuestionsPerAttempt: 5, defaultRewardPerCorrect: 50,
        }));
        const dupErr = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
        (QuizEvent.create as jest.Mock).mockRejectedValueOnce(dupErr);

        const autoResult = await createWeeklyQuizEventForCurrentWeek(fixedNow, false);
        expect(autoResult).toBeNull();

        (QuizEvent.create as jest.Mock).mockRejectedValueOnce(dupErr);
        await expect(createWeeklyQuizEventForCurrentWeek(fixedNow, true)).rejects.toMatchObject({
            statusCode: 409,
            code: 'QUIZ_WEEKLY_ALREADY_EXISTS',
        });

        // Coalescing: two concurrent maintenance calls invoke QuizEvent.find (and create) once while in-flight
        seedBoxes();
        let resolveFind!: (rows: unknown[]) => void;
        const pendingFind = new Promise<unknown[]>((resolve) => {
            resolveFind = resolve;
        });
        (QuizEvent.find as jest.Mock).mockReturnValueOnce(pendingFind);

        const p1 = triggerWeeklyQuizMaintenance(fixedNow);
        const p2 = triggerWeeklyQuizMaintenance(fixedNow);
        expect(p1).toBe(p2);

        resolveFind([]);
        await Promise.all([p1, p2]);
        expect(QuizEvent.find).toHaveBeenCalledTimes(1);
        expect(QuizEvent.create).toHaveBeenCalledTimes(3); // 2 rejected E11000 attempts + 1 coalesced create
    });
});
