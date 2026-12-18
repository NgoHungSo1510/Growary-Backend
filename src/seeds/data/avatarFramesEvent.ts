import {
    animatedFrame,
    solidFrame,
    splitFrame,
    themedFrame,
    type AvatarFrameSeedSpec,
} from './avatarFramesChest';

/** 30 Event Avatar Frames (8 Common + 8 Rare + 8 Epic + 6 Legend) for Weekly Pools, Boss Collections, Quiz & Festivals. */
export const EVENT_AVATAR_FRAMES: AvatarFrameSeedSpec[] = [
    // 8 Common
    solidFrame('event', 201, 'frame_event_xuan_xanh', 'Mầm Xuân Thanh Khiết', 'Sắc xanh chồi non mùa xuân tràn đầy sức sống', '#22C55E'),
    solidFrame('event', 202, 'frame_event_ha_nang', 'Sắc Nắng Hạ Vàng', 'Ánh nắng mùa hạ rực rỡ ấm áp', '#EAB308'),
    solidFrame('event', 203, 'frame_event_thu_la', 'Sắc Thu Lá Phong', 'Màu lá phong đỏ cam dịu dàng tiết trời thu', '#EA580C'),
    solidFrame('event', 204, 'frame_event_dong_bang', 'Băng Tuyết Thanh Khiết', 'Sắc xanh băng giá tinh khôi mùa đông', '#60A5FA'),
    solidFrame('event', 205, 'frame_event_hoc_vien', 'Sắc Mực Học Đường', 'Màu xanh mực bút máy gắn liền với trang vở', '#3B82F6'),
    solidFrame('event', 206, 'frame_event_hoa_sen', 'Hồng Liên Thanh Khiết', 'Sắc hồng hoa sen thanh tao dịu mắt', '#EC4899'),
    solidFrame('event', 207, 'frame_event_ngoc_luu', 'Ngọc Lục Bảo Sáng', 'Sắc xanh ngọc lục bảo dành cho người chăm chỉ', '#14B8A6'),
    solidFrame('event', 208, 'frame_event_thach_anh', 'Thạch Anh Tím Nhẹ', 'Ánh tím thạch anh điềm tĩnh trong các thử thách', '#A855F7'),

    // 8 Rare
    splitFrame('event', 209, 'frame_event_tet_xuan', 'Song Sắc Đào – Mai', 'Sắc hồng hoa đào và vàng hoa mai đón Tết Việt', ['#F43F5E', '#FACC15']),
    splitFrame('event', 210, 'frame_event_quoc_khanh', 'Song Sắc Đỏ – Vàng', 'Hai sắc đỏ thắm và vàng tươi hào hùng', ['#DA251D', '#FFCD00']),
    splitFrame('event', 211, 'frame_event_bien_cat', 'Giao Thoa Biển – Cát', 'Sóng biển xanh biếc giao hòa bãi cát vàng mùa hè', ['#0284C7', '#FDE047']),
    splitFrame('event', 212, 'frame_event_ngay_dem', 'Giao Thoa Nhật – Nguyệt', 'Ánh mặt trời rạng rỡ đối lập màn đêm tĩnh lặng', ['#F59E0B', '#1E293B']),
    splitFrame('event', 213, 'frame_event_tri_thuc', 'Song Sắc Bút – Vở', 'Sắc xanh tri thức kết hợp mầm xanh phát triển', ['#2563EB', '#10B981']),
    splitFrame('event', 214, 'frame_event_hoang_hon_tim', 'Giao Thoa Tím – Hồng', 'Bầu trời hoàng hôn tím hồng lãng mạn', ['#7C3AED', '#F472B6']),
    splitFrame('event', 215, 'frame_event_rung_nui', 'Song Sắc Rừng – Sương', 'Rừng thông xanh thẫm ẩn hiện làn sương trắng', ['#15803D', '#CBD5E1']),
    splitFrame('event', 216, 'frame_event_thanh_tich', 'Giao Thoa Đồng – Bạc', 'Hai sắc huy chương đồng bạc ghi nhận nỗ lực', ['#D97706', '#94A3B8']),

    // 8 Epic
    themedFrame('event', 217, 'frame_event_co_viet_nam', 'Hào Khí Cờ Đỏ Sao Vàng', 'Niềm tự hào dân tộc rực cháy sắc đỏ sao vàng', ['#DA251D', '#FFCD00', '#991B1B'], 'flag_vn', '🇻🇳'),
    themedFrame('event', 218, 'frame_event_trung_thu', 'Lễ Hội Trung Thu Trăng Rằm', 'Đêm hội trăng rằm lồng đèn rực rỡ sắc màu', ['#1E1B4B', '#FACC15', '#F97316', '#EF4444'], 'mid_autumn', '🏮'),
    themedFrame('event', 219, 'frame_event_tet_co_truyen', 'Lễ Hội Tết Cổ Truyền', 'Không khí đoàn viên mai đào bánh chưng ngày Tết', ['#DC2626', '#FACC15', '#16A34A'], 'lunar_new_year', '🧧'),
    themedFrame('event', 220, 'frame_event_cuc_quang', 'Cực Quang Phương Bắc', 'Dải cực quang huyền ảo bừng sáng bầu trời đêm', ['#0F172A', '#10B981', '#06B6D4', '#8B5CF6'], 'aurora', '❄️'),
    themedFrame('event', 221, 'frame_event_khai_giang', 'Dấu Ấn Mùa Tựu Trường', 'Trang sách mở ra hành trình chinh phục học thuật', ['#1D4ED8', '#F59E0B', '#FFFFFF'], 'academic', '🎓'),
    themedFrame('event', 222, 'frame_event_trang_nguyen_quiz', 'Hào Khí Trạng Nguyên Quiz', 'Vinh danh thí sinh xuất sắc trên đấu trường Quiz', ['#B91C1C', '#F59E0B', '#FEF3C7'], 'quiz_scholar', '📜'),
    themedFrame('event', 223, 'frame_event_thien_ha_boss', 'Dấu Ấn Sát Thủ Boss', 'Chiến tích lẫy lừng từ các chiến dịch tiêu diệt Boss', ['#3B0764', '#EF4444', '#F97316'], 'boss_slayer', '🗡️'),
    themedFrame('event', 224, 'frame_event_champions_vong', 'Dấu Ấn Đấu Trường Danh Dự', 'Biểu tượng vinh danh top bảng xếp hạng tuần', ['#0F766E', '#FACC15', '#38BDF8'], 'arena', '🏅'),

    // 6 Legend
    animatedFrame('event', 225, 'frame_event_vuong_mien_tri_thuc', 'Vương Miện Tri Thức', 'Vương miện tối cao dành cho Quán quân Quiz Tuần', ['#2563EB', '#F59E0B', '#FEF08A', '#38BDF8'], 'spin', '🎓', 'quiz_champion'),
    animatedFrame('event', 226, 'frame_event_huyen_thoai_quiz', 'Huyền Thoại Đấu Trường Quiz', 'Hào quang trí tuệ lấp lánh suốt chuỗi cuộc thi 3 tháng', ['#7C3AED', '#EC4899', '#FACC15', '#F8FAFC'], 'shimmer', '⚡', 'quiz_legend'),
    animatedFrame('event', 227, 'frame_event_chinh_phuc_boss', 'Chinh Phục Huyền Thoại', 'Khung vinh quang hoàn thành Bộ Sưu Tập Boss', ['#991B1B', '#F97316', '#FACC15', '#1E293B'], 'pulse', '⚔️', 'boss_collection'),
    animatedFrame('event', 228, 'frame_event_dai_su_mua', 'Tuyệt Tác Tứ Quý Giao Mùa', 'Vòng quay bốn mùa xuân hạ thu đông bất tận', ['#22C55E', '#FACC15', '#F97316', '#38BDF8'], 'spin', '🌸', 'four_seasons'),
    animatedFrame('event', 229, 'frame_event_thien_ha_de_nhat', 'Huyền Thoại Quán Quân Tuần', 'Huy hiệu vàng ròng cho Top 1 Bảng Xếp Hạng Tuần', ['#F59E0B', '#EF4444', '#FEF08A', '#7C2D12'], 'shimmer', '🏆', 'weekly_top1'),
    animatedFrame('event', 230, 'frame_event_cuu_long_hoi', 'Tuyệt Tác Rồng Tiên Hội Tụ', 'Khí phách rồng tiên rực sáng trong các đại lễ hội', ['#DC2626', '#FACC15', '#0EA5E9', '#FFFBEB'], 'pulse', '🐲', 'heritage'),
];
