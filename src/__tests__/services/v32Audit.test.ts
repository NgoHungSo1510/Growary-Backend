import mongoose, { Types } from 'mongoose';
import type { GachaTierKeyConfigDTO } from '@shared';
import type { IGachaItem } from '../../models/GachaItem';
import type { QuizEventStatus } from '../../shared/quiz';

interface InMemoryQuizEvent {
    _id: Types.ObjectId;
    title: string;
    description: string;
    startTime: Date;
    endTime: Date;
    status: QuizEventStatus;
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
    pausedBy?: Types.ObjectId | null;
}

interface InMemoryInventory {
    user: string;
    items: Array<{
        itemType: 'mystery_box' | 'special_item';
        mysteryBox?: string | Types.ObjectId;
        specialItem?: string | Types.ObjectId;
        rewardForm?: 'full' | 'fragment';
        quantity: number;
        lastUpdated: Date;
    }>;
}

interface InMemoryUser {
    _id: Types.ObjectId;
    username: string;
    coins: number;
    xp: number;
    level: number;
    currentPoints: number;
    totalPointsEarned: number;
    gachaTickets: number;
    save: jest.Mock;
}

const eventStore: InMemoryQuizEvent[] = [];
const inventoryStore: InMemoryInventory[] = [];
const configStore = new Map<string, string>();
const capturedAttemptDocs: Array<Record<string, unknown>> = [];

function matchesEventFilter(ev: InMemoryQuizEvent, filter: Record<string, unknown>): boolean {
    for (const [key, cond] of Object.entries(filter)) {
        const val = (ev as unknown as Record<string, unknown>)[key];
        if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof Types.ObjectId)) {
            const ops = cond as Record<string, unknown>;
            if ('$lte' in ops && !((val as Date) <= (ops.$lte as Date))) return false;
            if ('$gt' in ops && !((val as Date) > (ops.$gt as Date))) return false;
            if ('$ne' in ops && String(val) === String(ops.$ne)) return false;
            if ('$in' in ops && !(ops.$in as unknown[]).map(String).includes(String(val))) return false;
        } else if (String(val) !== String(cond)) {
            return false;
        }
    }
    return true;
}

function applySetUpdate(ev: InMemoryQuizEvent, update: Record<string, unknown>): void {
    const setObj = (update.$set as Record<string, unknown> | undefined) ?? update;
    for (const [key, val] of Object.entries(setObj)) {
        if (!key.startsWith('$')) {
            (ev as unknown as Record<string, unknown>)[key] = val;
        }
    }
}

jest.mock('../../models', () => {
    const actualQuizAttemptMod = jest.requireActual('../../models/QuizAttempt') as {
        QuizAttempt: typeof import('../../models/QuizAttempt').QuizAttempt;
    };

    return {
        User: { findById: jest.fn(), find: jest.fn(), findOne: jest.fn(), bulkWrite: jest.fn() },
        GachaItem: { find: jest.fn(), findOne: jest.fn() },
        GachaHistory: { create: jest.fn() },
        Voucher: { create: jest.fn() },
        UserInventory: { findOne: jest.fn(), findOneAndUpdate: jest.fn() },
        MysteryBox: { find: jest.fn(), findOne: jest.fn(), findById: jest.fn() },
        SpecialItem: { findById: jest.fn() },
        Reward: { findById: jest.fn() },
        Notification: { create: jest.fn(), insertMany: jest.fn() },
        SystemConfig: { findOne: jest.fn(), findOneAndUpdate: jest.fn() },
        QuizEvent: {
            countDocuments: jest.fn(), find: jest.fn(), findOne: jest.fn(), findById: jest.fn(),
            findOneAndUpdate: jest.fn(), findByIdAndUpdate: jest.fn(), updateMany: jest.fn(), create: jest.fn(),
        },
        QuizTopic: { countDocuments: jest.fn(), find: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn() },
        QuizQuestion: {
            countDocuments: jest.fn(), find: jest.fn(), findById: jest.fn(), findOne: jest.fn(),
            findOneAndUpdate: jest.fn(), bulkWrite: jest.fn(), aggregate: jest.fn(),
        },
        QuizAttempt: {
            countDocuments: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn(), distinct: jest.fn(), aggregate: jest.fn(),
            create: jest.fn(async (doc: Record<string, unknown>) => {
                capturedAttemptDocs.push(doc);
                const instance = new actualQuizAttemptMod.QuizAttempt(doc);
                const validationErr = instance.validateSync();
                if (validationErr) throw validationErr;
                return instance;
            }),
        },
    };
});

jest.mock('../../services/levelService', () => ({
    processLevelUp: jest.fn(async (user: InMemoryUser, addedXp: number) => {
        user.xp += addedXp;
        return { coins: 0, gachaTickets: 0, items: [], levelUps: [] };
    }),
}));

jest.mock('../../services/gachaRevampService', () => ({
    calculateGachaPoints: jest.fn().mockReturnValue(25),
    recordSpinScore: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/seasonPassHooks', () => ({
    onGachaSpun: jest.fn().mockResolvedValue(undefined),
    onQuizCompleted: jest.fn().mockResolvedValue(undefined),
}));

import {
    User,
    GachaItem,
    GachaHistory,
    UserInventory,
    MysteryBox,
    Notification,
    SystemConfig,
    QuizEvent,
    QuizTopic,
    QuizQuestion,
    QuizAttempt,
} from '../../models';
import {
    DEFAULT_GACHA_TIER_KEY_RULES,
    GACHA_MAX_TIER,
    selectGachaSpinItem,
    buildKeyProgress,
} from '../../services/gachaKeyService';
import { evaluateUserGachaTierDecay } from '../../services/gachaTierService';
import { updateGachaKeyConfigSchema, createGachaItemSchema } from '../../validators/gachaValidator';
import { spinGacha } from '../../controllers/gachaController';
import { GACHA_TIERS_LOW } from '../../seeds/data/gachaTiersLow';
import { GACHA_TIERS_HIGH } from '../../seeds/data/gachaTiersHigh';
import { GACHA_WHEEL_SPECS } from '../../seeds/seed_gacha';
import { MYSTERY_BOXES_DATA } from '../../seeds/seedMysteryBoxes';
import { BASE_SPECIAL_ITEMS, SHOP_FRAGMENT_SPECIAL_ITEMS } from '../../seeds/seedEconomyItems';
import { ensureQuizSampleSeed } from '../../seeds/quizSampleData';
import { QUIZ_SEED_TOPICS } from '../../seeds/data/quizQuestions';
import { createQuizQuestionSchema } from '../../validators/quizValidator';
import {
    syncQuizEventStatuses,
    getActiveQuizEvent,
    setQuizEventStatus,
} from '../../services/quizEventLifecycleService';
import {
    createWeeklyQuizEventForCurrentWeek,
    distributeWeeklyQuizRewards,
    getQuizWeekRange,
} from '../../services/quizWeeklyService';
import { getUserQuizStatus, submitQuestionAnswer } from '../../services/quizService';
import { buildSessionDTO, pickTopicAndQuestionsForAttempt } from '../../services/quizSessionHelper';
import { settleOfflineQuizAttempt } from '../../services/quizOfflineService';

function makeGachaItem(overrides: Partial<IGachaItem>): IGachaItem {
    return {
        _id: new Types.ObjectId(), name: 'Vật phẩm Test', type: 'coins', value: 50, quantity: 1,
        rewardForm: 'full', rarity: 'normal', probability: 50, tier: 1, isTierKey: false, isActive: true,
        createdBy: new Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...overrides,
    } as IGachaItem;
}

function makeQuizEvent(overrides: Partial<InMemoryQuizEvent> = {}): InMemoryQuizEvent {
    const now = new Date('2026-12-16T10:00:00.000Z');
    return {
        _id: new Types.ObjectId(), title: 'Weekly Quiz Audit', description: 'V3.2 audit event',
        startTime: new Date(now.getTime() - 3600_000), endTime: new Date(now.getTime() + 86400_000),
        status: 'active', colorBg: '#4F46E5', colorIcon: '#FFFFFF', iconName: 'emoji-events',
        rewardPerCorrect: 50, maxAttemptsPerUser: 3, attemptCooldownHours: 24, questionsPerAttempt: 5,
        isDistributed: false, distributedAt: null, pausedAt: null, pausedBy: null, ...overrides,
    };
}

function wireStatefulEventMocks(): void {
    (SystemConfig.findOne as jest.Mock).mockImplementation(async ({ key }: { key: string }) => {
        const val = configStore.get(key);
        return val !== undefined ? { key, value: val } : null;
    });
    (QuizEvent.countDocuments as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        eventStore.filter((ev) => matchesEventFilter(ev, filter)).length
    );
    (QuizEvent.find as jest.Mock).mockImplementation(async (filter: Record<string, unknown> = {}) =>
        eventStore.filter((ev) => matchesEventFilter(ev, filter))
    );
    (QuizEvent.findOne as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown> = {}, _proj?: unknown, options?: { sort?: { startTime?: number } }) => {
            const matched = eventStore.filter((ev) => matchesEventFilter(ev, filter));
            if (options?.sort?.startTime) {
                matched.sort((a, b) => (b.startTime.getTime() - a.startTime.getTime()) * (options.sort?.startTime === -1 ? 1 : -1));
            }
            return matched[0] ?? null;
        }
    );
    (QuizEvent.findById as jest.Mock).mockImplementation(async (id: string) =>
        eventStore.find((ev) => ev._id.toString() === id.toString()) ?? null
    );
    (QuizEvent.updateMany as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
            let modifiedCount = 0;
            for (const ev of eventStore) {
                if (matchesEventFilter(ev, filter)) { applySetUpdate(ev, update); modifiedCount++; }
            }
            return { modifiedCount };
        }
    );
    (QuizEvent.findOneAndUpdate as jest.Mock).mockImplementation(
        async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
            const target = eventStore.find((ev) => matchesEventFilter(ev, filter));
            if (!target) return null;
            applySetUpdate(target, update);
            return target;
        }
    );
    (QuizEvent.findByIdAndUpdate as jest.Mock).mockImplementation(async (id: string, update: Record<string, unknown>) => {
        const target = eventStore.find((ev) => ev._id.toString() === id.toString());
        if (!target) return null;
        applySetUpdate(target, update);
        return target;
    });
    (QuizEvent.create as jest.Mock).mockImplementation(async (doc: Record<string, unknown>) => {
        const created = makeQuizEvent(doc as Partial<InMemoryQuizEvent>);
        eventStore.push(created);
        return created;
    });
}

describe('V3.2 Cross-Subsystem Regression Audit Suite', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        eventStore.length = 0;
        inventoryStore.length = 0;
        configStore.clear();
        capturedAttemptDocs.length = 0;
        wireStatefulEventMocks();
        (GachaHistory.create as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });
        (Notification.create as jest.Mock).mockResolvedValue({ _id: new Types.ObjectId() });
        (Notification.insertMany as jest.Mock).mockResolvedValue([]);
    });

    it('1. Gacha Key Rule: blocks key before minSpinsRequired, guarantees hard pity, caps at Tier 12, resets gachaSpinsInTier on decay', async () => {
        const config: GachaTierKeyConfigDTO = { maxTier: GACHA_MAX_TIER, rules: DEFAULT_GACHA_TIER_KEY_RULES };
        const keyT1 = makeGachaItem({ name: 'Key T1', rarity: 'legend', probability: 30, tier: 1, isTierKey: true });
        const coinsT1 = makeGachaItem({ name: 'Coins', rarity: 'normal', probability: 70, tier: 1, isTierKey: false });

        for (let spin = 1; spin < 20; spin++) {
            for (const r of [0, 0.001, 0.999]) {
                const res = selectGachaSpinItem([keyT1, coinsT1], 1, spin, config, () => r);
                expect(res.isKeyItem).toBe(false);
                expect(res.selectedItem._id).toEqual(coinsT1._id);
            }
        }

        const unlocked = selectGachaSpinItem([keyT1, coinsT1], 1, 20, config, () => 0.1);
        expect(unlocked.isKeyItem).toBe(true);
        expect(unlocked.triggeredPity).toBe(false);

        const pityHit = selectGachaSpinItem([coinsT1, keyT1], 1, 50, config, () => 0);
        expect(pityHit.triggeredPity).toBe(true);
        expect(pityHit.isKeyItem).toBe(true);
        expect(pityHit.selectedItem._id).toEqual(keyT1._id);

        const tier12KeyLike = makeGachaItem({ name: 'T12 Crown', rarity: 'legend', probability: 100, tier: 12, isTierKey: true });
        const maxUser = {
            _id: new Types.ObjectId(),
            gachaTier: 12,
            gachaSpinsInTier: 79,
            gachaTierEnteredAt: new Date(),
            gachaTickets: 2,
            coins: 0,
            currentPoints: 0,
            totalPointsEarned: 0,
            save: jest.fn().mockResolvedValue(true),
        };
        (User.findById as jest.Mock).mockResolvedValue(maxUser);
        (GachaItem.find as jest.Mock).mockReturnValue({ populate: jest.fn().mockResolvedValue([tier12KeyLike]) });

        const json = jest.fn();
        await spinGacha({ userId: maxUser._id.toString() } as never, { json, status: jest.fn().mockReturnThis() } as never, jest.fn());
        expect(maxUser.gachaTier).toBe(12);
        expect(json.mock.calls[0][0].tierUpgraded).toBe(false);
        expect(json.mock.calls[0][0].triggeredPity).toBe(false);
        expect(buildKeyProgress(12, 80, config).isMaxTier).toBe(true);

        const oldEntered = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
        const decayUser = {
            _id: new Types.ObjectId(),
            gachaTier: 6,
            gachaSpinsInTier: 31,
            gachaTierEnteredAt: oldEntered,
            save: jest.fn().mockResolvedValue(true),
        };
        const decayRes = await evaluateUserGachaTierDecay(decayUser as never);
        expect(decayRes).toMatchObject({ decayed: true, previousTier: 6, newTier: 5 });
        expect(decayUser.gachaSpinsInTier).toBe(0);

        expect(updateGachaKeyConfigSchema.safeParse({ maxTier: 12, rules: [{ tier: 1, minSpinsRequired: 20, hardPitySpins: 10 }] }).success).toBe(false);
    });

    it('2. Gacha 12-Tier Seed: verifies 120 items (10/tier, 100%/tier), keys on T1..11 only, and full warehouse/reward coverage', () => {
        expect(GACHA_TIERS_LOW).toHaveLength(60);
        expect(GACHA_TIERS_HIGH).toHaveLength(60);
        expect(GACHA_WHEEL_SPECS).toHaveLength(120);

        const fakeId = new Types.ObjectId().toString();
        for (let tier = 1; tier <= 12; tier++) {
            const tierItems = GACHA_WHEEL_SPECS.filter((i) => i.tier === tier);
            expect(tierItems).toHaveLength(10);
            expect(tierItems.reduce((sum, i) => sum + i.probability, 0)).toBe(100);
            const keys = tierItems.filter((i) => i.isTierKey === true);
            expect(keys).toHaveLength(tier <= 11 ? 1 : 0);
        }

        const boxTypes = new Set(GACHA_WHEEL_SPECS.filter((i) => i.type === 'mystery_box').map((i) => i.boxItemType));
        for (const box of MYSTERY_BOXES_DATA) expect(boxTypes.has(box.itemType)).toBe(true);
        expect(boxTypes.size).toBe(24);

        const specialPairs = new Set(
            GACHA_WHEEL_SPECS.filter((i) => i.type === 'special_item').map((i) => `${i.specialType}:${i.specialValue ?? ''}`)
        );
        for (const sp of [...BASE_SPECIAL_ITEMS, ...SHOP_FRAGMENT_SPECIAL_ITEMS]) {
            expect(specialPairs.has(`${sp.type}:${sp.value ?? ''}`)).toBe(true);
        }

        const rewardTitles = new Set(GACHA_WHEEL_SPECS.filter((i) => i.type === 'item').map((i) => i.rewardTitle));
        for (const title of ['Sticker Gấu Bông', 'Voucher Trà Sữa 30k', 'Sổ Tay Premium', 'Áo Thun Growary', 'Tai Nghe Bluetooth']) {
            expect(rewardTitles.has(title)).toBe(true);
        }

        for (const spec of GACHA_WHEEL_SPECS) {
            const parsed = createGachaItemSchema.safeParse({
                ...spec,
                rewardId: spec.type === 'item' ? fakeId : undefined,
                mysteryBoxId: spec.type === 'mystery_box' ? fakeId : undefined,
                specialItemId: spec.type === 'special_item' ? fakeId : undefined,
            });
            expect(parsed.success).toBe(true);
        }
    });

    it('3. Quiz Pause Guard: server boot never reopens QuizEvents, paused stays paused across sync/poll/auto-rotate, and 409 blocks 2nd active event', async () => {
        const now = new Date('2026-12-16T10:00:00.000Z');
        const { weekStart, weekEnd, startTime, endTime } = getQuizWeekRange(now);
        const pausedWeekly = makeQuizEvent({
            status: 'paused',
            isWeekly: true,
            weekStart,
            weekEnd,
            startTime,
            endTime,
            pausedAt: new Date(now.getTime() - 60_000),
        });
        eventStore.push(pausedWeekly);

        (QuizTopic.countDocuments as jest.Mock).mockResolvedValue(20);
        (QuizQuestion.countDocuments as jest.Mock).mockResolvedValue(640);
        await ensureQuizSampleSeed();
        expect(QuizEvent.create).not.toHaveBeenCalled();

        await syncQuizEventStatuses(now);
        expect(pausedWeekly.status).toBe('paused');
        expect(await getActiveQuizEvent(now)).toBeNull();
        expect((await getUserQuizStatus(new Types.ObjectId().toString(), now)).hasActiveEvent).toBe(false);

        configStore.set('quiz_weekly_auto_rotate', JSON.stringify({ autoRotateWeekly: true }));
        const autoCreated = await createWeeklyQuizEventForCurrentWeek(now, false);
        expect(autoCreated).toBeNull();
        expect(pausedWeekly.status).toBe('paused');

        const activeEv = makeQuizEvent({ status: 'active' });
        const upcomingEv = makeQuizEvent({ status: 'upcoming' });
        eventStore.push(activeEv, upcomingEv);

        await expect(setQuizEventStatus(upcomingEv._id.toString(), 'active', undefined, now)).rejects.toMatchObject({
            statusCode: 409,
            code: 'QUIZ_ACTIVE_EVENT_CONFLICT',
        });
    });

    it('4. Quiz 20-Topic 640-Question Bank, $sample unseen exclusion & explanation anti-leak guard', async () => {
        expect(QUIZ_SEED_TOPICS).toHaveLength(20);
        const allQuestions = QUIZ_SEED_TOPICS.flatMap((t) => t.questions);
        expect(allQuestions.length).toBeGreaterThanOrEqual(640);

        const uniqueTexts = new Set(allQuestions.map((q) => q.question.trim().toLowerCase()));
        expect(uniqueTexts.size).toBe(allQuestions.length);

        const gradeTopics = QUIZ_SEED_TOPICS.filter((t) => typeof t.minGrade === 'number');
        expect(gradeTopics).toHaveLength(12);
        for (const topic of gradeTopics) {
            for (const q of topic.questions) {
                expect(q.grade).toBeGreaterThanOrEqual(8);
                expect(q.grade).toBeLessThanOrEqual(12);
                expect((q.explanation ?? '').trim().length).toBeGreaterThanOrEqual(10);
                expect(
                    createQuizQuestionSchema.safeParse({
                        topic: new Types.ObjectId().toString(),
                        ...q,
                    }).success
                ).toBe(true);
            }
        }

        const topicId = new Types.ObjectId();
        const seenId = new Types.ObjectId();
        const unseenId = new Types.ObjectId();
        const event = makeQuizEvent({ questionsPerAttempt: 1 });
        (QuizTopic.find as jest.Mock).mockResolvedValue([{ _id: topicId, name: 'English 8-9', description: 'D', colorAccent: '#2563EB', iconName: 'book', isActive: true }]);
        (QuizAttempt.distinct as jest.Mock).mockResolvedValueOnce([]).mockResolvedValueOnce([seenId]);
        (QuizQuestion.aggregate as jest.Mock)
            .mockResolvedValueOnce([{ _id: topicId, count: 40 }])
            .mockResolvedValueOnce([
                {
                    _id: unseenId,
                    question: 'Unseen Q',
                    options: ['A', 'B', 'C', 'D'],
                    correctIndex: 1,
                    difficulty: 'easy',
                    explanation: 'Giải thích chi tiết sau khi trả lời',
                },
            ]);

        const picked = await pickTopicAndQuestionsForAttempt(new Types.ObjectId().toString(), event as never);
        expect(picked.selectedQuestions).toHaveLength(1);
        const sampleAggCall = (QuizQuestion.aggregate as jest.Mock).mock.calls[1][0] as Array<Record<string, unknown>>;
        expect(sampleAggCall[0]).toEqual({ $match: { topic: topicId, _id: { $nin: [seenId] } } });
        expect(sampleAggCall[1]).toEqual({ $sample: { size: 1 } });

        const attemptId = new Types.ObjectId();
        const sessionDTO = await buildSessionDTO(
            { _id: attemptId, topic: topicId, startedAt: new Date(), answeredCount: 0, currentStreak: 0, answers: [{ questionId: unseenId }] } as never,
            event as never,
            false,
            picked.selectedQuestions as never,
            { _id: topicId, name: 'English 8-9' }
        );
        expect(sessionDTO.questions[0]).not.toHaveProperty('correctIndex');
        expect(sessionDTO.questions[0]).not.toHaveProperty('explanation');

        const userId = new Types.ObjectId().toString();
        const now = new Date('2026-12-16T10:05:00.000Z');
        (QuizAttempt.findOne as jest.Mock).mockResolvedValue({
            _id: attemptId,
            user: userId,
            quizEvent: event._id,
            status: 'in_progress',
            startedAt: new Date(now.getTime() - 10_000),
            lastAnsweredAt: new Date(now.getTime() - 3_000),
            answeredCount: 0,
            currentStreak: 0,
            maxStreak: 0,
            speedBonusDisabledIndex: -1,
            answers: [{ questionId: unseenId, selectedIndex: -1, isCorrect: false, timeSpent: 0, answeredAt: null }],
        });
        (QuizQuestion.findById as jest.Mock).mockResolvedValue({
            _id: unseenId,
            correctIndex: 1,
            explanation: 'Giải thích chi tiết sau khi trả lời',
        });
        (QuizAttempt.findOneAndUpdate as jest.Mock).mockResolvedValue({ _id: attemptId });

        const ansRes = await submitQuestionAnswer(userId, { attemptId: attemptId.toString(), questionId: unseenId.toString(), selectedIndex: 1, timeSpent: 3 }, now);
        expect(ansRes.isCorrect).toBe(true);
        expect(ansRes.explanation).toBe('Giải thích chi tiết sau khi trả lời');
    });

    it('5. Quiz Weekly Top 1-2-3 Chest Settlement: atomic lock, tie-break, <3 players, UserInventory + notification, and valid offline QuizAttempt', async () => {
        const now = new Date('2026-12-14T00:05:00.000Z');
        const box1Id = new Types.ObjectId();
        const box2Id = new Types.ObjectId();
        const u1Id = new Types.ObjectId();
        const u2Id = new Types.ObjectId();
        const u1: InMemoryUser = { _id: u1Id, username: 'top1', coins: 0, xp: 0, level: 1, currentPoints: 0, totalPointsEarned: 0, gachaTickets: 0, save: jest.fn().mockResolvedValue(true) };
        const u2: InMemoryUser = { _id: u2Id, username: 'top2', coins: 0, xp: 0, level: 1, currentPoints: 0, totalPointsEarned: 0, gachaTickets: 0, save: jest.fn().mockResolvedValue(true) };

        const weeklyEvent = makeQuizEvent({
            isWeekly: true,
            status: 'active',
            endTime: new Date(now.getTime() - 1000),
            weeklyRewards: {
                top1: { box: { boxId: box1Id.toString(), name: 'Rương Sử Thi', rarity: 'epic', color: '#A855F7' }, coins: 1500, xp: 500, tickets: 3 },
                top2: { box: { boxId: box2Id.toString(), name: 'Rương Hiếm', rarity: 'rare', color: '#3B82F6' }, coins: 1000, xp: 250, tickets: 1 },
                top3: { box: { name: 'Rương Gỗ', rarity: 'common', color: '#94A3B8' }, coins: 500, xp: 100, tickets: 0 },
            },
        });
        eventStore.push(weeklyEvent);

        (QuizAttempt.aggregate as jest.Mock).mockResolvedValue([
            { _id: u1Id, totalScore: 900, bestStreak: 5, lastCompletedAt: new Date('2026-12-13T10:00:00.000Z') },
            { _id: u2Id, totalScore: 900, bestStreak: 3, lastCompletedAt: new Date('2026-12-13T09:00:00.000Z') },
        ]);
        (User.find as jest.Mock).mockResolvedValue([u2, u1]);
        (UserInventory.findOneAndUpdate as jest.Mock).mockImplementation(async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
            const uid = String(filter.user);
            let inv = inventoryStore.find((entry) => entry.user === uid);
            if (update.$push) {
                if (!inv) {
                    inv = { user: uid, items: [] };
                    inventoryStore.push(inv);
                }
                const pushed = (update.$push as { items: InMemoryInventory['items'][number] }).items;
                inv.items.push(pushed);
                return inv;
            }
            return null;
        });

        const firstDist = await distributeWeeklyQuizRewards(weeklyEvent._id.toString(), now);
        expect(firstDist?.distributedCount).toBe(2);
        expect(firstDist?.winners.map((w) => w.userId)).toEqual([u1Id.toString(), u2Id.toString()]);
        const aggPipeline = (QuizAttempt.aggregate as jest.Mock).mock.calls[0][0] as Array<Record<string, unknown>>;
        expect(aggPipeline).toContainEqual({ $sort: { totalScore: -1, bestStreak: -1, lastCompletedAt: 1 } });
        expect(aggPipeline).toContainEqual({ $limit: 3 });
        expect(weeklyEvent.isDistributed).toBe(true);
        expect(u1.coins).toBe(1500);
        expect(u2.coins).toBe(1000);
        expect(inventoryStore.find((i) => i.user === u1Id.toString())?.items[0].mysteryBox?.toString()).toBe(box1Id.toString());
        expect(Notification.create).toHaveBeenCalledTimes(2);
        expect(Notification.create).toHaveBeenCalledWith(expect.objectContaining({ userId: u1Id.toString(), type: 'reward' }));

        const secondDist = await distributeWeeklyQuizRewards(weeklyEvent._id.toString(), now);
        expect(secondDist).toBeNull();

        const qId = new Types.ObjectId();
        const topicId = new Types.ObjectId();
        (User.findById as jest.Mock).mockResolvedValue(u1);
        (QuizQuestion.find as jest.Mock).mockResolvedValue([{ _id: qId, correctIndex: 2 }]);
        (QuizAttempt.countDocuments as jest.Mock).mockResolvedValue(0);
        (MysteryBox.find as jest.Mock).mockResolvedValue([]);
        const offlineRes = await settleOfflineQuizAttempt(
            u1Id.toString(),
            {
                eventId: weeklyEvent._id.toString(),
                topicId: topicId.toString(),
                startedAt: '2026-12-16T09:58:00.000Z',
                completedAt: '2026-12-16T09:59:00.000Z',
                answers: [{ questionId: qId.toString(), selectedIndex: 2, timeSpent: 3 }],
            },
            now
        );
        expect(offlineRes.totalCorrect).toBe(1);
        expect(capturedAttemptDocs).toHaveLength(1);
        expect(capturedAttemptDocs[0].status).toBe('completed');
    });
});
