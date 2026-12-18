import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config();

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/growary';

export async function seedAccounts(disconnect = false): Promise<void> {
    if (mongoose.connection.readyState === 0) {
        await mongoose.connect(MONGODB_URI);
        console.log('✅ Connected to MongoDB');
    }

    const db = mongoose.connection.db!;
    const usersCol = db.collection('users');

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash('admin123', salt);

    // Admin account
    await usersCol.updateOne(
        { email: 'admin@growary.vn' },
        {
            $set: {
                username: 'admin',
                role: 'admin',
                coins: 99999,
                xp: 99999,
                level: 500,
                currentPoints: 99999,
                totalPointsEarned: 99999,
                currentStreak: 0,
                longestStreak: 0,
                settings: { pushNotifications: true, timezone: 'Asia/Ho_Chi_Minh' },
                avatar: 'https://cdn3d.iconscout.com/3d/premium/thumb/cute-robot-waving-hand-6332707-5209353.png',
                updatedAt: new Date()
            },
            $setOnInsert: {
                password: hashedPassword,
                createdAt: new Date()
            }
        },
        { upsert: true }
    );
    console.log('👑 Admin seeded: admin@growary.vn / admin123');

    // Test user
    const userPass = await bcrypt.hash('admin123', salt);
    await usersCol.updateOne(
        { email: 'test@growary.vn' },
        {
            $set: {
                username: 'testuser',
                role: 'user',
                coins: 150,
                xp: 350,
                level: 2,
                currentPoints: 150,
                totalPointsEarned: 350,
                currentStreak: 5,
                longestStreak: 12,
                settings: { pushNotifications: true, timezone: 'Asia/Ho_Chi_Minh' },
                avatar: 'https://cdn3d.iconscout.com/3d/premium/thumb/cute-robot-waving-hand-6332707-5209353.png',
                updatedAt: new Date()
            },
            $setOnInsert: {
                password: userPass,
                createdAt: new Date()
            }
        },
        { upsert: true }
    );
    console.log('👤 Test user seeded: test@growary.vn / admin123');

    // QA User account test123@gmail.com / test123 (non-destructive on re-run)
    const qaUserPass = await bcrypt.hash('test123', salt);
    await usersCol.updateOne(
        { email: 'test123@gmail.com' },
        {
            $set: {
                email: 'test123@gmail.com',
                username: 'test123',
                role: 'user',
                settings: { pushNotifications: true, timezone: 'Asia/Ho_Chi_Minh' },
                avatar: 'https://cdn3d.iconscout.com/3d/premium/thumb/cute-robot-waving-hand-6332707-5209353.png',
                updatedAt: new Date(),
            },
            $setOnInsert: {
                password: qaUserPass,
                coins: 500,
                gachaTickets: 10,
                xp: 0,
                level: 1,
                currentPoints: 500,
                totalPointsEarned: 500,
                currentStreak: 0,
                longestStreak: 0,
                unlockedAvatarFrames: [],
                avatarFrame: null,
                seasonBadges: [],
                vipTier: 0,
                claimedVipTiers: [],
                monthlySpending: 0,
                pendingCashback: 0,
                totalCoinsSpent: 0,
                createdAt: new Date(),
            },
        },
        { upsert: true }
    );
    console.log('🧪 QA user seeded: test123@gmail.com / test123');

    if (disconnect) {
        await mongoose.disconnect();
    }
    console.log('✅ Account seed done!');
}

if (require.main === module) {
    seedAccounts(true).catch(err => { console.error('❌ Seed failed:', err); process.exit(1); });
}
