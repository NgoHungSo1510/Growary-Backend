import {
    animatedFrame,
    solidFrame,
    splitFrame,
    themedFrame,
    type AvatarFrameSeedSpec,
} from './avatarFramesChest';

/** 12 Gacha-wheel Avatar Frames (3 Common + 3 Rare + 3 Epic + 3 Legend) for 12-tier milestones & Admin wheel config. */
export const GACHA_AVATAR_FRAMES: AvatarFrameSeedSpec[] = [
    // 3 Common
    solidFrame('gacha', 101, 'frame_gacha_3_spark', 'Sắc Tia Lửa Khởi Đầu', 'Ánh cam rực rỡ mốc Chìa Tầng 3 Vòng Quay', '#F97316'),
    solidFrame('gacha', 102, 'frame_gacha_common_bich', 'Sắc Lam Bích Vòng Quay', 'Sắc xanh lam bích thanh thoát cho Vòng Quay may mắn', '#06B6D4'),
    solidFrame('gacha', 103, 'frame_gacha_common_mai', 'Hồng Mai Dịu Nhẹ', 'Sắc hồng hoa mai tươi tắn dành riêng cho Vòng Quay', '#F472B6'),

    // 3 Rare
    splitFrame('gacha', 104, 'frame_gacha_6_twin', 'Song Sắc Băng – Hỏa', 'Hai cực băng hỏa phân tách mốc Chìa Tầng 6 Vòng Quay', ['#0EA5E9', '#EF4444']),
    splitFrame('gacha', 105, 'frame_gacha_rare_lam_vang', 'Song Sắc Lam – Vàng', 'Ánh lam thẳm song hành vàng kim trên Vòng Quay', ['#2563EB', '#FACC15']),
    splitFrame('gacha', 106, 'frame_gacha_rare_do_tim', 'Giao Thoa Đỏ – Tím', 'Giao thoa sắc đỏ rượu và tím mộng mơ trên Vòng Quay', ['#E11D48', '#8B5CF6']),

    // 3 Epic
    themedFrame('gacha', 107, 'frame_gacha_9_astral', 'Dấu Ấn Tinh Tú Tầng Chín', 'Ánh sao tụ hội mốc Chìa Tầng 9 Vòng Quay', ['#4338CA', '#06B6D4', '#FDE047'], 'astral', '🌌'),
    themedFrame('gacha', 108, 'frame_gacha_epic_nguyet', 'Hào Khí Nguyệt Quế Vòng Quay', 'Vòng nguyệt quế vinh danh người chinh phục tầng cao', ['#059669', '#F59E0B', '#ECFDF5'], 'laurel', '🏆'),
    themedFrame('gacha', 109, 'frame_gacha_epic_phong_ba', 'Hào Khí Phong Ba Điện Quang', 'Sấm sét rền vang trên hành trình leo tháp Vòng Quay', ['#1D4ED8', '#38BDF8', '#FACC15', '#0F172A'], 'storm', '⚡'),

    // 3 Legend
    animatedFrame('gacha', 110, 'frame_gacha_12_apex', 'Vương Miện Đỉnh Tháp Mười Hai', 'Tuyệt tác xoay tròn tại đỉnh cao Tầng 12 Vòng Quay', ['#F59E0B', '#EC4899', '#8B5CF6', '#FEF08A'], 'spin', '👑', 'apex'),
    animatedFrame('gacha', 111, 'frame_gacha_legend_phuong', 'Huyền Thoại Phượng Hoàng Lửa', 'Hào quang phượng hoàng bất tử rực cháy theo nhịp', ['#DC2626', '#F97316', '#FACC15', '#FFF7ED'], 'pulse', '🔥', 'phoenix'),
    animatedFrame('gacha', 112, 'frame_gacha_legend_ngan_ha', 'Tuyệt Tác Ngân Hà Vĩnh Cửu', 'Dải ngân hà lấp lánh ánh sao cho bậc đại cao thủ', ['#312E81', '#06B6D4', '#EC4899', '#E0F2FE'], 'shimmer', '💫', 'galaxy'),
];
