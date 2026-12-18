export interface QuizWeeklyScheduleTemplate {
    weekIndex: number;
    title: string;
    description: string;
    colorBg: string;
    colorIcon: string;
    iconName: string;
    attemptsPerDay: number;
    questionsPerAttempt: number;
    rewardPerCorrect: number;
}

/**
 * 12 consecutive weekly quiz contest templates (3 months, 3 attempts/day)
 * spanning history, science, languages, logic, and holistic knowledge.
 */
export const QUIZ_WEEKLY_SCHEDULE_3_MONTHS: QuizWeeklyScheduleTemplate[] = [
    {
        weekIndex: 1,
        title: 'Tuần 1: Khởi Động Tri Thức',
        description: 'Mở màn chuỗi 3 tháng đấu trí với kiến thức tổng hợp đa lĩnh vực, 3 lượt/ngày — đua Top 1–2–3 nhận Khung Sự Kiện!',
        colorBg: '#2563EB',
        colorIcon: '#FDE047',
        iconName: 'emoji-events',
        attemptsPerDay: 3,
        questionsPerAttempt: 5,
        rewardPerCorrect: 50,
    },
    {
        weekIndex: 2,
        title: 'Tuần 2: Hào Khí Sử Việt',
        description: 'Khám phá những dấu mốc lịch sử hào hùng của dân tộc Việt Nam và thế giới qua từng câu hỏi tốc độ.',
        colorBg: '#B91C1C',
        colorIcon: '#FACC15',
        iconName: 'history-edu',
        attemptsPerDay: 3,
        questionsPerAttempt: 5,
        rewardPerCorrect: 55,
    },
    {
        weekIndex: 3,
        title: 'Tuần 3: Sắc Màu Địa Lý',
        description: 'Chinh phục bản đồ thiên nhiên, kỳ quan thế giới và vùng miền Việt Nam với chuỗi streak điểm cao.',
        colorBg: '#0D9488',
        colorIcon: '#FEF08A',
        iconName: 'public',
        attemptsPerDay: 3,
        questionsPerAttempt: 5,
        rewardPerCorrect: 55,
    },
    {
        weekIndex: 4,
        title: 'Tuần 4: Bứt Phá Anh Ngữ',
        description: 'Thử thách từ vựng, ngữ pháp và giao tiếp tiếng Anh thực chiến — tăng tốc bảng xếp hạng cuối tháng 1.',
        colorBg: '#4F46E5',
        colorIcon: '#A5F3FC',
        iconName: 'translate',
        attemptsPerDay: 3,
        questionsPerAttempt: 6,
        rewardPerCorrect: 60,
    },
    {
        weekIndex: 5,
        title: 'Tuần 5: Tinh Hoa Văn Học',
        description: 'Cảm nhận vẻ đẹp ngôn từ, tác phẩm kinh điển và thành ngữ dân gian sâu sắc.',
        colorBg: '#9333EA',
        colorIcon: '#FDE68A',
        iconName: 'auto-stories',
        attemptsPerDay: 3,
        questionsPerAttempt: 5,
        rewardPerCorrect: 60,
    },
    {
        weekIndex: 6,
        title: 'Tuần 6: Khoa Học Kỳ Thú',
        description: 'Giải mã hiện tượng tự nhiên, vũ trụ bao la và các phát minh làm thay đổi thế giới.',
        colorBg: '#0284C7',
        colorIcon: '#FEF08A',
        iconName: 'science',
        attemptsPerDay: 3,
        questionsPerAttempt: 6,
        rewardPerCorrect: 65,
    },
    {
        weekIndex: 7,
        title: 'Tuần 7: Tư Duy Phản Xạ',
        description: 'Đấu trí siêu tốc với các câu hỏi logic và kiến thức đời sống thực tiễn — giữ vững phong độ 3 lượt/ngày!',
        colorBg: '#EA580C',
        colorIcon: '#FFFBEB',
        iconName: 'bolt',
        attemptsPerDay: 3,
        questionsPerAttempt: 6,
        rewardPerCorrect: 65,
    },
    {
        weekIndex: 8,
        title: 'Tuần 8: Công Dân Toàn Cầu',
        description: 'Nâng cao nhận thức xã hội, đạo đức học đường và kỹ năng sống văn minh hiện đại.',
        colorBg: '#059669',
        colorIcon: '#FEF9C3',
        iconName: 'psychology',
        attemptsPerDay: 3,
        questionsPerAttempt: 6,
        rewardPerCorrect: 70,
    },
    {
        weekIndex: 9,
        title: 'Tuần 9: Chinh Phục Tự Nhiên',
        description: 'Bước vào tháng thứ 3 với thử thách sinh thái, môi trường và khoa học ứng dụng.',
        colorBg: '#15803D',
        colorIcon: '#FDE047',
        iconName: 'eco',
        attemptsPerDay: 3,
        questionsPerAttempt: 7,
        rewardPerCorrect: 70,
    },
    {
        weekIndex: 10,
        title: 'Tuần 10: Tinh Tú Học Đường',
        description: 'Tổng hợp kiến thức liên môn từ lớp 6 đến lớp 12 — bứt phá điểm số Top 3 nhận Rương Sử Thi.',
        colorBg: '#7C3AED',
        colorIcon: '#FDE047',
        iconName: 'school',
        attemptsPerDay: 3,
        questionsPerAttempt: 7,
        rewardPerCorrect: 75,
    },
    {
        weekIndex: 11,
        title: 'Tuần 11: Siêu Cúp Tiền Chung Kết',
        description: 'Áp chót chặng đường 3 tháng — phần thưởng xu mỗi câu tăng mạnh, cơ hội săn Khung Avatar hiếm.',
        colorBg: '#C026D3',
        colorIcon: '#FEF08A',
        iconName: 'military-tech',
        attemptsPerDay: 3,
        questionsPerAttempt: 8,
        rewardPerCorrect: 80,
    },
    {
        weekIndex: 12,
        title: 'Tuần 12: Đại Chung Kết Quý',
        description: 'Tuần lễ vàng khép lại chuỗi 12 tuần Đấu Trường Tri Thức — tranh ngôi Quán Quân Quý!',
        colorBg: '#D97706',
        colorIcon: '#FFFFFF',
        iconName: 'workspace-premium',
        attemptsPerDay: 3,
        questionsPerAttempt: 8,
        rewardPerCorrect: 90,
    },
];
