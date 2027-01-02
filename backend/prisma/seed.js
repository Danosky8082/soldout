// backend/prisma/seed.js
require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');

if (!process.env.DATABASE_URL) {
  console.error('❌ DATABASE_URL is not set. Check your .env file.');
  process.exit(1);
}

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

// ── Replace with your real Cloudinary URLs ────────────────────
const SAMPLE_LONG_VIDEO  = 'https://res.cloudinary.com/u2atj2gm/video/upload/v…/avengers-doomsday.mp4';
const SAMPLE_SHORT_VIDEO = 'https://res.cloudinary.com/demo/video/upload/dog.mp4';
const SAMPLE_THUMB       = 'https://res.cloudinary.com/u2atj2gm/image/upload/v…/avengers-doomsday.jpg';

// ── Which user owns the seeded videos? ────────────────────────
// Set to an existing user's email, or leave null to pick the first user in the DB.
const OWNER_EMAIL = null;

// ── Categories (upserted if missing) ──────────────────────────
const CATEGORY_DEFS = [
  { name: 'Music',     slug: 'music' },
  { name: 'Dance',     slug: 'dance' },
  { name: 'Religion',  slug: 'religion' },
  { name: 'Family',    slug: 'family' },
  { name: 'Comedy',    slug: 'comedy' },
  { name: 'Education', slug: 'education' },
  { name: 'Film',      slug: 'film' },
  { name: 'Shorts',    slug: 'shorts' },   // ⚠️ required for the Shorts feed
];

// ── Long-form videos ──────────────────────────────────────────
const LONG_VIDEOS = [
  { title: 'Afrobeats Mix 2024', description: 'A short mix of top Afrobeats tracks.', synopsis: 'A curated mix showcasing Afrobeats sounds of 2024.', categorySlugs: ['music', 'dance'], duration: '03:12', views: 1500 },
  { title: 'Sunday Sermon — Faith Over Fear', description: 'A message about overcoming fear through faith.', synopsis: 'A Sunday morning sermon focused on faith and resilience.', categorySlugs: ['religion', 'family'], duration: '12:45', views: 240 },
  { title: 'Lagos Dance Challenge', description: 'Watch the viral Lagos dance challenge.', synopsis: 'Young dancers compete in a Lagos-based dance challenge.', categorySlugs: ['dance', 'music'], duration: '04:30', views: 8300 },
  { title: 'Family Vlog — Cooking Together', description: 'A family cooking session with recipes.', synopsis: 'A heartwarming cooking session with the whole family.', categorySlugs: ['family', 'comedy'], duration: '09:20', views: 640 },
  { title: 'Learning Yoruba Basics', description: 'An educational lesson on basic Yoruba phrases.', synopsis: 'A beginner lesson on the Yoruba language.', categorySlugs: ['education'], duration: '06:15', views: 520 },
  { title: 'Stand-up Comedy Night', description: 'A live comedy set from a Lagos comedy club.', synopsis: 'An hour of stand-up comedy recorded live.', categorySlugs: ['comedy'], duration: '02:55', views: 3200 },
];

// ── 2026–2027 trailers (long-form, with quotes + goofs) ───────
const TRAILERS = [
  {
    title: 'Avengers: Doomsday — Official Trailer',
    description: 'Marvel Studios’ Avengers: Doomsday official trailer. In theaters December 18, 2026.',
    synopsis: 'The Avengers face a new threat in the next chapter of the Marvel Cinematic Universe.',
    duration: '02:15', views: 1200000, categorySlugs: ['film'],
    videoUrl: '', thumbnailUrl: '',
    quotes: ['Hell answers to me, for I. Am. Doom.', 'We need everyone. Every hero. Every world.'],
    goofs: 'The teaser listed May 2026; the final trailer corrected it to December 18, 2026.'
  },
  {
    title: 'Star Wars: The Mandalorian and Grogu — Official Trailer',
    description: 'Din Djarin and Grogu return in the first Star Wars film since The Rise of Skywalker.',
    synopsis: 'The New Republic enlists Din Djarin and Grogu to protect the galaxy.',
    duration: '02:30', views: 980000, categorySlugs: ['film'],
    videoUrl: '', thumbnailUrl: '',
    quotes: ['This is the way.', 'Grogu, we have work to do.'],
    goofs: 'The Razor Crest has its left engine intact — it was destroyed in The Book of Boba Fett.'
  },
  {
    title: 'Godzilla x Kong: Supernova — Official Teaser',
    description: 'A cosmic threat puts Godzilla and Kong’s alliance at risk. In theaters March 26, 2027.',
    synopsis: 'Monarch investigates crystalline meteors as the Titans face a new crisis.',
    duration: '01:45', views: 450000, categorySlugs: ['film'],
    videoUrl: '', thumbnailUrl: '',
    quotes: ['Two kings. One world. Zero survivors if we fail.'],
    goofs: 'The Tokyo skyline contains a building that was demolished in 2024.'
  },
  {
    title: 'Toy Story 5 — Official Trailer',
    description: 'Woody, Buzz, and the gang are back. In theaters June 19, 2026.',
    synopsis: 'The toys face a new challenge in the fifth installment of the Toy Story franchise.',
    duration: '02:00', views: 2100000, categorySlugs: ['film', 'family'],
    videoUrl: '', thumbnailUrl: '',
    quotes: ['To infinity and… oh, you\'ve heard this one.', 'Some toys never grow old.'],
    goofs: 'Pizza Planet truck shows a 1995 license plate — a nod to the original film.'
  },
  {
    title: 'Spider-Man: Beyond the Spider-Verse — Trailer',
    description: 'Miles Morales returns in the next Spider-Verse chapter. June 18, 2027.',
    synopsis: 'Miles faces his greatest challenge yet in the animated Spider-Verse saga.',
    duration: '02:10', views: 1800000, categorySlugs: ['film'],
    videoUrl: '', thumbnailUrl: '',
    quotes: ['Anyone can wear the mask. Even me.', 'You don\'t have to save everyone to be a hero.'],
    goofs: 'Gwen’s watch shows 6:18 in one shot, then 5:18 — an editing continuity cut.'
  },
  {
    title: 'Shrek 5 — Official Trailer',
    description: 'The ogre is back. In theaters June 30, 2027.',
    synopsis: 'Shrek and friends return for a new adventure in the fifth Shrek film.',
    duration: '01:50', views: 1500000, categorySlugs: ['film', 'family'],
    videoUrl: '', thumbnailUrl: '',
    quotes: ['Ogres are like onions. They stink after a while.', 'Somebody once told me… it\'s been 25 years.'],
    goofs: 'The "25 years" title card arrives 26 years after Shrek\'s original 2001 release.'
  }
];

// ── Shorts (tagged with 'shorts' so they appear in the Shorts feed) ──
const SHORTS = [
  { title: 'Quick Afrobeat dance #shorts',     duration: '00:30', views: 4200,   categorySlugs: ['shorts', 'dance'] },
  { title: 'One-minute comedy #shorts',        duration: '00:45', views: 1800,   categorySlugs: ['shorts', 'comedy'] },
  { title: 'Faith tip of the day #shorts',     duration: '00:50', views: 920,    categorySlugs: ['shorts', 'religion'] },
  { title: 'Cooking tip #shorts',              duration: '00:58', views: 2500,   categorySlugs: ['shorts', 'family'] },
  { title: 'Learn Yoruba in 30s #shorts',      duration: '00:40', views: 1100,   categorySlugs: ['shorts', 'education'] },
  { title: 'Avengers Doomsday teaser #shorts', duration: '00:30', views: 85000,  categorySlugs: ['shorts', 'film'] },
  { title: 'Godzilla x Kong Supernova #shorts',duration: '00:25', views: 42000,  categorySlugs: ['shorts', 'film'] },
  { title: 'Shrek 5 first look #shorts',       duration: '00:20', views: 120000, categorySlugs: ['shorts', 'film'] },
];

// ── Per-video trivia ──────────────────────────────────────────
// Attached to videos by their title (video must already be in
// LONG_VIDEOS or TRAILERS — the lookup happens in main()).
// `answerIndex` is the index in `options` that is correct.
const VIDEO_TRIVIA = [
  {
    videoTitle: 'Afrobeats Mix 2024',
    trivia: [
      {
        question: 'Which year does this Afrobeats mix celebrate?',
        options: ['2022', '2023', '2024', '2025'],
        answerIndex: 2
      },
      {
        question: 'Which region is Afrobeats most associated with?',
        options: ['West Africa', 'East Africa', 'North America', 'Europe'],
        answerIndex: 0
      }
    ]
  },
  {
    videoTitle: 'Avengers: Doomsday — Official Trailer',
    trivia: [
      {
        question: 'When does Avengers: Doomsday release in theaters?',
        options: ['May 1, 2026', 'December 18, 2026', 'June 18, 2027', 'March 26, 2027'],
        answerIndex: 1
      },
      {
        question: 'Who is the villain in Avengers: Doomsday?',
        options: ['Thanos', 'Kang', 'Doctor Doom', 'Loki'],
        answerIndex: 2
      }
    ]
  },
  {
    videoTitle: 'Shrek 5 — Official Trailer',
    trivia: [
      {
        question: 'When is Shrek 5 scheduled to release?',
        options: ['June 19, 2026', 'June 30, 2027', 'December 18, 2026', 'March 26, 2027'],
        answerIndex: 1
      },
      {
        question: 'Which character famously says "Ogres are like onions"?',
        options: ['Donkey', 'Fiona', 'Shrek', 'Puss in Boots'],
        answerIndex: 2
      }
    ]
  }
];

// ─────────────────────────────────────────────────────────────
async function main() {
  // 1) Upsert categories
  const categories = {};
  for (const def of CATEGORY_DEFS) {
    const c = await prisma.category.upsert({
      where: { slug: def.slug }, update: {}, create: def
    });
    categories[def.slug] = c;
  }
  console.log(`✅ categories ready (${Object.keys(categories).length})`);

  // 2) Find an existing user to own the videos
  let owner;
  if (OWNER_EMAIL) {
    owner = await prisma.user.findUnique({ where: { email: OWNER_EMAIL } });
    if (!owner) throw new Error(`No user found with email ${OWNER_EMAIL}`);
  } else {
    owner = await prisma.user.findFirst({ orderBy: { createdAt: 'asc' } });
    if (!owner) throw new Error('No users exist yet — sign up through the app first, then re-run this seed.');
  }
  console.log(`✅ owner user: ${owner.name} <${owner.email}> (${owner.id})`);

  // 3) Long-form videos
  let longInserted = 0, longSkipped = 0;
  for (const v of LONG_VIDEOS) {
    const exists = await prisma.video.findFirst({ where: { title: v.title } });
    if (exists) { longSkipped++; continue; }
    await prisma.video.create({
      data: {
        title: v.title, description: v.description, synopsis: v.synopsis,
        duration: v.duration, views: v.views,
        status: 'APPROVED', moderationNote: 'Seeded',
        videoUrl: SAMPLE_LONG_VIDEO, thumbnailUrl: SAMPLE_THUMB,
        userId: owner.id,
        categories: { create: v.categorySlugs.map(slug => ({ categoryId: categories[slug].id })) }
      }
    });
    longInserted++;
  }
  console.log(`✅ long-form videos: ${longInserted} inserted, ${longSkipped} skipped`);

  // 4) Trailers
  let trailerInserted = 0, trailerSkipped = 0;
  for (const t of TRAILERS) {
    const exists = await prisma.video.findFirst({ where: { title: t.title } });
    if (exists) { trailerSkipped++; continue; }
    await prisma.video.create({
      data: {
        title: t.title, description: t.description, synopsis: t.synopsis,
        duration: t.duration, views: t.views,
        status: 'APPROVED', moderationNote: 'Seeded trailer',
        videoUrl: t.videoUrl || SAMPLE_LONG_VIDEO,
        thumbnailUrl: t.thumbnailUrl || SAMPLE_THUMB,
        quotes: t.quotes?.length ? JSON.stringify(t.quotes) : null,
        goofs: t.goofs || null,
        userId: owner.id,
        categories: { create: t.categorySlugs.map(slug => ({ categoryId: categories[slug].id })) }
      }
    });
    trailerInserted++;
  }
  console.log(`✅ trailers: ${trailerInserted} inserted, ${trailerSkipped} skipped`);

  // 5) Shorts
  let shortInserted = 0, shortSkipped = 0;
  for (const s of SHORTS) {
    const exists = await prisma.video.findFirst({ where: { title: s.title } });
    if (exists) { shortSkipped++; continue; }
    await prisma.video.create({
      data: {
        title: s.title, description: 'Seeded short', synopsis: s.title,
        duration: s.duration, views: s.views,
        status: 'APPROVED', moderationNote: 'Seeded short',
        videoUrl: SAMPLE_SHORT_VIDEO, thumbnailUrl: SAMPLE_THUMB,
        userId: owner.id,
        categories: { create: s.categorySlugs.map(slug => ({ categoryId: categories[slug].id })) }
      }
    });
    shortInserted++;
  }
  console.log(`✅ shorts: ${shortInserted} inserted, ${shortSkipped} skipped`);

  // 6) Per-video trivia
  let triviaInserted = 0, triviaSkipped = 0;
  for (const { videoTitle, trivia } of VIDEO_TRIVIA) {
    const video = await prisma.video.findFirst({ where: { title: videoTitle } });
    if (!video) {
      console.warn(`⚠️  video not found for trivia: "${videoTitle}" — skipping`);
      continue;
    }
    for (const t of trivia) {
      // Skip if a trivia with the same question already exists for this video
      const exists = await prisma.trivia.findFirst({
        where: { videoId: video.id, question: t.question }
      });
      if (exists) { triviaSkipped++; continue; }
      await prisma.trivia.create({
        data: {
          question: t.question,
          options: t.options,
          answerIndex: t.answerIndex,
          videoId: video.id
        }
      });
      triviaInserted++;
    }
  }
  console.log(`✅ trivia: ${triviaInserted} inserted, ${triviaSkipped} skipped`);

  console.log('\n🎉 Seed complete.');
  console.log(`   Long-form: ${LONG_VIDEOS.length + TRAILERS.length} total`);
  console.log(`   Shorts:    ${SHORTS.length} total`);
  console.log(`   Trivia:    ${VIDEO_TRIVIA.reduce((n, v) => n + v.trivia.length, 0)} total (across ${VIDEO_TRIVIA.length} videos)`);
}

main()
  .catch((e) => { console.error('❌ Seed failed:', e.message); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });