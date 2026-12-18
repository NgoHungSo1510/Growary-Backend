import type { GachaItemType, GachaRarity } from '../../shared/gacha';

export interface GachaSeedSpec {
    name: string;
    description: string;
    type: GachaItemType;
    value?: number;
    quantity?: number;
    rewardTitle?: string;
    boxItemType?: string;
    boxFallbackRarity?: 'common' | 'rare' | 'epic' | 'legendary';
    specialType?: string;
    specialValue?: number;
    rewardForm?: 'full' | 'fragment';
    rarity: GachaRarity;
    probability: number;
    tier: number;
    isTierKey?: boolean;
    rewardFrameId?: string | null;
}

export const GACHA_TIERS_LOW: GachaSeedSpec[] = [
    // TIER 1 (4 Normal=55, 3 Rare=27, 2 Epic=15, 1 Legend Key=3)
    { name: '15 Xu Khởi Đầu', description: 'Nhận ngay 15 Xu vào tài khoản', type: 'coins', value: 15, rarity: 'normal', probability: 18, tier: 1 },
    { name: '10 EXP Khởi Đầu', description: 'Nhận ngay 10 EXP thăng cấp', type: 'xp', value: 10, rarity: 'normal', probability: 15, tier: 1 },
    { name: 'Mảnh Sách EXP Nhỏ x2', description: '2 mảnh Sách EXP Nhỏ vào Kho', type: 'special_item', specialType: 'exp', specialValue: 100, rewardForm: 'fragment', quantity: 2, rarity: 'normal', probability: 12, tier: 1 },
    { name: 'Mảnh Túi Xu Lẻ x2', description: '2 mảnh Túi Xu Lẻ vào Kho', type: 'special_item', specialType: 'coin', specialValue: 100, rewardForm: 'fragment', quantity: 2, rarity: 'normal', probability: 10, tier: 1 },
    { name: 'Mảnh Vé Giảm Giá 3k x2', description: '2 mảnh Vé Giảm Giá 3k vào Kho', type: 'special_item', specialType: 'discount_3k', specialValue: 3000, rewardForm: 'fragment', quantity: 2, rarity: 'rare', probability: 11, tier: 1 },
    { name: 'Mảnh Vé Giảm 5k Ship x2', description: '2 mảnh Vé Giảm 5k Ship vào Kho', type: 'special_item', specialType: 'ship_5k', specialValue: 5000, rewardForm: 'fragment', quantity: 2, rarity: 'rare', probability: 9, tier: 1 },
    { name: 'Rương Tân Thủ', description: 'Rương sơ cấp cất thẳng vào Kho', type: 'mystery_box', boxItemType: 'box_common_1', boxFallbackRarity: 'common', quantity: 1, rarity: 'rare', probability: 7, tier: 1 },
    { name: 'Hộp Quà Sáng Sớm', description: 'Hộp quà năng lượng vào Kho', type: 'mystery_box', boxItemType: 'box_common_2', boxFallbackRarity: 'common', quantity: 1, rarity: 'epic', probability: 9, tier: 1 },
    { name: 'Mảnh Sticker Gấu Bông x2', description: '2 mảnh Sticker Gấu Bông vào Kho', type: 'special_item', specialType: 'frag_sticker', specialValue: 50, rewardForm: 'fragment', quantity: 2, rarity: 'epic', probability: 6, tier: 1 },
    { name: 'Chìa Khóa Tầng 2: Vé Gacha', description: '1 Vé Gacha nguyên vẹn + Thăng Tầng 2!', type: 'special_item', specialType: 'gacha_ticket', specialValue: 1, rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 1, isTierKey: true },

    // TIER 2 (4 Normal=55, 3 Rare=27, 2 Epic=15, 1 Legend Key=3)
    { name: '25 Xu Tầng 2', description: 'Nhận ngay 25 Xu vào tài khoản', type: 'coins', value: 25, rarity: 'normal', probability: 18, tier: 2 },
    { name: '20 EXP Tầng 2', description: 'Nhận ngay 20 EXP thăng cấp', type: 'xp', value: 20, rarity: 'normal', probability: 15, tier: 2 },
    { name: 'Mảnh Vé Gacha x2', description: '2 mảnh Vé Gacha vào Kho', type: 'special_item', specialType: 'gacha_ticket', specialValue: 1, rewardForm: 'fragment', quantity: 2, rarity: 'normal', probability: 12, tier: 2 },
    { name: 'Mảnh Sách EXP Thường x2', description: '2 mảnh Sách EXP Thường vào Kho', type: 'special_item', specialType: 'exp', specialValue: 500, rewardForm: 'fragment', quantity: 2, rarity: 'normal', probability: 10, tier: 2 },
    { name: 'Túi Gỗ Trơn', description: 'Rương Túi Gỗ Trơn cất vào Kho', type: 'mystery_box', boxItemType: 'box_common_3', boxFallbackRarity: 'common', quantity: 1, rarity: 'rare', probability: 11, tier: 2 },
    { name: 'Gói Quà Nho Nhỏ', description: 'Rương Gói Quà Nho Nhỏ cất vào Kho', type: 'mystery_box', boxItemType: 'box_common_4', boxFallbackRarity: 'common', quantity: 1, rarity: 'rare', probability: 9, tier: 2 },
    { name: 'Mảnh Túi Xu Đồng x2', description: '2 mảnh Túi Xu Đồng vào Kho', type: 'special_item', specialType: 'coin', specialValue: 500, rewardForm: 'fragment', quantity: 2, rarity: 'rare', probability: 7, tier: 2 },
    { name: 'Túi Xu Lẻ (100 Xu)', description: 'Túi Xu Lẻ nguyên vẹn vào Kho', type: 'special_item', specialType: 'coin', specialValue: 100, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 9, tier: 2 },
    { name: 'Sách EXP Nhỏ (100 EXP)', description: 'Sách EXP Nhỏ nguyên vẹn vào Kho', type: 'special_item', specialType: 'exp', specialValue: 100, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 6, tier: 2 },
    { name: 'Chìa Khóa Tầng 3: Rương Đồng Cỏ', description: 'Rương Đồng Cỏ + Mở khóa Tầng 3!', type: 'mystery_box', boxItemType: 'box_common_5', boxFallbackRarity: 'common', quantity: 1, rarity: 'legend', probability: 3, tier: 2, isTierKey: true },

    // TIER 3 (4 Normal=55, 3 Rare=27, 2 Epic=15, 1 Legend Key=3)
    { name: '40 Xu Chốt An Toàn', description: 'Nhận ngay 40 Xu vào tài khoản', type: 'coins', value: 40, rarity: 'normal', probability: 18, tier: 3 },
    { name: '30 EXP Chốt An Toàn', description: 'Nhận ngay 30 EXP thăng cấp', type: 'xp', value: 30, rarity: 'normal', probability: 15, tier: 3 },
    { name: 'Mảnh Sách EXP Thường x3', description: '3 mảnh Sách EXP Thường vào Kho', type: 'special_item', specialType: 'exp', specialValue: 500, rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 12, tier: 3 },
    { name: 'Mảnh Túi Xu Đồng x3', description: '3 mảnh Túi Xu Đồng vào Kho', type: 'special_item', specialType: 'coin', specialValue: 500, rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 10, tier: 3 },
    { name: '1 Vé Quay Tầng 3', description: 'Nhận ngay 1 Vé Gacha', type: 'tickets', value: 1, rarity: 'rare', probability: 11, tier: 3 },
    { name: 'Túi Quà Mùa Khởi Hành', description: 'Rương mùa đặc biệt cất vào Kho', type: 'mystery_box', boxItemType: 'box_season_1_common', boxFallbackRarity: 'common', quantity: 1, rarity: 'rare', probability: 9, tier: 3 },
    { name: 'Mảnh Voucher Trà Sữa 30k x2', description: '2 mảnh Voucher Trà Sữa 30k vào Kho', type: 'special_item', specialType: 'frag_trasua', specialValue: 30000, rewardForm: 'fragment', quantity: 2, rarity: 'rare', probability: 7, tier: 3 },
    { name: 'Vé Giảm Giá 3k (Nguyên)', description: 'Vé Giảm Giá 3k nguyên vẹn vào Kho', type: 'special_item', specialType: 'discount_3k', specialValue: 3000, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 9, tier: 3 },
    { name: 'Vé Giảm 5k Ship (Nguyên)', description: 'Vé Giảm 5k Ship nguyên vẹn vào Kho', type: 'special_item', specialType: 'ship_5k', specialValue: 5000, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 6, tier: 3 },
    { name: 'Chìa Khóa Tầng 4: Túi Xu Đồng', description: 'Túi Xu Đồng (500 Xu) + Khung Sắc Tia Lửa Khởi Đầu + Thăng Tầng 4!', type: 'special_item', specialType: 'coin', specialValue: 500, rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 3, isTierKey: true, rewardFrameId: 'frame_gacha_3_spark' },

    // TIER 4 (4 Normal=55, 3 Rare=27, 2 Epic=15, 1 Legend Key=3)
    { name: '60 Xu Tầng 4', description: 'Nhận ngay 60 Xu vào tài khoản', type: 'coins', value: 60, rarity: 'normal', probability: 18, tier: 4 },
    { name: '50 EXP Tầng 4', description: 'Nhận ngay 50 EXP thăng cấp', type: 'xp', value: 50, rarity: 'normal', probability: 15, tier: 4 },
    { name: 'Mảnh Vé Giảm Giá 5k x3', description: '3 mảnh Vé Giảm Giá 5k vào Kho', type: 'special_item', specialType: 'discount_5k', specialValue: 5000, rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 12, tier: 4 },
    { name: 'Mảnh Túi Xu Bạc x2', description: '2 mảnh Túi Xu Bạc vào Kho', type: 'special_item', specialType: 'coin', specialValue: 1000, rewardForm: 'fragment', quantity: 2, rarity: 'normal', probability: 10, tier: 4 },
    { name: 'Rương Bạc Sáng Bóng', description: 'Rương Hiếm vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_rare_1', boxFallbackRarity: 'rare', quantity: 1, rarity: 'rare', probability: 11, tier: 4 },
    { name: 'Hộp Quà Hoàng Hôn', description: 'Rương Hiếm Hoàng Hôn vào Kho', type: 'mystery_box', boxItemType: 'box_rare_2', boxFallbackRarity: 'rare', quantity: 1, rarity: 'rare', probability: 9, tier: 4 },
    { name: 'Mảnh Sách EXP Khá x3', description: '3 mảnh Sách EXP Khá vào Kho', type: 'special_item', specialType: 'exp', specialValue: 1000, rewardForm: 'fragment', quantity: 3, rarity: 'rare', probability: 7, tier: 4 },
    { name: 'Sách EXP Thường (500 EXP)', description: 'Sách EXP Thường nguyên vẹn vào Kho', type: 'special_item', specialType: 'exp', specialValue: 500, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 9, tier: 4 },
    { name: 'Mảnh Sổ Tay Premium x2', description: '2 mảnh Sổ Tay Premium vào Kho', type: 'special_item', specialType: 'frag_sotay', specialValue: 300, rewardForm: 'fragment', quantity: 2, rarity: 'epic', probability: 6, tier: 4 },
    { name: 'Chìa Khóa Tầng 5: Vé Giảm Giá 5k', description: 'Vé Giảm Giá 5k nguyên vẹn + Thăng Tầng 5!', type: 'special_item', specialType: 'discount_5k', specialValue: 5000, rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 4, isTierKey: true },

    // TIER 5 (4 Normal=55, 3 Rare=27, 2 Epic=15, 1 Legend Key=3)
    { name: '80 Xu Tầng 5', description: 'Nhận ngay 80 Xu vào tài khoản', type: 'coins', value: 80, rarity: 'normal', probability: 18, tier: 5 },
    { name: '70 EXP Tầng 5', description: 'Nhận ngay 70 EXP thăng cấp', type: 'xp', value: 70, rarity: 'normal', probability: 15, tier: 5 },
    { name: 'Mảnh Vé Giảm Giá 7k x3', description: '3 mảnh Vé Giảm Giá 7k vào Kho', type: 'special_item', specialType: 'discount_7k', specialValue: 7000, rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 12, tier: 5 },
    { name: 'Mảnh Vé Giảm 10k Ship x3', description: '3 mảnh Vé Giảm 10k Ship vào Kho', type: 'special_item', specialType: 'ship_10k', specialValue: 10000, rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 10, tier: 5 },
    { name: 'Túi Gấm Đỏ', description: 'Rương Hiếm Túi Gấm Đỏ vào Kho', type: 'mystery_box', boxItemType: 'box_rare_3', boxFallbackRarity: 'rare', quantity: 1, rarity: 'rare', probability: 11, tier: 5 },
    { name: 'Rương Bí Ẩn Vừa', description: 'Rương Hiếm Bí Ẩn Vừa vào Kho', type: 'mystery_box', boxItemType: 'box_rare_4', boxFallbackRarity: 'rare', quantity: 1, rarity: 'rare', probability: 9, tier: 5 },
    { name: 'Mảnh Xấp Vé Gacha (X2) x3', description: '3 mảnh Xấp Vé Gacha (X2) vào Kho', type: 'special_item', specialType: 'gacha_ticket', specialValue: 2, rewardForm: 'fragment', quantity: 3, rarity: 'rare', probability: 7, tier: 5 },
    { name: 'Mảnh Voucher Trà Sữa 30k x3', description: '3 mảnh Voucher Trà Sữa 30k vào Kho', type: 'special_item', specialType: 'frag_trasua', specialValue: 30000, rewardForm: 'fragment', quantity: 3, rarity: 'epic', probability: 9, tier: 5 },
    { name: 'Sticker Gấu Bông (Shop)', description: 'Nhận trực tiếp Voucher Sticker Gấu Bông', type: 'item', rewardTitle: 'Sticker Gấu Bông', rarity: 'epic', probability: 6, tier: 5 },
    { name: 'Chìa Khóa Tầng 6: Xấp Vé Gacha (X2)', description: 'Xấp Vé Gacha (X2) nguyên vẹn + Thăng Tầng 6!', type: 'special_item', specialType: 'gacha_ticket', specialValue: 2, rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 5, isTierKey: true },

    // TIER 6 (4 Normal=55, 3 Rare=27, 2 Epic=15, 1 Legend Key=3)
    { name: '100 Xu Tầng 6', description: 'Nhận ngay 100 Xu vào tài khoản', type: 'coins', value: 100, rarity: 'normal', probability: 18, tier: 6 },
    { name: '90 EXP Tầng 6', description: 'Nhận ngay 90 EXP thăng cấp', type: 'xp', value: 90, rarity: 'normal', probability: 15, tier: 6 },
    { name: 'Mảnh Sách EXP Khá x4', description: '4 mảnh Sách EXP Khá vào Kho', type: 'special_item', specialType: 'exp', specialValue: 1000, rewardForm: 'fragment', quantity: 4, rarity: 'normal', probability: 12, tier: 6 },
    { name: 'Mảnh Túi Xu Bạc x3', description: '3 mảnh Túi Xu Bạc vào Kho', type: 'special_item', specialType: 'coin', specialValue: 1000, rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 10, tier: 6 },
    { name: 'Hộp Quà Bất Ngờ', description: 'Rương Hiếm Bất Ngờ vào Kho', type: 'mystery_box', boxItemType: 'box_rare_5', boxFallbackRarity: 'rare', quantity: 1, rarity: 'rare', probability: 11, tier: 6 },
    { name: 'Rương Vệ Binh', description: 'Rương Hiếm Vệ Binh vào Kho', type: 'mystery_box', boxItemType: 'box_rare_6', boxFallbackRarity: 'rare', quantity: 1, rarity: 'rare', probability: 9, tier: 6 },
    { name: 'Rương Chiến Binh Kỷ Luật', description: 'Rương mùa Hiếm vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_season_1_rare', boxFallbackRarity: 'rare', quantity: 1, rarity: 'rare', probability: 7, tier: 6 },
    { name: 'Vé Giảm Giá 7k (Nguyên)', description: 'Vé Giảm Giá 7k nguyên vẹn vào Kho', type: 'special_item', specialType: 'discount_7k', specialValue: 7000, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 9, tier: 6 },
    { name: 'Vé Giảm 10k Ship (Nguyên)', description: 'Vé Giảm 10k Ship nguyên vẹn vào Kho', type: 'special_item', specialType: 'ship_10k', specialValue: 10000, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 6, tier: 6 },
    { name: 'Chìa Khóa Tầng 7: Túi Xu Bạc', description: 'Túi Xu Bạc (1000 Xu) + Khung Song Sắc Băng – Hỏa + Thăng Tầng 7!', type: 'special_item', specialType: 'coin', specialValue: 1000, rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 6, isTierKey: true, rewardFrameId: 'frame_gacha_6_twin' },
];
