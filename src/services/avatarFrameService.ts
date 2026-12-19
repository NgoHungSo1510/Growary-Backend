import mongoose from 'mongoose';
import { AvatarFrame, BossCollection, GachaItem, MysteryBox, SystemConfig, User } from '../models';
import type { IAvatarFrame } from '../models/AvatarFrame';
import type { IUser } from '../models/User';
import type {
    AvatarFrameConversionRewardDTO, AvatarFrameDTO, AvatarFrameDuplicateConfigDTO,
    AvatarFrameRarity, AvatarFrameSourcePool, GrantAvatarFrameResultDTO,
} from '../shared/avatarFrame';
import { escapeRegex } from '../constants';
import { AppError } from '../middleware/errorHandler';
import { processLevelUp } from './levelService';
import { notifyRewardReceived } from './rewardNotificationService';

/** SystemConfig key storing per-rarity duplicate avatar frame conversion rewards. */
export const DUPLICATE_CONFIG_KEY = 'avatar_frame_duplicate_config';

/** Default coins/tickets/XP granted when a user receives a duplicate avatar frame. */
export const DEFAULT_DUPLICATE_CONVERSION_CONFIG: AvatarFrameDuplicateConfigDTO = {
    common: { coins: 150, tickets: 0, xp: 50 },
    rare: { coins: 350, tickets: 1, xp: 100 },
    epic: { coins: 800, tickets: 2, xp: 250 },
    legend: { coins: 2000, tickets: 5, xp: 600 },
};

const DEFAULT_BOX_FRAME_DROP_BY_RARITY: Record<string, number> = {
    common: 8,
    rare: 14,
    epic: 22,
    legendary: 35,
};

export type CreateAvatarFrameInput = Omit<
    AvatarFrameDTO,
    '_id' | 'exclusiveBoxName' | 'ownerCount' | 'ownerPercent' | 'isOwned' | 'description' | 'animationType' | 'isActive' | 'order'
> & { description?: string; animationType?: AvatarFrameDTO['animationType']; isActive?: boolean; order?: number };

export type UpdateAvatarFrameInput = Partial<Omit<CreateAvatarFrameInput, 'frameId' | 'badgeIcon' | 'themeTag'>> & {
    badgeIcon?: string | null;
    themeTag?: string | null;
};

const normalizeReward = (
    raw: Partial<AvatarFrameConversionRewardDTO> | undefined,
    fb: AvatarFrameConversionRewardDTO
): AvatarFrameConversionRewardDTO => ({
    coins: typeof raw?.coins === 'number' && raw.coins >= 0 ? Math.floor(raw.coins) : fb.coins,
    tickets: typeof raw?.tickets === 'number' && raw.tickets >= 0 ? Math.floor(raw.tickets) : fb.tickets,
    xp: typeof raw?.xp === 'number' && raw.xp >= 0 ? Math.floor(raw.xp) : fb.xp,
});

const normalizeDupConfig = (raw: Partial<AvatarFrameDuplicateConfigDTO> | null): AvatarFrameDuplicateConfigDTO => ({
    common: normalizeReward(raw?.common, DEFAULT_DUPLICATE_CONVERSION_CONFIG.common),
    rare: normalizeReward(raw?.rare, DEFAULT_DUPLICATE_CONVERSION_CONFIG.rare),
    epic: normalizeReward(raw?.epic, DEFAULT_DUPLICATE_CONVERSION_CONFIG.epic),
    legend: normalizeReward(raw?.legend, DEFAULT_DUPLICATE_CONVERSION_CONFIG.legend),
});

type FrameDocLike = Pick<
    IAvatarFrame,
    '_id' | 'frameId' | 'name' | 'description' | 'rarity' | 'sourcePool' | 'visualMode' | 'colors' | 'animationType' | 'badgeIcon' | 'themeTag' | 'exclusiveBoxId' | 'isActive' | 'order'
>;

const toFrameDTO = (
    doc: FrameDocLike,
    extras?: { ownerCount?: number; ownerPercent?: number; isOwned?: boolean; exclusiveBoxName?: string | null }
): AvatarFrameDTO => ({
    ...(doc._id ? { _id: String(doc._id) } : {}),
    frameId: doc.frameId,
    name: doc.name,
    description: doc.description ?? '',
    rarity: doc.rarity,
    sourcePool: doc.sourcePool,
    visualMode: doc.visualMode,
    colors: Array.isArray(doc.colors) && doc.colors.length > 0 ? doc.colors : ['#6366F1'],
    animationType: doc.animationType ?? 'none',
    ...(doc.badgeIcon ? { badgeIcon: doc.badgeIcon } : {}),
    ...(doc.themeTag ? { themeTag: doc.themeTag } : {}),
    exclusiveBoxId: doc.exclusiveBoxId ? String(doc.exclusiveBoxId) : null,
    isActive: doc.isActive ?? true,
    order: doc.order ?? 0,
    ...extras,
});

const sendFrameNotification = (userId: string, title: string, message: string, relatedId: string): Promise<void> =>
    notifyRewardReceived({ userId, title, message, relatedId });

const buildFallbackFrameDTO = (frameId: string): AvatarFrameDTO => ({
    frameId, name: frameId.startsWith('frame_season_') ? 'Khung Sổ Sứ Mệnh' : frameId,
    description: 'Khung Avatar Sổ Sứ Mệnh', rarity: frameId.includes('elite') ? 'epic' : 'common',
    sourcePool: 'season_pass', visualMode: 'themed', colors: ['#F59E0B', '#6366F1', '#EC4899'],
    animationType: 'none', badgeIcon: '👑', exclusiveBoxId: null, isActive: true, order: 999,
});

const resolveUserByIdOrEmail = async (userIdOrEmail: string): Promise<IUser> => {
    const trimmed = userIdOrEmail.trim();
    if (mongoose.Types.ObjectId.isValid(trimmed)) { const byId = await User.findById(trimmed); if (byId) return byId; }
    const byIdentity = await User.findOne({ $or: [{ email: trimmed.toLowerCase() }, { username: new RegExp(`^${escapeRegex(trimmed)}$`, 'i') }] });
    if (!byIdentity) throw new AppError(404, `Không tìm thấy người dùng "${trimmed}"`, 'USER_NOT_FOUND');
    return byIdentity;
};

const assertExclusiveBoxAvailable = async (
    boxId: string,
    sourcePool: AvatarFrameSourcePool,
    excludeFilter?: Record<string, unknown>
): Promise<void> => {
    if (sourcePool !== 'chest') {
        throw new AppError(400, 'Chỉ khung thuộc pool Rương (chest) mới được gắn độc quyền cho Rương bí ẩn', 'INVALID_FRAME_POOL');
    }
    if (!mongoose.Types.ObjectId.isValid(boxId)) throw new AppError(400, 'ID Rương không hợp lệ', 'INVALID_BOX_ID');
    const conflict = await AvatarFrame.findOne({ exclusiveBoxId: boxId, ...excludeFilter });
    if (conflict) throw new AppError(409, `Rương này đã được gắn độc quyền với khung "${conflict.name}"`, 'EXCLUSIVE_BOX_CONFLICT');
};

/** Retrieve duplicate frame conversion config from SystemConfig (falling back to defaults). @returns Per-rarity conversion rewards */
export async function getDuplicateConversionConfig(): Promise<AvatarFrameDuplicateConfigDTO> {
    if (!SystemConfig || typeof SystemConfig.findOne !== 'function') return DEFAULT_DUPLICATE_CONVERSION_CONFIG;
    const doc = await SystemConfig.findOne({ key: DUPLICATE_CONFIG_KEY });
    if (!doc?.value) return DEFAULT_DUPLICATE_CONVERSION_CONFIG;
    try {
        return normalizeDupConfig(JSON.parse(doc.value) as Partial<AvatarFrameDuplicateConfigDTO>);
    } catch {
        return DEFAULT_DUPLICATE_CONVERSION_CONFIG;
    }
}

/** Persist updated duplicate frame conversion rewards per rarity in SystemConfig. @param config - Per-rarity rewards @returns Normalized config */
export async function updateDuplicateConversionConfig(config: AvatarFrameDuplicateConfigDTO): Promise<AvatarFrameDuplicateConfigDTO> {
    const normalized = normalizeDupConfig(config);
    await SystemConfig.findOneAndUpdate({ key: DUPLICATE_CONFIG_KEY }, { $set: { value: JSON.stringify(normalized) } }, { upsert: true, new: true });
    return normalized;
}

/** Aggregate how many standard users own each avatar frame along with total user count. @returns Total users and map of frameId -> count */
export async function getFrameOwnershipCounts(): Promise<{ totalUsers: number; counts: Record<string, number> }> {
    const [totalUsers, rows] = await Promise.all([
        User.countDocuments({ role: 'user' }),
        User.aggregate<{ _id: string; count: number }>([
            { $match: { role: 'user' } },
            { $unwind: '$unlockedAvatarFrames' },
            { $group: { _id: '$unlockedAvatarFrames', count: { $sum: 1 } } },
        ]),
    ]);
    const counts: Record<string, number> = {};
    for (const row of rows) if (row._id) counts[row._id] = row.count;
    return { totalUsers, counts };
}

/** List all avatar frames for Admin with ownership statistics and duplicate config. @param filter - Optional pool/rarity/search filters @returns Frame DTOs, totalUsers, duplicateConfig */
export async function listAllFramesForAdmin(filter?: {
    sourcePool?: AvatarFrameSourcePool;
    rarity?: AvatarFrameRarity;
    search?: string;
}): Promise<{ frames: AvatarFrameDTO[]; totalUsers: number; duplicateConfig: AvatarFrameDuplicateConfigDTO }> {
    const query: Record<string, unknown> = {};
    if (filter?.sourcePool) query.sourcePool = filter.sourcePool;
    if (filter?.rarity) query.rarity = filter.rarity;
    if (filter?.search?.trim()) {
        const safe = escapeRegex(filter.search.trim());
        query.$or = [{ name: { $regex: safe, $options: 'i' } }, { frameId: { $regex: safe, $options: 'i' } }];
    }
    const [docs, ownership, duplicateConfig] = await Promise.all([
        AvatarFrame.find(query).sort({ sourcePool: 1, order: 1, createdAt: 1 }),
        getFrameOwnershipCounts(),
        getDuplicateConversionConfig(),
    ]);
    const boxIds = docs.map((d) => d.exclusiveBoxId).filter((id): id is mongoose.Types.ObjectId => Boolean(id));
    const boxMap = new Map<string, string>();
    if (boxIds.length > 0 && MysteryBox && typeof MysteryBox.find === 'function') {
        const boxes = await MysteryBox.find({ _id: { $in: boxIds } }).select('_id name');
        for (const box of boxes) boxMap.set(String(box._id), box.name);
    }
    const frames = docs.map((doc) => {
        const ownerCount = ownership.counts[doc.frameId] ?? 0;
        const ownerPercent = ownership.totalUsers > 0 ? Number(((ownerCount / ownership.totalUsers) * 100).toFixed(1)) : 0;
        const exclusiveBoxName = doc.exclusiveBoxId ? boxMap.get(String(doc.exclusiveBoxId)) ?? null : null;
        return toFrameDTO(doc, { ownerCount, ownerPercent, exclusiveBoxName });
    });
    return { frames, totalUsers: ownership.totalUsers, duplicateConfig };
}

/** List all active frames for a user annotated with ownership & equipped state. @param userId - Target user ID @returns Frames, unlockedFrameIds, equippedFrameId, duplicateConfig */
export async function listFramesForUser(userId: string): Promise<{
    frames: AvatarFrameDTO[];
    unlockedFrameIds: string[];
    equippedFrameId: string | null;
    duplicateConfig: AvatarFrameDuplicateConfigDTO;
}> {
    const user = await User.findById(userId).select('unlockedAvatarFrames avatarFrame');
    if (!user) throw new AppError(404, 'Không tìm thấy người dùng', 'USER_NOT_FOUND');
    const unlockedIds = user.unlockedAvatarFrames ?? [];
    const unlockedSet = new Set(unlockedIds);
    const [docs, duplicateConfig] = await Promise.all([
        AvatarFrame.find({ isActive: true }).sort({ sourcePool: 1, order: 1, createdAt: 1 }),
        getDuplicateConversionConfig(),
    ]);
    const catalogIds = new Set(docs.map((d) => d.frameId));
    const frames: AvatarFrameDTO[] = docs.map((doc) => toFrameDTO(doc, { isOwned: unlockedSet.has(doc.frameId) }));
    for (const legacyId of unlockedIds) {
        if (!catalogIds.has(legacyId)) frames.push({ ...buildFallbackFrameDTO(legacyId), isOwned: true });
    }
    return { frames, unlockedFrameIds: unlockedIds, equippedFrameId: user.avatarFrame ?? null, duplicateConfig };
}

/** Pick an active `'event'`-pool frame with the fewest owners (0-owner first), excluding chest/gacha/vip pools, with soft fallback if exclusions empty the pool. @param preferredRarities - Eligible rarities @param excludeFrameIds - Optional soft-excluded frame IDs @returns Chosen frame or null */
export async function pickLeastOwnedEventFrame(
    preferredRarities?: AvatarFrameRarity[],
    excludeFrameIds?: Iterable<string>
): Promise<AvatarFrameDTO | null> {
    if (!AvatarFrame || typeof AvatarFrame.find !== 'function') return null;
    const baseQuery: Record<string, unknown> = { sourcePool: 'event', isActive: true };
    if (preferredRarities && preferredRarities.length > 0) baseQuery.rarity = { $in: preferredRarities };
    const excludeList = excludeFrameIds
        ? Array.from(new Set(Array.from(excludeFrameIds).map((id) => String(id).trim()).filter(Boolean)))
        : [];

    let candidates = await AvatarFrame.find(
        excludeList.length > 0 ? { ...baseQuery, frameId: { $nin: excludeList } } : baseQuery
    );
    if ((!candidates || candidates.length === 0) && excludeList.length > 0) {
        candidates = await AvatarFrame.find(baseQuery);
    }
    if (!candidates || candidates.length === 0) return null;

    const { counts } = await getFrameOwnershipCounts();
    let minCount = Infinity;
    for (const c of candidates) {
        const count = counts[c.frameId] ?? 0;
        if (count < minCount) minCount = count;
    }
    const tied = candidates.filter((c) => (counts[c.frameId] ?? 0) === minCount);
    const chosen = tied[Math.floor(Math.random() * tied.length)];
    return toFrameDTO(chosen, { ownerCount: minCount });
}

/** Atomically grant a frame to a user, or convert duplicates into coins/tickets/XP + mailbox notice. @param userId - Recipient user ID @param frameId - Frame ID @param sourceLabel - Reward source label @param options - Optional flags @returns Grant result */
export async function grantAvatarFrameToUser(
    userId: string,
    frameId: string,
    sourceLabel: string,
    options?: { skipNotification?: boolean }
): Promise<GrantAvatarFrameResultDTO> {
    const frameDoc = AvatarFrame && typeof AvatarFrame.findOne === 'function' ? await AvatarFrame.findOne({ frameId }) : null;
    const frameDto = frameDoc ? toFrameDTO(frameDoc) : buildFallbackFrameDTO(frameId);

    const newlyGranted = await User.findOneAndUpdate(
        { _id: userId, unlockedAvatarFrames: { $ne: frameId } },
        { $addToSet: { unlockedAvatarFrames: frameId } },
        { new: true }
    );
    if (newlyGranted) {
        if (!options?.skipNotification) {
            await sendFrameNotification(userId, '🖼️ Mở khóa Khung Avatar mới!', `Bạn nhận được khung "${frameDto.name}" từ ${sourceLabel}. Vào Hồ sơ để trang bị ngay!`, frameId);
        }
        return { frame: frameDto, granted: true, convertedDuplicate: false };
    }
    const existing = await User.findById(userId).select('_id');
    if (!existing) throw new AppError(404, 'Không tìm thấy người dùng', 'USER_NOT_FOUND');

    const dupConfig = await getDuplicateConversionConfig();
    const reward = dupConfig[frameDto.rarity] ?? DEFAULT_DUPLICATE_CONVERSION_CONFIG[frameDto.rarity];
    const incFields: Record<string, number> = {};
    if (reward.coins > 0) incFields.coins = reward.coins;
    if (reward.tickets > 0) incFields.gachaTickets = reward.tickets;
    if (reward.xp > 0) { incFields.currentPoints = reward.xp; incFields.totalPointsEarned = reward.xp; }
    if (Object.keys(incFields).length > 0) await User.findByIdAndUpdate(userId, { $inc: incFields });
    if (reward.xp > 0) {
        const userForXp = await User.findById(userId);
        if (userForXp) {
            await processLevelUp(userForXp, reward.xp);
            if (typeof userForXp.save === 'function') await userForXp.save();
        }
    }
    if (!options?.skipNotification) {
        const parts = [reward.coins > 0 ? `+${reward.coins} Xu` : '', reward.tickets > 0 ? `+${reward.tickets} Vé Gacha` : '', reward.xp > 0 ? `+${reward.xp} EXP` : ''].filter(Boolean);
        await sendFrameNotification(userId, '♻️ Quy đổi Khung Avatar trùng', `Bạn đã sở hữu khung "${frameDto.name}" (${sourceLabel}). Hệ thống quy đổi thành: ${parts.join(', ') || '0 Xu'}.`, frameId);
    }
    return { frame: frameDto, granted: false, convertedDuplicate: true, conversion: reward };
}

/** Admin helper to grant a frame to a user resolved by ObjectId, email, or username. @param params - userIdOrEmail, frameId, optional reason @returns User summary and grant result */
export async function adminGrantAvatarFrame(params: {
    userIdOrEmail: string;
    frameId: string;
    reason?: string;
}): Promise<{ user: { _id: string; username: string; email: string }; result: GrantAvatarFrameResultDTO }> {
    const user = await resolveUserByIdOrEmail(params.userIdOrEmail);
    if (!params.frameId.startsWith('frame_season_')) {
        const frame = await AvatarFrame.findOne({ frameId: params.frameId });
        if (!frame) throw new AppError(404, 'Không tìm thấy khung avatar', 'FRAME_NOT_FOUND');
    }
    const label = params.reason ? `Quà Admin (${params.reason})` : 'Quà tặng từ Admin';
    const result = await grantAvatarFrameToUser(String(user._id), params.frameId, label);
    return { user: { _id: String(user._id), username: user.username, email: user.email }, result };
}

/** Revoke a frame from a user and clear active avatarFrame if currently equipped. @param params - userIdOrEmail and frameId @returns Revoke summary */
export async function revokeAvatarFrameFromUser(params: {
    userIdOrEmail: string;
    frameId: string;
}): Promise<{ user: { _id: string; username: string; email: string }; frameId: string; unequipped: boolean }> {
    const user = await resolveUserByIdOrEmail(params.userIdOrEmail);
    await User.updateOne({ _id: user._id }, { $pull: { unlockedAvatarFrames: params.frameId } });
    const unequipRes = await User.updateOne({ _id: user._id, avatarFrame: params.frameId }, { $set: { avatarFrame: null } });
    return { user: { _id: String(user._id), username: user.username, email: user.email }, frameId: params.frameId, unequipped: (unequipRes?.modifiedCount ?? 0) > 0 };
}

/** Equip an unlocked avatar frame for a user, or pass `null` to unequip. @param userId - User ID @param frameId - Frame ID or null @returns Updated avatarFrame */
export async function equipAvatarFrame(userId: string, frameId: string | null): Promise<{ avatarFrame: string | null }> {
    if (frameId !== null) {
        const user = await User.findById(userId);
        if (!user) throw new AppError(404, 'Không tìm thấy người dùng', 'USER_NOT_FOUND');
        if (!(user.unlockedAvatarFrames ?? []).includes(frameId)) {
            throw new AppError(403, 'Bạn chưa mở khóa khung avatar này', 'FRAME_LOCKED');
        }
    }
    const updated = await User.findByIdAndUpdate(userId, { $set: { avatarFrame: frameId } }, { new: true });
    if (!updated) throw new AppError(404, 'Không tìm thấy người dùng', 'USER_NOT_FOUND');
    return { avatarFrame: updated.avatarFrame ?? null };
}

const syncMysteryBoxFrameDropFromFrame = async (boxId: string, frameId: string): Promise<void> => {
    if (!MysteryBox || typeof MysteryBox.updateOne !== 'function') return;
    const box = typeof MysteryBox.findById === 'function' ? await MysteryBox.findById(boxId) : null;
    const existingChance = box?.frameDrop?.dropChance;
    const defaultChance = DEFAULT_BOX_FRAME_DROP_BY_RARITY[String(box?.rarity ?? 'common').toLowerCase()] ?? 8;
    const dropChance = typeof existingChance === 'number' && existingChance > 0 ? existingChance : defaultChance;
    await MysteryBox.updateOne({ _id: boxId }, { $set: { frameDrop: { frameId, dropChance } } });
};

/** Sync exclusive MysteryBox linkage on an AvatarFrame (400 non-chest, 409 conflict, `$unset` when clearing). @param frameId - Frame ID @param boxId - Box ID or null @param excludeOrOptions - Optional doc _id to exclude or options */
export async function syncMysteryBoxExclusiveFrame(
    frameId: string,
    boxId: string | null,
    excludeOrOptions?: string | { excludeFrameDocId?: string; replaceBoxPriorFrame?: boolean }
): Promise<void> {
    if (!boxId) {
        await AvatarFrame.updateOne({ frameId }, { $unset: { exclusiveBoxId: 1 } });
        return;
    }
    const excludeFrameDocId = typeof excludeOrOptions === 'string' ? excludeOrOptions : excludeOrOptions?.excludeFrameDocId;
    const replaceBoxPriorFrame = typeof excludeOrOptions === 'object' ? Boolean(excludeOrOptions?.replaceBoxPriorFrame) : false;

    if (!mongoose.Types.ObjectId.isValid(boxId)) throw new AppError(400, 'ID Rương không hợp lệ', 'INVALID_BOX_ID');
    const frame = await AvatarFrame.findOne({ frameId });
    if (!frame) throw new AppError(404, 'Không tìm thấy khung avatar', 'FRAME_NOT_FOUND');
    if (frame.sourcePool !== 'chest') {
        throw new AppError(400, 'Chỉ khung thuộc pool Rương (chest) mới được gắn độc quyền cho Rương bí ẩn', 'INVALID_FRAME_POOL');
    }
    if (frame.exclusiveBoxId && String(frame.exclusiveBoxId) !== String(boxId)) {
        throw new AppError(409, `Khung "${frame.name}" đã được gắn độc quyền cho Rương khác`, 'EXCLUSIVE_BOX_CONFLICT');
    }
    const box = await MysteryBox.findById(boxId);
    if (!box) throw new AppError(404, 'Không tìm thấy Rương bí ẩn', 'BOX_NOT_FOUND');
    if (replaceBoxPriorFrame) {
        await AvatarFrame.updateMany({ exclusiveBoxId: boxId, frameId: { $ne: frameId } }, { $unset: { exclusiveBoxId: 1 } });
    } else {
        await assertExclusiveBoxAvailable(boxId, frame.sourcePool, excludeFrameDocId ? { _id: { $ne: excludeFrameDocId } } : { frameId: { $ne: frameId } });
    }
    await AvatarFrame.updateOne({ _id: frame._id }, { $set: { exclusiveBoxId: boxId } });
}

/** Validate chest frame eligibility for a MysteryBox before creating or updating it. @param frameId - Candidate frame ID @param targetBoxId - Box ID being edited or null for new box */
export async function assertMysteryBoxFrameDropAvailable(frameId: string, targetBoxId?: string | null): Promise<void> {
    const frame = await AvatarFrame.findOne({ frameId });
    if (!frame) throw new AppError(404, 'Không tìm thấy khung avatar', 'FRAME_NOT_FOUND');
    if (frame.sourcePool !== 'chest') {
        throw new AppError(400, 'Chỉ khung thuộc pool Rương (chest) mới được gắn độc quyền cho Rương bí ẩn', 'INVALID_FRAME_POOL');
    }
    if (frame.exclusiveBoxId && (!targetBoxId || String(frame.exclusiveBoxId) !== String(targetBoxId))) {
        throw new AppError(409, `Khung "${frame.name}" đã được gắn độc quyền cho Rương khác`, 'EXCLUSIVE_BOX_CONFLICT');
    }
}

/** Validate target chest frame with zero writes, unset any prior frame on the box first (avoiding E11000), then set the new exclusiveBoxId. @param boxId - MysteryBox ID @param frameId - Selected chest frameId or null/undefined to clear */
export async function syncMysteryBoxFrameDropAssignment(boxId: string, frameId?: string | null): Promise<void> {
    if (!frameId) {
        await AvatarFrame.updateMany({ exclusiveBoxId: boxId }, { $unset: { exclusiveBoxId: 1 } });
        return;
    }
    await syncMysteryBoxExclusiveFrame(frameId, boxId, { replaceBoxPriorFrame: true });
}

/** Create a new AvatarFrame catalog entry, omitting exclusiveBoxId when empty and syncing MysteryBox.frameDrop. @param payload - Frame creation payload @returns Created AvatarFrameDTO */
export async function createAvatarFrame(payload: CreateAvatarFrameInput): Promise<AvatarFrameDTO> {
    const existing = await AvatarFrame.findOne({ frameId: payload.frameId });
    if (existing) throw new AppError(409, `Mã khung "${payload.frameId}" đã tồn tại`, 'FRAME_ID_EXISTS');
    if (payload.exclusiveBoxId) await assertExclusiveBoxAvailable(payload.exclusiveBoxId, payload.sourcePool);

    const { exclusiveBoxId, ...rest } = payload;
    const created = await AvatarFrame.create({
        ...rest,
        description: rest.description ?? '',
        animationType: rest.animationType ?? 'none',
        isActive: rest.isActive ?? true,
        order: rest.order ?? 0,
        ...(exclusiveBoxId ? { exclusiveBoxId } : {}),
    });
    if (exclusiveBoxId) await syncMysteryBoxFrameDropFromFrame(exclusiveBoxId, created.frameId);
    return toFrameDTO(created);
}

/** Update an AvatarFrame entry, syncing MysteryBox.frameDrop and using `$unset` when clearing `exclusiveBoxId`. @param id - Document ObjectId @param payload - Partial update fields @returns Updated AvatarFrameDTO */
export async function updateAvatarFrame(id: string, payload: UpdateAvatarFrameInput): Promise<AvatarFrameDTO> {
    if (!mongoose.Types.ObjectId.isValid(id)) throw new AppError(400, 'ID khung không hợp lệ', 'INVALID_FRAME_ID');
    const existing = await AvatarFrame.findById(id);
    if (!existing) throw new AppError(404, 'Không tìm thấy khung avatar', 'FRAME_NOT_FOUND');

    const targetPool = payload.sourcePool ?? existing.sourcePool;
    const setFields: Record<string, unknown> = {};
    const unsetFields: Record<string, 1> = {};
    for (const key of ['name', 'description', 'rarity', 'sourcePool', 'visualMode', 'colors', 'animationType', 'isActive', 'order'] as const) {
        if (payload[key] !== undefined) setFields[key] = payload[key];
    }
    for (const key of ['badgeIcon', 'themeTag'] as const) {
        if (payload[key] !== undefined) {
            const trimmed = typeof payload[key] === 'string' ? payload[key].trim() : '';
            if (trimmed) setFields[key] = trimmed;
            else unsetFields[key] = 1;
        }
    }
    let clearedBoxId: mongoose.Types.ObjectId | null = null;
    let linkedBoxId: string | null = null;
    if (payload.exclusiveBoxId !== undefined) {
        if (payload.exclusiveBoxId) {
            await assertExclusiveBoxAvailable(payload.exclusiveBoxId, targetPool, { _id: { $ne: id } });
            setFields.exclusiveBoxId = payload.exclusiveBoxId;
            linkedBoxId = payload.exclusiveBoxId;
            if (existing.exclusiveBoxId && String(existing.exclusiveBoxId) !== payload.exclusiveBoxId) clearedBoxId = existing.exclusiveBoxId;
        } else {
            unsetFields.exclusiveBoxId = 1;
            if (existing.exclusiveBoxId) clearedBoxId = existing.exclusiveBoxId;
        }
    } else if (targetPool !== 'chest' && existing.exclusiveBoxId) {
        unsetFields.exclusiveBoxId = 1;
        clearedBoxId = existing.exclusiveBoxId;
    }

    const updateOp: Record<string, unknown> = {};
    if (Object.keys(setFields).length > 0) updateOp.$set = setFields;
    if (Object.keys(unsetFields).length > 0) updateOp.$unset = unsetFields;

    const updated = await AvatarFrame.findByIdAndUpdate(id, updateOp, { new: true, runValidators: true });
    if (!updated) throw new AppError(404, 'Không tìm thấy khung avatar', 'FRAME_NOT_FOUND');
    if (clearedBoxId && MysteryBox && typeof MysteryBox.updateOne === 'function') {
        await MysteryBox.updateOne({ _id: clearedBoxId, 'frameDrop.frameId': existing.frameId }, { $set: { frameDrop: null } });
    }
    if (linkedBoxId) await syncMysteryBoxFrameDropFromFrame(linkedBoxId, updated.frameId);
    return toFrameDTO(updated);
}

/** Delete an AvatarFrame from the catalog and cascade cleanup across Users, MysteryBoxes, GachaItems, and BossCollections. @param id - Document ObjectId @returns Deleted frameId */
export async function deleteAvatarFrame(id: string): Promise<{ deletedFrameId: string }> {
    if (!mongoose.Types.ObjectId.isValid(id)) throw new AppError(400, 'ID khung không hợp lệ', 'INVALID_FRAME_ID');
    const deleted = await AvatarFrame.findByIdAndDelete(id);
    if (!deleted) throw new AppError(404, 'Không tìm thấy khung avatar', 'FRAME_NOT_FOUND');
    const tasks: Promise<unknown>[] = [
        User.updateMany({ unlockedAvatarFrames: deleted.frameId }, { $pull: { unlockedAvatarFrames: deleted.frameId } }),
        User.updateMany({ avatarFrame: deleted.frameId }, { $set: { avatarFrame: null } }),
    ];
    if (MysteryBox && typeof MysteryBox.updateMany === 'function') {
        tasks.push(MysteryBox.updateMany({ 'frameDrop.frameId': deleted.frameId }, { $set: { frameDrop: null } }));
    }
    if (GachaItem && typeof GachaItem.updateMany === 'function') {
        tasks.push(GachaItem.updateMany({ rewardFrameId: deleted.frameId }, { $unset: { rewardFrameId: 1 } }));
    }
    if (BossCollection && typeof BossCollection.updateMany === 'function') {
        tasks.push(BossCollection.updateMany({ rewardFrameId: deleted.frameId }, { $unset: { rewardFrameId: 1 } }));
    }
    await Promise.all(tasks);
    return { deletedFrameId: deleted.frameId };
}
