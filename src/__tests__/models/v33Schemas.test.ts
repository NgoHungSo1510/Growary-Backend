import mongoose from 'mongoose';
import {
    AvatarFrame,
    User,
    GachaItem,
    MysteryBox,
    BossCollection,
    GachaWeeklyEvent,
    QuizEvent,
} from '../../models';

describe('V3.3 AvatarFrame & WeeklyRewardPool Schemas', () => {
    const dummyId = new mongoose.Types.ObjectId();

    describe('AvatarFrame Model', () => {
        it('validates a valid AvatarFrame document and applies safe defaults', () => {
            const frame = new AvatarFrame({
                frameId: 'frame_chest_emerald',
                name: 'Sắc Ngọc Bích',
                rarity: 'common',
                sourcePool: 'chest',
                visualMode: 'solid',
                colors: ['#10B981'],
            });

            expect(frame.validateSync()).toBeUndefined();
            expect(frame.description).toBe('');
            expect(frame.animationType).toBe('none');
            expect(frame.isActive).toBe(true);
            expect(frame.order).toBe(0);
            expect(frame.exclusiveBoxId).toBeUndefined();
        });

        it('fails validation when required fields are missing or enum values are invalid', () => {
            const emptyFrame = new AvatarFrame({});
            const err = emptyFrame.validateSync();
            expect(err).toBeDefined();
            expect(err?.errors.frameId).toBeDefined();
            expect(err?.errors.name).toBeDefined();
            expect(err?.errors.rarity).toBeDefined();
            expect(err?.errors.sourcePool).toBeDefined();
            expect(err?.errors.visualMode).toBeDefined();

            const badEnumFrame = new AvatarFrame({
                frameId: 'bad_enum',
                name: 'Bad Enum',
                rarity: 'mythic',
                sourcePool: 'shop',
                visualMode: 'solid',
            });
            const badErr = badEnumFrame.validateSync();
            expect(badErr?.errors.rarity).toBeDefined();
            expect(badErr?.errors.sourcePool).toBeDefined();
        });

        it('declares required unique, compound, and sparse indexes', () => {
            const indexes = AvatarFrame.schema.indexes();
            const hasFrameIdUnique = indexes.some(
                ([fields, opts]) => fields.frameId === 1 && opts?.unique === true
            );
            const hasPoolCompound = indexes.some(
                ([fields]) =>
                    fields.sourcePool === 1 && fields.rarity === 1 && fields.isActive === 1
            );
            const hasExclusiveBoxSparseUnique = indexes.some(
                ([fields, opts]) =>
                    fields.exclusiveBoxId === 1 &&
                    opts?.unique === true &&
                    opts?.sparse === true
            );

            expect(hasFrameIdUnique).toBe(true);
            expect(hasPoolCompound).toBe(true);
            expect(hasExclusiveBoxSparseUnique).toBe(true);
        });
    });

    describe('Backward-compatible model extensions', () => {
        it('declares unlockedAvatarFrames index on User', () => {
            const indexes = User.schema.indexes();
            const hasUnlockedFramesIndex = indexes.some(
                ([fields]) => fields.unlockedAvatarFrames === 1
            );
            expect(hasUnlockedFramesIndex).toBe(true);
        });

        it('defaults new frame fields to null while accepting frame values', () => {
            const gachaItem = new GachaItem({
                name: 'Key 3',
                type: 'coins',
                rarity: 'rare',
                probability: 10,
                createdBy: dummyId,
            });
            expect(gachaItem.validateSync()).toBeUndefined();
            expect(gachaItem.rewardFrameId).toBeNull();

            const box = new MysteryBox({
                name: 'Rương Ngọc',
                description: 'Mô tả',
                itemType: 'box_emerald',
                rarity: 'common',
                createdBy: dummyId,
            });
            expect(box.validateSync()).toBeUndefined();
            expect(box.frameDrop).toBeNull();

            const boxWithFrame = new MysteryBox({
                name: 'Rương Ngọc 2',
                description: 'Mô tả',
                itemType: 'box_emerald_2',
                rarity: 'rare',
                frameDrop: { frameId: 'frame_chest_emerald', dropChance: 14 },
                createdBy: dummyId,
            });
            expect(boxWithFrame.validateSync()).toBeUndefined();
            expect(boxWithFrame.frameDrop?.frameId).toBe('frame_chest_emerald');
            expect(boxWithFrame.frameDrop?.dropChance).toBe(14);

            const collection = new BossCollection({
                title: 'Bộ Sưu Tập 1',
                month: 10,
                year: 2026,
            });
            expect(collection.validateSync()).toBeUndefined();
            expect(collection.rewardFrameId).toBeNull();
        });

        it('supports optional frame snapshot in GachaWeeklyEvent & QuizEvent weeklyRewards', () => {
            const frameSnap = {
                frameId: 'frame_event_top1',
                name: 'Vương Miện Tri Thức',
                rarity: 'legend' as const,
                visualMode: 'animated' as const,
                colors: ['#F59E0B', '#EF4444', '#FDE047'],
                animationType: 'spin' as const,
            };
            const tierWithFrame = {
                box: { name: 'Rương Huyền Thoại', rarity: 'legendary' },
                coins: 500,
                xp: 300,
                tickets: 3,
                frame: frameSnap,
            };
            const tierWithoutFrame = {
                box: { name: 'Rương Thường', rarity: 'common' },
                coins: 100,
                xp: 50,
                tickets: 1,
            };

            const gachaWeekly = new GachaWeeklyEvent({
                weekStart: '2026-10-12',
                weekEnd: '2026-10-18',
                weeklyRewards: {
                    top1: tierWithFrame,
                    top2: tierWithoutFrame,
                    top3: tierWithoutFrame,
                },
            });
            expect(gachaWeekly.validateSync()).toBeUndefined();
            expect(gachaWeekly.weeklyRewards?.top1.frame?.frameId).toBe('frame_event_top1');
            expect(gachaWeekly.weeklyRewards?.top2.frame).toBeNull();

            const quizEvent = new QuizEvent({
                title: 'Quiz Tuần 1',
                startTime: new Date(),
                endTime: new Date(Date.now() + 86400000),
                isWeekly: true,
                weekStart: '2026-10-12',
                weekEnd: '2026-10-18',
                weeklyRewards: {
                    top1: tierWithFrame,
                    top2: tierWithoutFrame,
                    top3: tierWithoutFrame,
                },
            });
            expect(quizEvent.validateSync()).toBeUndefined();
            expect(quizEvent.weeklyRewards?.top1.frame?.frameId).toBe('frame_event_top1');
            expect(quizEvent.weeklyRewards?.top2.frame).toBeNull();
        });
    });
});
