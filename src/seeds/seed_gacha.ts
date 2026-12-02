import mongoose, { Types } from 'mongoose';
import dotenv from 'dotenv';
import { GachaItem, MysteryBox, SpecialItem, User } from '../models';
import type { GachaItemType, GachaRarity } from '../shared/gacha';

dotenv.config();

interface SeedItemSpec {
    name: string;
    description: string;
    type: GachaItemType;
    value?: number;
    quantity?: number;
    boxItemType?: string;
    boxFallbackRarity?: 'common' | 'rare' | 'epic' | 'legendary';
    specialType?: string;
    specialValue?: number;
    rewardForm?: 'full' | 'fragment';
    rarity: GachaRarity;
    probability: number;
    tier: number;
}

const TEN_TIER_WHEEL_SPECS: SeedItemSpec[] = [
    // TIER 1 (sum = 100)
    { name: '15 Xu Khởi Đầu', description: 'Nhận ngay 15 Xu', type: 'coins', value: 15, rarity: 'normal', probability: 35, tier: 1 },
    { name: '10 EXP Khởi Đầu', description: 'Nhận ngay 10 EXP', type: 'xp', value: 10, rarity: 'normal', probability: 25, tier: 1 },
    { name: 'Mảnh Sách EXP Nhỏ x2', description: '2 mảnh Sách EXP Nhỏ vào Kho', type: 'special_item', specialType: 'exp', specialValue: 100, rewardForm: 'fragment', quantity: 2, rarity: 'normal', probability: 15, tier: 1 },
    { name: 'Mảnh Vé Giảm Giá 3k x2', description: '2 mảnh Vé Giảm Giá 3k vào Kho', type: 'special_item', specialType: 'discount_3k', rewardForm: 'fragment', quantity: 2, rarity: 'rare', probability: 14, tier: 1 },
    { name: 'Rương Tân Thủ', description: 'Rương sơ cấp cất thẳng vào Kho', type: 'mystery_box', boxItemType: 'box_common_1', boxFallbackRarity: 'common', quantity: 1, rarity: 'epic', probability: 8, tier: 1 },
    { name: 'Chìa Khóa Tầng 2 (1 Vé)', description: 'Trúng để thăng Tầng 2!', type: 'tickets', value: 1, rarity: 'legend', probability: 3, tier: 1 },

    // TIER 2 (sum = 100)
    { name: '25 Xu Tầng 2', description: 'Nhận ngay 25 Xu', type: 'coins', value: 25, rarity: 'normal', probability: 30, tier: 2 },
    { name: 'Mảnh Túi Xu Lẻ x2', description: '2 mảnh Túi Xu Lẻ vào Kho', type: 'special_item', specialType: 'coin', specialValue: 100, rewardForm: 'fragment', quantity: 2, rarity: 'normal', probability: 25, tier: 2 },
    { name: 'Mảnh Vé Giảm 5k Ship x2', description: '2 mảnh Vé Giảm 5k Ship vào Kho', type: 'special_item', specialType: 'ship_5k', rewardForm: 'fragment', quantity: 2, rarity: 'rare', probability: 20, tier: 2 },
    { name: 'Hộp Quà Sáng Sớm', description: 'Rương quà sáng sớm vào Kho', type: 'mystery_box', boxItemType: 'box_common_2', boxFallbackRarity: 'common', quantity: 1, rarity: 'rare', probability: 12, tier: 2 },
    { name: 'Mảnh Sticker Gấu Bông x2', description: '2 mảnh Sticker Gấu Bông vào Kho', type: 'special_item', specialType: 'frag_sticker', rewardForm: 'fragment', quantity: 2, rarity: 'epic', probability: 10, tier: 2 },
    { name: 'Chìa Khóa Tầng 3 (Rương Đồng Cỏ)', description: 'Mở khóa chốt an toàn Tầng 3!', type: 'mystery_box', boxItemType: 'box_common_5', boxFallbackRarity: 'common', quantity: 1, rarity: 'legend', probability: 3, tier: 2 },

    // TIER 3 (Safe Lock Floor - sum = 100)
    { name: '40 Xu An Toàn', description: 'Nhận ngay 40 Xu', type: 'coins', value: 40, rarity: 'normal', probability: 30, tier: 3 },
    { name: 'Mảnh Sách EXP Thường x2', description: '2 mảnh Sách EXP Thường vào Kho', type: 'special_item', specialType: 'exp', specialValue: 500, rewardForm: 'fragment', quantity: 2, rarity: 'normal', probability: 25, tier: 3 },
    { name: 'Mảnh Vé Giảm Giá 5k x2', description: '2 mảnh Vé Giảm Giá 5k vào Kho', type: 'special_item', specialType: 'discount_5k', rewardForm: 'fragment', quantity: 2, rarity: 'rare', probability: 20, tier: 3 },
    { name: 'Rương Bạc Sáng Bóng', description: 'Rương Hiếm vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_rare_1', boxFallbackRarity: 'rare', quantity: 1, rarity: 'epic', probability: 12, tier: 3 },
    { name: 'Mảnh Voucher Trà Sữa 30k x2', description: '2 mảnh Voucher Trà Sữa 30k', type: 'special_item', specialType: 'frag_trasua', rewardForm: 'fragment', quantity: 2, rarity: 'epic', probability: 10, tier: 3 },
    { name: 'Chìa Khóa Tầng 4 (Vé Giảm Giá 3k)', description: 'Vé Giảm Giá 3k nguyên vẹn + Thăng Tầng 4', type: 'special_item', specialType: 'discount_3k', rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 3 },

    // TIER 4 (sum = 100)
    { name: '60 Xu Tầng 4', description: 'Nhận ngay 60 Xu', type: 'coins', value: 60, rarity: 'normal', probability: 28, tier: 4 },
    { name: 'Mảnh Túi Xu Đồng x3', description: '3 mảnh Túi Xu Đồng vào Kho', type: 'special_item', specialType: 'coin', specialValue: 500, rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 25, tier: 4 },
    { name: 'Hộp Quà Hoàng Hôn', description: 'Rương Hiếm vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_rare_2', boxFallbackRarity: 'rare', quantity: 1, rarity: 'rare', probability: 22, tier: 4 },
    { name: 'Mảnh Vé Giảm Giá 7k x3', description: '3 mảnh Vé Giảm Giá 7k vào Kho', type: 'special_item', specialType: 'discount_7k', rewardForm: 'fragment', quantity: 3, rarity: 'epic', probability: 12, tier: 4 },
    { name: 'Mảnh Sổ Tay Premium x2', description: '2 mảnh Sổ Tay Premium', type: 'special_item', specialType: 'frag_sotay', rewardForm: 'fragment', quantity: 2, rarity: 'epic', probability: 10, tier: 4 },
    { name: 'Chìa Khóa Tầng 5 (Vé Gacha)', description: '1 Vé Gacha nguyên vẹn + Thăng Tầng 5', type: 'special_item', specialType: 'gacha_ticket', specialValue: 1, rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 4 },

    // TIER 5 (sum = 100)
    { name: '80 Xu Tầng 5', description: 'Nhận ngay 80 Xu', type: 'coins', value: 80, rarity: 'normal', probability: 28, tier: 5 },
    { name: 'Mảnh Vé Giảm 10k Ship x3', description: '3 mảnh Vé Giảm 10k Ship vào Kho', type: 'special_item', specialType: 'ship_10k', rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 24, tier: 5 },
    { name: 'Túi Gấm Đỏ', description: 'Rương Hiếm vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_rare_3', boxFallbackRarity: 'rare', quantity: 1, rarity: 'rare', probability: 23, tier: 5 },
    { name: 'Mảnh Xấp Vé Gacha x3', description: '3 mảnh Xấp Vé Gacha (X2)', type: 'special_item', specialType: 'gacha_ticket', specialValue: 2, rewardForm: 'fragment', quantity: 3, rarity: 'epic', probability: 12, tier: 5 },
    { name: 'Mảnh Áo Thun Growary x2', description: '2 mảnh Áo Thun Growary', type: 'special_item', specialType: 'frag_aothun', rewardForm: 'fragment', quantity: 2, rarity: 'epic', probability: 10, tier: 5 },
    { name: 'Chìa Khóa Tầng 6 (Vé Giảm 5k Ship)', description: 'Vé Giảm 5k Ship nguyên vẹn + Thăng Tầng 6', type: 'special_item', specialType: 'ship_5k', rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 5 },

    // TIER 6 (sum = 100)
    { name: '100 Xu Tầng 6', description: 'Nhận ngay 100 Xu', type: 'coins', value: 100, rarity: 'normal', probability: 26, tier: 6 },
    { name: 'Mảnh Sách EXP Khá x3', description: '3 mảnh Sách EXP Khá vào Kho', type: 'special_item', specialType: 'exp', specialValue: 1000, rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 24, tier: 6 },
    { name: 'Rương Vệ Binh', description: 'Rương Hiếm vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_rare_6', boxFallbackRarity: 'rare', quantity: 1, rarity: 'rare', probability: 22, tier: 6 },
    { name: 'Rương Vàng Rực Rỡ', description: 'Rương Sử Thi vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_epic_1', boxFallbackRarity: 'epic', quantity: 1, rarity: 'epic', probability: 15, tier: 6 },
    { name: 'Mảnh Vé Free Ship x3', description: '3 mảnh Vé Free Ship vào Kho', type: 'special_item', specialType: 'coupon_freeship', rewardForm: 'fragment', quantity: 3, rarity: 'epic', probability: 10, tier: 6 },
    { name: 'Chìa Khóa Tầng 7 (Túi Xu Bạc)', description: 'Túi Xu Bạc nguyên vẹn + Thăng Tầng 7', type: 'special_item', specialType: 'coin', specialValue: 1000, rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 6 },

    // TIER 7 (sum = 100)
    { name: '150 Xu Tầng 7', description: 'Nhận ngay 150 Xu', type: 'coins', value: 150, rarity: 'normal', probability: 25, tier: 7 },
    { name: 'Mảnh Vé Giảm Giá 9k x3', description: '3 mảnh Vé Giảm Giá 9k vào Kho', type: 'special_item', specialType: 'discount_9k', rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 25, tier: 7 },
    { name: 'Hộp Quà Dạ Tiệc', description: 'Rương Sử Thi vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_epic_2', boxFallbackRarity: 'epic', quantity: 1, rarity: 'rare', probability: 22, tier: 7 },
    { name: 'Sách EXP Khá (Nguyên)', description: 'Sách EXP Khá nguyên vẹn vào Kho', type: 'special_item', specialType: 'exp', specialValue: 1000, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 15, tier: 7 },
    { name: 'Mảnh Túi Vé Gacha (X5) x4', description: '4 mảnh Túi Vé Gacha (X5)', type: 'special_item', specialType: 'gacha_ticket', specialValue: 5, rewardForm: 'fragment', quantity: 4, rarity: 'epic', probability: 10, tier: 7 },
    { name: 'Chìa Khóa Tầng 8 (Rương Ma Thuật)', description: 'Rương Ma Thuật + Thăng Tầng 8', type: 'mystery_box', boxItemType: 'box_epic_3', boxFallbackRarity: 'epic', quantity: 1, rarity: 'legend', probability: 3, tier: 7 },

    // TIER 8 (sum = 100)
    { name: '200 Xu Tầng 8', description: 'Nhận ngay 200 Xu', type: 'coins', value: 200, rarity: 'normal', probability: 25, tier: 8 },
    { name: 'Mảnh Vé Giảm Giá 10k x4', description: '4 mảnh Vé Giảm Giá 10k vào Kho', type: 'special_item', specialType: 'discount_10k', rewardForm: 'fragment', quantity: 4, rarity: 'normal', probability: 25, tier: 8 },
    { name: 'Rương Báu Đại Dương', description: 'Rương Sử Thi vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_epic_5', boxFallbackRarity: 'epic', quantity: 1, rarity: 'rare', probability: 20, tier: 8 },
    { name: 'Xấp Vé Gacha (X2) Nguyên', description: 'Xấp Vé Gacha (X2) vào Kho', type: 'special_item', specialType: 'gacha_ticket', specialValue: 2, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 15, tier: 8 },
    { name: 'Mảnh Rương Vàng Nhỏ x4', description: '4 mảnh Rương Vàng Nhỏ vào Kho', type: 'special_item', specialType: 'coin', specialValue: 3000, rewardForm: 'fragment', quantity: 4, rarity: 'epic', probability: 12, tier: 8 },
    { name: 'Chìa Khóa Tầng 9 (Vé Giảm 10k Ship)', description: 'Vé Giảm 10k Ship nguyên vẹn + Thăng Tầng 9', type: 'special_item', specialType: 'ship_10k', rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 8 },

    // TIER 9 (sum = 100)
    { name: '300 Xu Tầng 9', description: 'Nhận ngay 300 Xu', type: 'coins', value: 300, rarity: 'normal', probability: 25, tier: 9 },
    { name: 'Mảnh Sách EXP Cao Cấp x4', description: '4 mảnh Sách EXP Cao Cấp vào Kho', type: 'special_item', specialType: 'exp', specialValue: 3000, rewardForm: 'fragment', quantity: 4, rarity: 'normal', probability: 23, tier: 9 },
    { name: 'Túi Không Gian', description: 'Rương Sử Thi vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_epic_6', boxFallbackRarity: 'epic', quantity: 1, rarity: 'rare', probability: 22, tier: 9 },
    { name: 'Vé Giảm Giá 10k (Nguyên)', description: 'Vé Giảm Giá 10k nguyên vẹn vào Kho', type: 'special_item', specialType: 'discount_10k', rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 15, tier: 9 },
    { name: 'Mảnh Rương Kho Báu Xu x5', description: '5 mảnh Rương Kho Báu Xu', type: 'special_item', specialType: 'coin', specialValue: 5000, rewardForm: 'fragment', quantity: 5, rarity: 'epic', probability: 12, tier: 9 },
    { name: 'Chìa Khóa Đỉnh Tầng 10 (Rương Hoàng Gia)', description: 'Rương Báu Hoàng Gia + Thăng Tầng 10!', type: 'mystery_box', boxItemType: 'box_legendary_1', boxFallbackRarity: 'legendary', quantity: 1, rarity: 'legend', probability: 3, tier: 9 },

    // TIER 10 (Apex Floor - sum = 100)
    { name: '500 Xu Đỉnh Tháp', description: 'Nhận ngay 500 Xu', type: 'coins', value: 500, rarity: 'normal', probability: 25, tier: 10 },
    { name: 'Mảnh Tuyệt Kỹ EXP x5', description: '5 mảnh Tuyệt Kỹ EXP vào Kho', type: 'special_item', specialType: 'exp', specialValue: 5000, rewardForm: 'fragment', quantity: 5, rarity: 'normal', probability: 22, tier: 10 },
    { name: 'Hộp Quà Thượng Lưu', description: 'Rương Sử Thi vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_epic_4', boxFallbackRarity: 'epic', quantity: 1, rarity: 'rare', probability: 20, tier: 10 },
    { name: 'Vé Free Ship (Toàn phần)', description: 'Vé Free Ship nguyên vẹn vào Kho', type: 'special_item', specialType: 'coupon_freeship', rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 18, tier: 10 },
    { name: 'Hộp Quà Siêu Khổng Lồ', description: 'Rương Huyền Thoại vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_legendary_2', boxFallbackRarity: 'legendary', quantity: 1, rarity: 'epic', probability: 11, tier: 10 },
    { name: 'Kho Báu Rồng Thần (Tối Thượng)', description: 'Rương Huyền Thoại Tối Thượng vào Kho!', type: 'mystery_box', boxItemType: 'box_legendary_3', boxFallbackRarity: 'legendary', quantity: 1, rarity: 'legend', probability: 4, tier: 10 },
];

/**
 * Idempotently seeds all 10 Gacha wheel tiers (each totaling 100% probability)
 * linked directly to existing MysteryBox and SpecialItem records in the database.
 *
 * @returns Number of upserted gacha wheel items
 */
export async function seedGachaWheel(): Promise<number> {
    const adminUser = await User.findOne({ role: 'admin' });
    if (!adminUser) {
        throw new Error('No admin user found. Please run main seed first.');
    }

    const [boxes, specialItems] = await Promise.all([MysteryBox.find(), SpecialItem.find()]);

    const findBox = (itemType?: string, fallbackRarity?: string): { _id: Types.ObjectId; imageUrl?: string } | undefined => {
        if (itemType) {
            const bySlug = boxes.find((b) => b.itemType === itemType);
            if (bySlug) return { _id: bySlug._id as Types.ObjectId, imageUrl: bySlug.imageUrl };
        }
        if (fallbackRarity) {
            const byRarity = boxes.find((b) => b.rarity === fallbackRarity);
            if (byRarity) return { _id: byRarity._id as Types.ObjectId, imageUrl: byRarity.imageUrl };
        }
        return boxes[0] ? { _id: boxes[0]._id as Types.ObjectId, imageUrl: boxes[0].imageUrl } : undefined;
    };

    const findSpecial = (type?: string, value?: number): { _id: Types.ObjectId; imageUrl?: string } | undefined => {
        if (!type) return undefined;
        const match = specialItems.find((s) => s.type === type && (value === undefined || s.value === value))
            || specialItems.find((s) => s.type === type);
        return match ? { _id: match._id as Types.ObjectId, imageUrl: match.imageUrl } : undefined;
    };

    let upserted = 0;
    const activeNamesByTier = new Map<number, string[]>();

    for (const spec of TEN_TIER_WHEEL_SPECS) {
        let resolvedType: GachaItemType = spec.type;
        let mysteryBoxId: Types.ObjectId | undefined;
        let specialItemId: Types.ObjectId | undefined;
        let imageUrl: string | undefined;
        let value = spec.value;

        if (spec.type === 'mystery_box') {
            const box = findBox(spec.boxItemType, spec.boxFallbackRarity);
            if (box) {
                mysteryBoxId = box._id;
                imageUrl = box.imageUrl;
            } else {
                resolvedType = 'coins';
                value = spec.tier * 50;
            }
        } else if (spec.type === 'special_item') {
            const sp = findSpecial(spec.specialType, spec.specialValue);
            if (sp) {
                specialItemId = sp._id;
                imageUrl = sp.imageUrl;
            } else {
                resolvedType = 'xp';
                value = spec.tier * 30;
            }
        }

        await GachaItem.findOneAndUpdate(
            { tier: spec.tier, name: spec.name },
            {
                $set: {
                    name: spec.name,
                    description: spec.description,
                    type: resolvedType,
                    value,
                    quantity: spec.quantity ?? 1,
                    mysteryBoxId,
                    specialItemId,
                    rewardForm: spec.rewardForm ?? 'full',
                    rarity: spec.rarity,
                    probability: spec.probability,
                    tier: spec.tier,
                    imageUrl,
                    isActive: true,
                    createdBy: adminUser._id,
                },
            },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );

        const list = activeNamesByTier.get(spec.tier) || [];
        list.push(spec.name);
        activeNamesByTier.set(spec.tier, list);
        upserted++;
    }

    for (const [tier, names] of activeNamesByTier.entries()) {
        await GachaItem.deleteMany({ tier, name: { $nin: names } });
    }
    await GachaItem.deleteMany({ tier: { $gt: 10 } });

    return upserted;
}

if (require.main === module) {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
        console.error('❌ MONGODB_URI is not defined in .env');
        process.exit(1);
    }
    mongoose
        .connect(uri)
        .then(async () => {
            const count = await seedGachaWheel();
            console.log(`✅ Successfully seeded ${count} Gacha Items across 10 tiers!`);
        })
        .catch((err) => {
            console.error('❌ Error seeding gacha data:', err);
            process.exitCode = 1;
        })
        .finally(async () => {
            await mongoose.disconnect();
        });
}
