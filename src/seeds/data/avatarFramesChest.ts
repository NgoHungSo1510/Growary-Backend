import type {
    AvatarFrameAnimationType,
    AvatarFrameRarity,
    AvatarFrameSourcePool,
    AvatarFrameVisualMode,
} from '../../shared/avatarFrame';

export interface AvatarFrameSeedSpec {
    frameId: string;
    name: string;
    description: string;
    rarity: AvatarFrameRarity;
    sourcePool: AvatarFrameSourcePool;
    visualMode: AvatarFrameVisualMode;
    colors: string[];
    animationType: AvatarFrameAnimationType;
    badgeIcon?: string;
    themeTag?: string;
    exclusiveBoxItemType?: string;
    order: number;
}

export const solidFrame = (
    sourcePool: AvatarFrameSourcePool,
    order: number,
    frameId: string,
    name: string,
    description: string,
    color: string,
    exclusiveBoxItemType?: string
): AvatarFrameSeedSpec => ({
    frameId, name, description, rarity: 'common', sourcePool,
    visualMode: 'solid', colors: [color], animationType: 'none',
    ...(exclusiveBoxItemType ? { exclusiveBoxItemType } : {}),
    order,
});

export const splitFrame = (
    sourcePool: AvatarFrameSourcePool,
    order: number,
    frameId: string,
    name: string,
    description: string,
    colors: [string, string],
    exclusiveBoxItemType?: string
): AvatarFrameSeedSpec => ({
    frameId, name, description, rarity: 'rare', sourcePool,
    visualMode: 'split', colors, animationType: 'none',
    ...(exclusiveBoxItemType ? { exclusiveBoxItemType } : {}),
    order,
});

export const themedFrame = (
    sourcePool: AvatarFrameSourcePool,
    order: number,
    frameId: string,
    name: string,
    description: string,
    colors: string[],
    themeTag: string,
    badgeIcon: string,
    exclusiveBoxItemType?: string
): AvatarFrameSeedSpec => ({
    frameId, name, description, rarity: 'epic', sourcePool,
    visualMode: 'themed', colors, animationType: 'none',
    themeTag, badgeIcon,
    ...(exclusiveBoxItemType ? { exclusiveBoxItemType } : {}),
    order,
});

export const animatedFrame = (
    sourcePool: AvatarFrameSourcePool,
    order: number,
    frameId: string,
    name: string,
    description: string,
    colors: string[],
    animationType: 'spin' | 'pulse' | 'shimmer',
    badgeIcon: string,
    themeTag?: string,
    exclusiveBoxItemType?: string
): AvatarFrameSeedSpec => ({
    frameId, name, description, rarity: 'legend', sourcePool,
    visualMode: 'animated', colors, animationType, badgeIcon,
    ...(themeTag ? { themeTag } : {}),
    ...(exclusiveBoxItemType ? { exclusiveBoxItemType } : {}),
    order,
});

/** 24 Chest-exclusive Avatar Frames (5 Common + 6 Rare + 9 Epic + 4 Legend) mapped 1-1 to all 24 Mystery Boxes. */
export const CHEST_AVATAR_FRAMES: AvatarFrameSeedSpec[] = [
    // 5 Common (box_common_1..4 + box_season_1_common)
    solidFrame('chest', 1, 'frame_chest_tan_thu', 'Sắc Ngọc Bích', 'Khung đơn sắc ngọc bích thanh mát từ Rương Tân Thủ', '#10B981', 'box_common_1'),
    solidFrame('chest', 2, 'frame_chest_sang_som', 'Hổ Phách Thuần Khiết', 'Ánh vàng hổ phách dịu ấm từ Hộp Quà Sáng Sớm', '#F59E0B', 'box_common_2'),
    solidFrame('chest', 3, 'frame_chest_go_tron', 'Sắc Gỗ Trầm', 'Sắc nâu gỗ trầm mộc mạc từ Túi Gỗ Trơn', '#B45309', 'box_common_3'),
    solidFrame('chest', 4, 'frame_chest_nho_nho', 'Thiên Thanh Sương Mai', 'Sắc xanh sương mai nhẹ nhàng từ Gói Quà Nho Nhỏ', '#38BDF8', 'box_common_4'),
    solidFrame('chest', 5, 'frame_chest_mua_khoi_hanh', 'Khởi Hành Thanh Khiết', 'Sắc chàm thanh khiết từ Túi Quà Mùa Khởi Hành', '#6366F1', 'box_season_1_common'),

    // 6 Rare (box_common_5 + box_rare_1..4 + box_season_1_rare)
    splitFrame('chest', 6, 'frame_chest_dong_co', 'Song Sắc Thảo Nguyên', 'Hai sắc xanh cỏ và vàng nắng từ Rương Đồng Cỏ', ['#22C55E', '#EAB308'], 'box_common_5'),
    splitFrame('chest', 7, 'frame_chest_bac_sang', 'Song Sắc Bạc – Thiên Thanh', 'Ánh bạc tinh tế giao thoa xanh dương từ Rương Bạc Sáng Bóng', ['#94A3B8', '#0EA5E9'], 'box_rare_1'),
    splitFrame('chest', 8, 'frame_chest_hoang_hon', 'Giao Thoa Hoàng Hôn', 'Ranh giới cam hoàng hôn và tím chiều từ Hộp Quà Hoàng Hôn', ['#F97316', '#7C3AED'], 'box_rare_2'),
    splitFrame('chest', 9, 'frame_chest_gam_do', 'Song Sắc Son – Kim', 'Lụa đỏ son sánh đôi viền vàng kim từ Túi Gấm Đỏ', ['#DC2626', '#FBBF24'], 'box_rare_3'),
    splitFrame('chest', 10, 'frame_chest_bi_an', 'Giao Thoa Lam – Lục', 'Sắc xanh thẳm hòa cùng ngọc lục từ Rương Bí Ẩn Vừa', ['#2563EB', '#14B8A6'], 'box_rare_4'),
    splitFrame('chest', 11, 'frame_chest_chien_binh', 'Song Sắc Kỷ Luật', 'Thép xám trầm đối lập lam băng từ Rương Chiến Binh Kỷ Luật', ['#1E293B', '#38BDF8'], 'box_season_1_rare'),

    // 9 Epic (box_rare_5..6 + box_epic_1..6 + box_season_1_epic)
    themedFrame('chest', 12, 'frame_chest_bat_ngo', 'Dấu Ấn Pháo Hoa Bất Ngờ', 'Sắc màu rực rỡ bất ngờ từ Hộp Quà Bất Ngờ', ['#EC4899', '#F59E0B', '#6366F1'], 'surprise', '🎁', 'box_rare_5'),
    themedFrame('chest', 13, 'frame_chest_ve_binh', 'Hào Khí Khiên Vệ Binh', 'Thép lam và vàng đồng uy nghiêm từ Rương Vệ Binh', ['#1D4ED8', '#CBD5E1', '#F59E0B'], 'guardian', '🛡️', 'box_rare_6'),
    themedFrame('chest', 14, 'frame_chest_vang_ruc', 'Hào Khí Kim Quang Rực Rỡ', 'Ánh hoàng kim đa tầng từ Rương Vàng Rực Rỡ', ['#F59E0B', '#FEF08A', '#B45309'], 'gold', '✨', 'box_epic_1'),
    themedFrame('chest', 15, 'frame_chest_da_tiec', 'Lễ Hội Đêm Dạ Tiệc', 'Sắc tím hồng dạ hội sang trọng từ Hộp Quà Dạ Tiệc', ['#7C3AED', '#EC4899', '#FDE047'], 'gala', '🎭', 'box_epic_2'),
    themedFrame('chest', 16, 'frame_chest_ma_thuat', 'Dấu Ấn Cổ Ngữ Ma Thuật', 'Luồng ma lực tím lam huyền bí từ Rương Ma Thuật', ['#6D28D9', '#06B6D4', '#C084FC'], 'arcane', '🔮', 'box_epic_3'),
    themedFrame('chest', 17, 'frame_chest_thuong_luu', 'Dấu Ấn Hoàng Tộc Quý Phái', 'Sắc đỏ rượu vang và vàng quý tộc từ Hộp Quà Thượng Lưu', ['#991B1B', '#F59E0B', '#1E1B4B'], 'royal', '⚜️', 'box_epic_4'),
    themedFrame('chest', 18, 'frame_chest_dai_duong', 'Hào Khí Hải Lưu San Hô', 'Bản hòa ca đại dương sâu thẳm từ Rương Báu Đại Dương', ['#0284C7', '#2DD4BF', '#F43F5E', '#0F172A'], 'ocean', '🌊', 'box_epic_5'),
    themedFrame('chest', 19, 'frame_chest_khong_gian', 'Dấu Ấn Tinh Vân Không Gian', 'Dải tinh vân đa chiều từ Túi Không Gian', ['#312E81', '#8B5CF6', '#22D3EE', '#F472B6'], 'cosmos', '🪐', 'box_epic_6'),
    themedFrame('chest', 20, 'frame_chest_tinh_anh', 'Hào Khí Sứ Mệnh Tinh Anh', 'Biểu tượng tinh anh Sổ Sứ Mệnh từ Hòm Báu Tinh Anh', ['#4F46E5', '#F59E0B', '#EC4899'], 'season_elite', '⚔️', 'box_season_1_epic'),

    // 4 Legend (box_legendary_1..3 + box_season_1_legendary)
    animatedFrame('chest', 21, 'frame_chest_hoang_gia', 'Vương Miện Hoàng Kim Bất Diệt', 'Hào quang vương giả xoay tròn từ Rương Báu Hoàng Gia', ['#F59E0B', '#FDE047', '#DC2626', '#FFFBEB'], 'spin', '👑', 'royal_crown', 'box_legendary_1'),
    animatedFrame('chest', 22, 'frame_chest_sieu_khong_lo', 'Tuyệt Tác Nhật Thực Vĩ Đại', 'Nhịp đập ánh sáng vĩ đại từ Hộp Quà Siêu Khổng Lồ', ['#F97316', '#FACC15', '#7C3AED', '#1E1B4B'], 'pulse', '☀️', 'eclipse', 'box_legendary_2'),
    animatedFrame('chest', 23, 'frame_chest_rong_than', 'Long Lân Hộ Mệnh Tối Thượng', 'Vảy rồng lấp lánh thần uy từ Kho Báu Rồng Thần', ['#EF4444', '#F59E0B', '#10B981', '#FEF08A'], 'shimmer', '🐉', 'dragon', 'box_legendary_3'),
    animatedFrame('chest', 24, 'frame_chest_thanh_gia', 'Huyền Thoại Thánh Giả Vô Ngân', 'Tinh tú xoay chuyển vô tận từ Kho Báu Thánh Giả Vô Ngân', ['#6366F1', '#22D3EE', '#F59E0B', '#F8FAFC'], 'spin', '🌟', 'saint', 'box_season_1_legendary'),
];
