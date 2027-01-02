// backend/prisma/clear-seed.js
require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

(async () => {
  try {
    // 1) Delete trivia first (cascade would handle it, but explicit is safer)
    const trivia = await prisma.trivia.deleteMany({
      where: {
        video: {
          moderationNote: { in: ['Seeded', 'Seeded trailer', 'Seeded short'] }
        }
      }
    });

    // 2) Delete soundtracks (if you seeded any)
    const soundtracks = await prisma.soundtrack.deleteMany({
      where: {
        video: {
          moderationNote: { in: ['Seeded', 'Seeded trailer', 'Seeded short'] }
        }
      }
    });

    // 3) Delete the seeded videos (cascades comments, likes, history,
    //    playlist items, tips, view events, categories via VideoCategory)
    const videos = await prisma.video.deleteMany({
      where: { moderationNote: { in: ['Seeded', 'Seeded trailer', 'Seeded short'] } }
    });

    console.log(`✅ Deleted:`);
    console.log(`   ${videos.count} videos (incl. trailers + shorts)`);
    console.log(`   ${trivia.count} trivia`);
    console.log(`   ${soundtracks.count} soundtracks`);
  } catch (err) {
    console.error('❌ Clear-seed failed:', err.message);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
})();