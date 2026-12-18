import type { GachaSeedSpec } from './gachaTiersLow';

export const GACHA_TIERS_HIGH: GachaSeedSpec[] = [
    // TIER 7 (4 Normal=55, 3 Rare=27, 2 Epic=15, 1 Legend Key=3)
    { name: '150 Xu Tầng 7', description: 'Nhận ngay 150 Xu vào tài khoản', type: 'coins', value: 150, rarity: 'normal', probability: 18, tier: 7 },
    { name: '120 EXP Tầng 7', description: 'Nhận ngay 120 EXP thăng cấp', type: 'xp', value: 120, rarity: 'normal', probability: 15, tier: 7 },
    { name: 'Mảnh Vé Giảm Giá 9k x3', description: '3 mảnh Vé Giảm Giá 9k vào Kho', type: 'special_item', specialType: 'discount_9k', specialValue: 9000, rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 12, tier: 7 },
    { name: 'Mảnh Rương Vàng Nhỏ x3', description: '3 mảnh Rương Vàng Nhỏ vào Kho', type: 'special_item', specialType: 'coin', specialValue: 3000, rewardForm: 'fragment', quantity: 3, rarity: 'normal', probability: 10, tier: 7 },
    { name: 'Rương Vàng Rực Rỡ', description: 'Rương Sử Thi Vàng Rực Rỡ vào Kho', type: 'mystery_box', boxItemType: 'box_epic_1', boxFallbackRarity: 'epic', quantity: 1, rarity: 'rare', probability: 11, tier: 7 },
    { name: 'Hộp Quà Dạ Tiệc', description: 'Rương Sử Thi Dạ Tiệc vào Kho', type: 'mystery_box', boxItemType: 'box_epic_2', boxFallbackRarity: 'epic', quantity: 1, rarity: 'rare', probability: 9, tier: 7 },
    { name: 'Sách EXP Khá (1000 EXP)', description: 'Sách EXP Khá nguyên vẹn vào Kho', type: 'special_item', specialType: 'exp', specialValue: 1000, rewardForm: 'full', quantity: 1, rarity: 'rare', probability: 7, tier: 7 },
    { name: 'Mảnh Sổ Tay Premium x4', description: '4 mảnh Sổ Tay Premium vào Kho', type: 'special_item', specialType: 'frag_sotay', specialValue: 300, rewardForm: 'fragment', quantity: 4, rarity: 'epic', probability: 9, tier: 7 },
    { name: 'Vé Giảm Giá 9k (Nguyên)', description: 'Vé Giảm Giá 9k nguyên vẹn vào Kho', type: 'special_item', specialType: 'discount_9k', specialValue: 9000, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 6, tier: 7 },
    { name: 'Chìa Khóa Tầng 8: Rương Ma Thuật', description: 'Rương Ma Thuật + Thăng Tầng 8!', type: 'mystery_box', boxItemType: 'box_epic_3', boxFallbackRarity: 'epic', quantity: 1, rarity: 'legend', probability: 3, tier: 7, isTierKey: true },

    // TIER 8 (4 Normal=55, 3 Rare=27, 2 Epic=15, 1 Legend Key=3)
    { name: '200 Xu Tầng 8', description: 'Nhận ngay 200 Xu vào tài khoản', type: 'coins', value: 200, rarity: 'normal', probability: 18, tier: 8 },
    { name: '160 EXP Tầng 8', description: 'Nhận ngay 160 EXP thăng cấp', type: 'xp', value: 160, rarity: 'normal', probability: 15, tier: 8 },
    { name: 'Mảnh Vé Giảm Giá 10k x4', description: '4 mảnh Vé Giảm Giá 10k vào Kho', type: 'special_item', specialType: 'discount_10k', specialValue: 10000, rewardForm: 'fragment', quantity: 4, rarity: 'normal', probability: 12, tier: 8 },
    { name: 'Mảnh Sách EXP Cao Cấp x4', description: '4 mảnh Sách EXP Cao Cấp vào Kho', type: 'special_item', specialType: 'exp', specialValue: 3000, rewardForm: 'fragment', quantity: 4, rarity: 'normal', probability: 10, tier: 8 },
    { name: 'Hộp Quà Thượng Lưu', description: 'Rương Sử Thi Thượng Lưu vào Kho', type: 'mystery_box', boxItemType: 'box_epic_4', boxFallbackRarity: 'epic', quantity: 1, rarity: 'rare', probability: 11, tier: 8 },
    { name: 'Rương Báu Đại Dương', description: 'Rương Sử Thi Đại Dương vào Kho', type: 'mystery_box', boxItemType: 'box_epic_5', boxFallbackRarity: 'epic', quantity: 1, rarity: 'rare', probability: 9, tier: 8 },
    { name: 'Mảnh Túi Vé Gacha (X5) x4', description: '4 mảnh Túi Vé Gacha (X5) vào Kho', type: 'special_item', specialType: 'gacha_ticket', specialValue: 5, rewardForm: 'fragment', quantity: 4, rarity: 'rare', probability: 7, tier: 8 },
    { name: 'Mảnh Áo Thun Growary x3', description: '3 mảnh Áo Thun Growary vào Kho', type: 'special_item', specialType: 'frag_aothun', specialValue: 500, rewardForm: 'fragment', quantity: 3, rarity: 'epic', probability: 9, tier: 8 },
    { name: 'Voucher Trà Sữa 30k (Shop)', description: 'Nhận trực tiếp Voucher Trà Sữa 30k', type: 'item', rewardTitle: 'Voucher Trà Sữa 30k', rarity: 'epic', probability: 6, tier: 8 },
    { name: 'Chìa Khóa Tầng 9: Vé Giảm Giá 10k', description: 'Vé Giảm Giá 10k nguyên vẹn + Thăng Tầng 9!', type: 'special_item', specialType: 'discount_10k', specialValue: 10000, rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 8, isTierKey: true },

    // TIER 9 (4 Normal=55, 3 Rare=27, 2 Epic=15, 1 Legend Key=3)
    { name: '250 Xu Tầng 9', description: 'Nhận ngay 250 Xu vào tài khoản', type: 'coins', value: 250, rarity: 'normal', probability: 18, tier: 9 },
    { name: '200 EXP Tầng 9', description: 'Nhận ngay 200 EXP thăng cấp', type: 'xp', value: 200, rarity: 'normal', probability: 15, tier: 9 },
    { name: 'Mảnh Vé Free Ship x4', description: '4 mảnh Vé Free Ship vào Kho', type: 'special_item', specialType: 'coupon_freeship', specialValue: 15000, rewardForm: 'fragment', quantity: 4, rarity: 'normal', probability: 12, tier: 9 },
    { name: '2 Vé Quay Tầng 9', description: 'Nhận ngay 2 Vé Gacha', type: 'tickets', value: 2, rarity: 'normal', probability: 10, tier: 9 },
    { name: 'Túi Không Gian', description: 'Rương Sử Thi Không Gian vào Kho', type: 'mystery_box', boxItemType: 'box_epic_6', boxFallbackRarity: 'epic', quantity: 1, rarity: 'rare', probability: 11, tier: 9 },
    { name: 'Hòm Báu Sứ Mệnh Tinh Anh', description: 'Rương mùa Sử Thi vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_season_1_epic', boxFallbackRarity: 'epic', quantity: 1, rarity: 'rare', probability: 9, tier: 9 },
    { name: 'Rương Vàng Nhỏ (3000 Xu)', description: 'Rương Vàng Nhỏ nguyên vẹn vào Kho', type: 'special_item', specialType: 'coin', specialValue: 3000, rewardForm: 'full', quantity: 1, rarity: 'rare', probability: 7, tier: 9 },
    { name: 'Sách EXP Cao Cấp (3000 EXP)', description: 'Sách EXP Cao Cấp nguyên vẹn vào Kho', type: 'special_item', specialType: 'exp', specialValue: 3000, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 9, tier: 9 },
    { name: 'Sổ Tay Premium (Shop)', description: 'Nhận trực tiếp Voucher Sổ Tay Premium', type: 'item', rewardTitle: 'Sổ Tay Premium', rarity: 'epic', probability: 6, tier: 9 },
    { name: 'Chìa Khóa Tầng 10: Túi Vé Gacha (X5)', description: 'Túi Vé Gacha (X5) + Khung Dấu Ấn Tinh Tú Tầng Chín + Thăng Tầng 10!', type: 'special_item', specialType: 'gacha_ticket', specialValue: 5, rewardForm: 'full', quantity: 1, rarity: 'legend', probability: 3, tier: 9, isTierKey: true, rewardFrameId: 'frame_gacha_9_astral' },

    // TIER 10 (4 Normal=55, 3 Rare=27, 2 Epic=15, 1 Legend Key=3)
    { name: '350 Xu Tầng 10', description: 'Nhận ngay 350 Xu vào tài khoản', type: 'coins', value: 350, rarity: 'normal', probability: 18, tier: 10 },
    { name: '250 EXP Tầng 10', description: 'Nhận ngay 250 EXP thăng cấp', type: 'xp', value: 250, rarity: 'normal', probability: 15, tier: 10 },
    { name: 'Mảnh Rương Kho Báu Xu x5', description: '5 mảnh Rương Kho Báu Xu vào Kho', type: 'special_item', specialType: 'coin', specialValue: 5000, rewardForm: 'fragment', quantity: 5, rarity: 'normal', probability: 12, tier: 10 },
    { name: 'Mảnh Tuyệt Kỹ EXP x5', description: '5 mảnh Tuyệt Kỹ EXP vào Kho', type: 'special_item', specialType: 'exp', specialValue: 5000, rewardForm: 'fragment', quantity: 5, rarity: 'normal', probability: 10, tier: 10 },
    { name: '2 Vé Quay Hoàng Gia', description: 'Nhận ngay 2 Vé Gacha', type: 'tickets', value: 2, rarity: 'rare', probability: 11, tier: 10 },
    { name: 'Mảnh Rương Gacha (X10) x5', description: '5 mảnh Rương Gacha (X10) vào Kho', type: 'special_item', specialType: 'gacha_ticket', specialValue: 10, rewardForm: 'fragment', quantity: 5, rarity: 'rare', probability: 9, tier: 10 },
    { name: 'Mảnh Áo Thun Growary x5', description: '5 mảnh Áo Thun Growary vào Kho', type: 'special_item', specialType: 'frag_aothun', specialValue: 500, rewardForm: 'fragment', quantity: 5, rarity: 'rare', probability: 7, tier: 10 },
    { name: 'Vé Free Ship Toàn Phần', description: 'Vé Free Ship Toàn Phần nguyên vẹn vào Kho', type: 'special_item', specialType: 'coupon_freeship', specialValue: 15000, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 9, tier: 10 },
    { name: 'Rương Báu Hoàng Gia', description: 'Rương Huyền Thoại Hoàng Gia vào Kho', type: 'mystery_box', boxItemType: 'box_legendary_1', boxFallbackRarity: 'legendary', quantity: 1, rarity: 'epic', probability: 6, tier: 10 },
    { name: 'Chìa Khóa Tầng 11: Hộp Quà Siêu Khổng Lồ', description: 'Hộp Quà Siêu Khổng Lồ + Thăng Tầng 11!', type: 'mystery_box', boxItemType: 'box_legendary_2', boxFallbackRarity: 'legendary', quantity: 1, rarity: 'legend', probability: 3, tier: 10, isTierKey: true },

    // TIER 11 (4 Normal=55, 3 Rare=27, 2 Epic=15, 1 Legend Key=3)
    { name: '450 Xu Tầng 11', description: 'Nhận ngay 450 Xu vào tài khoản', type: 'coins', value: 450, rarity: 'normal', probability: 18, tier: 11 },
    { name: '350 EXP Tầng 11', description: 'Nhận ngay 350 EXP thăng cấp', type: 'xp', value: 350, rarity: 'normal', probability: 15, tier: 11 },
    { name: 'Mảnh Rương Kho Báu Xu x7', description: '7 mảnh Rương Kho Báu Xu vào Kho', type: 'special_item', specialType: 'coin', specialValue: 5000, rewardForm: 'fragment', quantity: 7, rarity: 'normal', probability: 12, tier: 11 },
    { name: 'Mảnh Tuyệt Kỹ EXP x7', description: '7 mảnh Tuyệt Kỹ EXP vào Kho', type: 'special_item', specialType: 'exp', specialValue: 5000, rewardForm: 'fragment', quantity: 7, rarity: 'normal', probability: 10, tier: 11 },
    { name: '3 Vé Quay Tối Cao', description: 'Nhận ngay 3 Vé Gacha', type: 'tickets', value: 3, rarity: 'rare', probability: 11, tier: 11 },
    { name: 'Mảnh Rương Gacha (X10) x8', description: '8 mảnh Rương Gacha (X10) vào Kho', type: 'special_item', specialType: 'gacha_ticket', specialValue: 10, rewardForm: 'fragment', quantity: 8, rarity: 'rare', probability: 9, tier: 11 },
    { name: 'Rương Kho Báu Xu (5000 Xu)', description: 'Rương Kho Báu Xu nguyên vẹn vào Kho', type: 'special_item', specialType: 'coin', specialValue: 5000, rewardForm: 'full', quantity: 1, rarity: 'rare', probability: 7, tier: 11 },
    { name: 'Tuyệt Kỹ EXP (5000 EXP)', description: 'Tuyệt Kỹ EXP nguyên vẹn vào Kho', type: 'special_item', specialType: 'exp', specialValue: 5000, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 9, tier: 11 },
    { name: 'Áo Thun Growary (Shop)', description: 'Nhận trực tiếp Voucher Áo Thun Growary', type: 'item', rewardTitle: 'Áo Thun Growary', rarity: 'epic', probability: 6, tier: 11 },
    { name: 'Chìa Khóa Đỉnh Tầng 12: Kho Báu Rồng Thần', description: 'Kho Báu Rồng Thần + Thăng Đỉnh Tầng 12!', type: 'mystery_box', boxItemType: 'box_legendary_3', boxFallbackRarity: 'legendary', quantity: 1, rarity: 'legend', probability: 3, tier: 11, isTierKey: true },

    // TIER 12 APEX (3 Normal=46, 3 Rare=28, 2 Epic=18, 2 Legend=8, NO isTierKey)
    { name: '600 Xu Đỉnh Tháp', description: 'Nhận ngay 600 Xu Đỉnh Tháp', type: 'coins', value: 600, rarity: 'normal', probability: 18, tier: 12 },
    { name: '500 EXP Đỉnh Tháp', description: 'Nhận ngay 500 EXP Đỉnh Tháp', type: 'xp', value: 500, rarity: 'normal', probability: 15, tier: 12 },
    { name: 'Mảnh Rương Kho Báu Xu x10', description: '10 mảnh Rương Kho Báu Xu vào Kho', type: 'special_item', specialType: 'coin', specialValue: 5000, rewardForm: 'fragment', quantity: 10, rarity: 'normal', probability: 13, tier: 12 },
    { name: '5 Vé Quay Vô Cực', description: 'Nhận ngay 5 Vé Gacha', type: 'tickets', value: 5, rarity: 'rare', probability: 11, tier: 12 },
    { name: 'Mảnh Tuyệt Kỹ EXP x10', description: '10 mảnh Tuyệt Kỹ EXP vào Kho', type: 'special_item', specialType: 'exp', specialValue: 5000, rewardForm: 'fragment', quantity: 10, rarity: 'rare', probability: 9, tier: 12 },
    { name: 'Vé Free Ship Vô Hạn', description: 'Vé Free Ship Toàn Phần nguyên vẹn vào Kho', type: 'special_item', specialType: 'coupon_freeship', specialValue: 15000, rewardForm: 'full', quantity: 1, rarity: 'rare', probability: 8, tier: 12 },
    { name: 'Rương Gacha (X10)', description: 'Rương Gacha (X10) nguyên vẹn vào Kho', type: 'special_item', specialType: 'gacha_ticket', specialValue: 10, rewardForm: 'full', quantity: 1, rarity: 'epic', probability: 10, tier: 12 },
    { name: 'Kho Báu Thánh Giả Vô Ngân', description: 'Rương mùa Huyền Thoại vào Kho cá nhân', type: 'mystery_box', boxItemType: 'box_season_1_legendary', boxFallbackRarity: 'legendary', quantity: 1, rarity: 'epic', probability: 8, tier: 12 },
    { name: 'Kho Báu Rồng Thần (Apex)', description: 'Kho Báu Rồng Thần Tối Thượng vào Kho + Khung Vương Miện Đỉnh Tháp Mười Hai!', type: 'mystery_box', boxItemType: 'box_legendary_3', boxFallbackRarity: 'legendary', quantity: 1, rarity: 'legend', probability: 5, tier: 12, isTierKey: false, rewardFrameId: 'frame_gacha_12_apex' },
    { name: 'Tai Nghe Bluetooth (Shop Apex)', description: 'Nhận trực tiếp Voucher Tai Nghe Bluetooth', type: 'item', rewardTitle: 'Tai Nghe Bluetooth', rarity: 'legend', probability: 3, tier: 12, isTierKey: false },
];
