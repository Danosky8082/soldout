require('dotenv/config');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const {
  signToken, signRefreshToken, authRequired, adminRequired, authOptional
} = require('./auth');
const {
  registerSchema, loginSchema, commentSchema,
  triviaSchema, soundtrackSchema, reportSchema, validate
} = require('./validation');

const { moderateUpload } = require('./moderation');

const crypto = require('crypto');
const { sendVerificationEmail, sendPasswordResetEmail } = require('./email');

const passport = require('./passport');
const session = require('express-session');

const { sendPushToUser } = require('./push');

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

const DEFAULT_CATEGORIES = [
  // Movies & TV
  'Action', 'Adventure', 'Animation', 'Anime', 'Biography',
  'Comedy', 'Crime', 'Documentary', 'Drama', 'Family',
  'Fantasy', 'History', 'Horror', 'Musical', 'Mystery',
  'Romance', 'Sci-Fi', 'Thriller', 'War', 'Western',
  'Short Films', 'Trailers', 'Movie Clips', 'Nollywood',

  // Creator / Social
  'Music', 'Dance', 'Podcasts', 'Comedy Skits', 'Reaction videos',
  'Gaming', 'Filmmaking', 'Vlogs', 'Challenges', 'Behind the Scenes',
  'Interviews', 'Tutorials', 'Education', 'Tech', 'Science',

  // Lifestyle & Culture
  'Sports', 'Fitness', 'Food', 'Travel', 'Fashion',
  'Beauty', 'Health', 'News', 'Politics', 'Religion',
  'Culture', 'Kids', 'DIY', 'Cars', 'Business',

  // Other
  'Trailers & Teasers', 'Soundtracks', 'Live', 'Shorts', 'Uncategorized'
];

async function ensureCategories() {
  for (const name of DEFAULT_CATEGORIES) {
    const slug = name.toLowerCase().replace(/\s+/g, '-');
    await prisma.category.upsert({
      where: { slug },
      update: {},
      create: { name, slug }
    });
  }
}

async function notify(userId, type, message, link = null) {
  if (!userId) return;
  try {
    await prisma.notification.create({ data: { userId, type, message, link } });
    // also send web push
    await sendPushToUser(prisma, userId, {
      title: 'Soldout.com',
      body: message,
      url: link ? `/?v=${link}` : '/'
    });
  } catch (e) { console.error('NOTIFY failed:', e.message); }
}

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173')
  .split(',').map(s => s.trim()).filter(Boolean);

  app.use(session({
  secret: process.env.JWT_SECRET || 'soldout-session-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: process.env.NODE_ENV === 'production' }
}));
app.use(passport.initialize());
app.use(passport.session());

app.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true);                    // curl / server-to-server
    if (allowedOrigins.includes(origin)) return cb(null, true);  // explicit allowlist
    if (/\.vercel\.app$/.test(new URL(origin).hostname)) return cb(null, true); // any Vercel preview
    return cb(new Error('Not allowed by CORS'));
  },
  credentials: true
}));

app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many attempts. Try again later.' },
  standardHeaders: true,
  legacyHeaders: false
});

const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false
});

app.use('/api', generalLimiter);
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'uploads/'),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, file.fieldname + '-' + unique + path.extname(file.originalname));
  }
});
const upload = multer({ storage });

let cloudinaryReady = false;
let cloudinary = null;
try {
  if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
    cloudinary = require('./cloudinary').cloudinary;
    cloudinaryReady = true;
    console.log('✅ Cloudinary configured');
  } else {
    console.log('⚠️ Cloudinary env vars missing — using local uploads/');
  }
} catch (e) {
  console.log('⚠️ Cloudinary module missing — using local uploads/');
}

async function pushToCloudinary(localPath, resourceType) {
  if (!cloudinaryReady) throw new Error('Cloudinary not configured');
  const result = await cloudinary.uploader.upload(localPath, {
    resource_type: resourceType, // 'video' | 'image'
    folder: resourceType === 'video' ? 'soldout/videos' : 'soldout/images'
  });
  try { fs.unlinkSync(localPath); } catch {}
  return result.secure_url;
}

// ---------- AUTH ----------
app.post('/api/auth/register', authLimiter, validate(registerSchema), async (req, res) => {
  try {
    const { name, email, password } = req.body;

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) return res.status(409).json({ error: 'Email already registered' });

    const userCount = await prisma.user.count();
    const role = userCount === 0 ? 'ADMIN' : 'USER';

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({ data: { name, email, passwordHash, role } });

    // Create verification token (valid 24h)
    const verifyToken = crypto.randomBytes(32).toString('hex');
    await prisma.verificationToken.create({
      data: {
        userId: user.id,
        token: verifyToken,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      }
    });
    sendVerificationEmail(email, name, verifyToken).catch(err =>
      console.error('SEND VERIFY EMAIL failed:', err.message)
    );

    const token = signToken(user);
    const refreshToken = signRefreshToken(user);
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 30 * 24 * 60 * 60 * 1000
    });

    res.status(201).json({
      token,
      refreshToken,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, avatarUrl: user.avatarUrl, emailVerified: user.emailVerified, googleId: user.googleId }
    });
  } catch (err) {
    console.error('REGISTER failed:', err);
    res.status(500).json({ error: err.message });
  }
});


// Start Google OAuth
app.get('/api/auth/google',
  passport.authenticate('google', { scope: ['profile', 'email'] })
);

// Google callback
app.get('/api/auth/google/callback',
  passport.authenticate('google', { session: false, failureRedirect: `${process.env.CLIENT_URL}/?error=google_failed` }),
  async (req, res) => {
    try {
      const user = req.user;
      const token = signToken(user);
      const refreshToken = signRefreshToken(user);

      // Set refresh cookie (same options as login)
      res.cookie('refreshToken', refreshToken, {
        httpOnly: true,
        sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 30 * 24 * 60 * 60 * 1000
      });

      // Redirect to frontend with token in query string (frontend reads it)
      const redirectUrl = `${process.env.CLIENT_URL}/auth/success?token=${token}&refreshToken=${refreshToken}&user=${encodeURIComponent(JSON.stringify({
        id: user.id, name: user.name, email: user.email, role: user.role, avatarUrl: user.avatarUrl, emailVerified: user.emailVerified, googleId: user.googleId
      }))}`;
      res.redirect(redirectUrl);
    } catch (err) {
      console.error('GOOGLE CALLBACK failed:', err);
      res.redirect(`${process.env.CLIENT_URL}/?error=google_failed`);
    }
  }
);

app.post('/api/auth/login', authLimiter, validate(loginSchema), async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    if (user.isBlocked) return res.status(403).json({ error: 'Your account has been blocked by an admin' });
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

    const token = signToken(user);
    const refreshToken = signRefreshToken(user);
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 30 * 24 * 60 * 60 * 1000
    });
    res.json({
      token,
      refreshToken,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, avatarUrl: user.avatarUrl, emailVerified: user.emailVerified, googleId: user.googleId }
    });
  } catch (err) {
    console.error('LOGIN failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/refresh', async (req, res) => {
  try {
    const jwt = require('jsonwebtoken');
    const { JWT_REFRESH_SECRET } = require('./auth');
    const rt = req.cookies?.refreshToken || req.body?.refreshToken;
    if (!rt) return res.status(401).json({ error: 'No refresh token', code: 'NO_REFRESH' });
    const payload = jwt.verify(rt, JWT_REFRESH_SECRET);
    if (payload.typ !== 'refresh') return res.status(401).json({ error: 'Wrong token type' });
    const user = await prisma.user.findUnique({ where: { id: payload.id } });
    if (!user || user.isBlocked) return res.status(401).json({ error: 'User unavailable' });

    const token = signToken(user);
    const refreshToken = signRefreshToken(user);
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 30 * 24 * 60 * 60 * 1000
    });
    res.json({
      token,
      refreshToken,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, avatarUrl: user.avatarUrl, emailVerified: user.emailVerified, googleId: user.googleId }
    });
  } catch (err) {
    res.status(401).json({ error: 'Invalid or expired refresh token' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('refreshToken');
  res.json({ ok: true });
});

app.get('/api/auth/me', authRequired, async (req, res) => {
  const user = await prisma.user.findUnique({
  where: { id: req.user.id },
  select: { id: true, name: true, email: true, role: true, isBlocked: true, avatarUrl: true, emailVerified: true, googleId: true }
});
  res.json({ user });
});

// ---------- PUBLIC VIDEOS ----------
app.get('/api/videos', async (req, res) => {
  try {
    const { category, q, sort, limit = 24, cursor, offset = 0, includeShorts } = req.query;

    const where = { status: 'APPROVED' };

    // Exclude Shorts by default (Shorts have their own rail + feed)
    if (includeShorts !== '1') {
      where.NOT = { categories: { some: { category: { slug: 'shorts' } } } };
    }

    if (category && category !== 'all') {
      where.categories = { some: { category: { slug: category.toLowerCase() } } };
    }

    if (q && q.trim()) {
      const term = q.trim();
      where.OR = [
        { title: { contains: term, mode: 'insensitive' } },
        { description: { contains: term, mode: 'insensitive' } },
        { synopsis: { contains: term, mode: 'insensitive' } }
      ];
    }

    const orderBy =
      sort === 'views' ? { views: 'desc' } :
      sort === 'oldest' ? { createdAt: 'asc' } :
      { createdAt: 'desc' };

    let videos = await prisma.video.findMany({
      where,
      orderBy,
      take: Math.min(Number(limit) || 24, 60),
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : { skip: Number(offset) || 0 }),
      include: {
        _count: { select: { comments: true, likes: true, soundtracks: true } },
        user: { select: { id: true, name: true, avatarUrl: true } },
        categories: { include: { category: true } }
      }
    });

    // Shuffle in JS when random sort requested
    if (sort === 'random') {
      for (let i = videos.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [videos[i], videos[j]] = [videos[j], videos[i]];
      }
    }

    res.json(videos);
  } catch (err) {
    console.error('GET /api/videos failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/videos/:id', authOptional, async (req, res) => {
  try {

    const skipView = req.query.meta === '1' || !!req.headers['x-viewed'];
    const isNewView = !skipView;
    const seenKey = `seen_${req.params.id}`;
    //const isNewView = !req.headers['x-viewed'];

    const video = await prisma.video.findUnique({
      where: { id: req.params.id },
      include: {
        user: { select: { id: true, name: true, avatarUrl: true } },
        trivia: { include: { _count: { select: { votes: true } } } },
        soundtracks: { orderBy: { createdAt: 'asc' }, include: { addedBy: { select: { id: true, name: true } } } },
        likes: req.user ? { where: { userId: req.user.id } } : false,
        categories: { include: { category: true } },
        _count: { select: { likes: true, comments: true, soundtracks: true } }
      }
    });
    if (!video) return res.status(404).json({ error: 'Video not found' });

    if (isNewView) {
  await prisma.video.update({
    where: { id: video.id },
    data: { views: { increment: 1 } }
  });
  video.views += 1;

  // Log the view event for analytics
  try {
    await prisma.viewEvent.create({
      data: {
        videoId: video.id,
        userId: req.user?.id || null
      }
    });
  } catch (e) { console.error('ViewEvent log failed:', e.message); }
}

    const comments = await prisma.comment.findMany({
  where: { videoId: req.params.id },
  orderBy: { createdAt: 'asc' },
  include: {
    user: { select: { id: true, name: true, avatarUrl: true } },
    _count: { select: { likes: true } },
    likes: req.user ? { where: { userId: req.user.id }, select: { id: true } } : false
  }
});

const commentsWithLikes = comments.map(c => ({
  ...c,
  likedByMe: Array.isArray(c.likes) && c.likes.length > 0
}));

        // Watch Later / playlist state for the current user
    let inWatchLater = false;
    let userPlaylists = [];
    if (req.user) {
      const wl = await prisma.playlist.findFirst({ where: { userId: req.user.id, isWatchLater: true } });
      if (wl) {
        const item = await prisma.playlistItem.findUnique({
          where: { playlistId_videoId: { playlistId: wl.id, videoId: video.id } }
        });
        inWatchLater = !!item;
      }
      userPlaylists = await prisma.playlist.findMany({
        where: { userId: req.user.id, isWatchLater: false },
        select: { id: true, name: true }
      });
    }

     res.json({
      ...video,
      comments: commentsWithLikes,
      likedByMe: Array.isArray(video.likes) && video.likes.length > 0,
      inWatchLater,
      userPlaylists
    });
  } catch (err) {
    console.error('GET /api/videos/:id failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- SHORTS FEED ----------
app.get('/api/shorts', authOptional, async (req, res) => {
  try {
    const { cursor, limit = 12, sort = 'random' } = req.query;

    const orderBy =
      sort === 'oldest' ? { createdAt: 'asc' } :
      sort === 'views'  ? { views: 'desc' } :
      sort === 'newest' ? { createdAt: 'desc' } :
      { createdAt: 'desc' }; // default fetch order; shuffle below

    const videos = await prisma.video.findMany({
      where: {
        status: 'APPROVED',
        categories: { some: { category: { slug: 'shorts' } } }
      },
      orderBy,
      take: Math.min(Number(limit) || 12, 30),
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      include: {
        user: { select: { id: true, name: true, avatarUrl: true } },
        likes: req.user ? { where: { userId: req.user.id }, select: { id: true } } : false,
        _count: { select: { likes: true, comments: true } }
      }
    });

    // Shuffle in JS when random requested (cursor pagination + random don't mix well,
    // so shuffle only the fetched page — same approach as /api/videos)
    let out = videos;
    if (sort === 'random') {
      out = [...videos];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
    }

    res.json(out.map(v => ({
      ...v,
      likedByMe: Array.isArray(v.likes) && v.likes.length > 0
    })));
  } catch (err) {
    console.error('SHORTS failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- SOUNDTRACKS ----------
app.post('/api/videos/:id/soundtracks', authRequired, validate(soundtrackSchema), async (req, res) => {
  try {
    const { title, artist, album, year, audioUrl, coverUrl, spotifyUrl, youtubeUrl } = req.body;
    if (!title || !artist) return res.status(400).json({ error: 'title and artist required' });

    const track = await prisma.soundtrack.create({
      data: {
        title: title.trim(),
        artist: artist.trim(),
        album: album || null,
        year: year ? Number(year) : null,
        audioUrl: audioUrl || null,
        coverUrl: coverUrl || null,
        spotifyUrl: spotifyUrl || null,
        youtubeUrl: youtubeUrl || null,
        videoId: req.params.id,
        addedById: req.user.id
      }
    });
    res.status(201).json(track);
  } catch (err) {
    console.error('ADD soundtrack failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/soundtracks/:id', authRequired, async (req, res) => {
  try {
    const track = await prisma.soundtrack.findUnique({ where: { id: req.params.id } });
    if (!track) return res.status(404).json({ error: 'Soundtrack not found' });
    if (track.addedById !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not allowed' });
    }
    await prisma.soundtrack.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE soundtrack failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- SEARCH (ranked + filtered) ----------
app.get('/api/search', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q) return res.json({ videos: [], soundtracks: [], total: 0 });

    const {
      category,        // slug, optional
      dateRange,       // 'day' | 'week' | 'month' | 'year' | 'all'
      durationMin,     // seconds
      durationMax,     // seconds
      minViews,        // integer
      sort             // 'relevance' | 'newest' | 'views' | 'likes'
    } = req.query;

    // Date filter
    let createdAfter;
    const now = Date.now();
    if (dateRange === 'day') createdAfter = new Date(now - 24 * 60 * 60 * 1000);
    else if (dateRange === 'week') createdAfter = new Date(now - 7 * 24 * 60 * 60 * 1000);
    else if (dateRange === 'month') createdAfter = new Date(now - 30 * 24 * 60 * 60 * 1000);
    else if (dateRange === 'year') createdAfter = new Date(now - 365 * 24 * 60 * 60 * 1000);

    // Fetch candidate videos (loose filter) then score in JS
    const candidates = await prisma.video.findMany({
      where: {
        status: 'APPROVED',
        ...(createdAfter ? { createdAt: { gte: createdAfter } } : {}),
        ...(minViews ? { views: { gte: Number(minViews) } } : {}),
        ...(category ? { categories: { some: { category: { slug: category } } } } : {}),
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
          { synopsis: { contains: q, mode: 'insensitive' } },
          { user: { name: { contains: q, mode: 'insensitive' } } },
          { soundtracks: { some: { title: { contains: q, mode: 'insensitive' } } } },
          { soundtracks: { some: { artist: { contains: q, mode: 'insensitive' } } } }
        ]
      },
      take: 100,
      include: {
        user: { select: { id: true, name: true, avatarUrl: true } },
        categories: { include: { category: true } },
        _count: { select: { likes: true, comments: true, soundtracks: true } },
        soundtracks: { select: { title: true, artist: true } }
      }
    });

    const qLower = q.toLowerCase();

    // Score each video
    const scored = candidates.map(v => {
      const titleL = (v.title || '').toLowerCase();
      const descL = (v.description || '').toLowerCase();
      const synL = (v.synopsis || '').toLowerCase();
      const creatorL = (v.user?.name || '').toLowerCase();

      let score = 0;
      if (titleL.includes(qLower)) {
        score += 10;
        if (titleL.startsWith(qLower)) score += 3; // extra for prefix match
      }
      if (descL.includes(qLower)) score += 5;
      if (synL.includes(qLower)) score += 2;
      if (creatorL.includes(qLower)) score += 4;
      if (v.soundtracks?.some(s => (s.title + ' ' + s.artist).toLowerCase().includes(qLower))) {
        score += 4;
      }

      // Popularity boost (log-scale)
      score += Math.min(5, Math.log10((v.views || 0) + 1));
      score += Math.min(3, Math.log10((v._count?.likes || 0) + 1));

      // Recency boost (max +2 for very fresh)
      const ageDays = (Date.now() - new Date(v.createdAt).getTime()) / (1000 * 60 * 60 * 24);
      if (ageDays < 7) score += 2;
      else if (ageDays < 30) score += 1;

      // Duration filter
      let durPass = true;
      const m = /^(\d{1,3}):([0-5]\d)$/.exec(v.duration || '');
      if (m) {
        const totalSec = Number(m[1]) * 60 + Number(m[2]);
        if (durationMin && totalSec < Number(durationMin)) durPass = false;
        if (durationMax && totalSec > Number(durationMax)) durPass = false;
      }
      return { video: v, score, durPass };
    }).filter(s => s.durPass);

    // Sort
    let results = [...scored];
    if (sort === 'newest') results.sort((a, b) => new Date(b.video.createdAt) - new Date(a.video.createdAt));
    else if (sort === 'views') results.sort((a, b) => b.video.views - a.video.views);
    else if (sort === 'likes') results.sort((a, b) => (b.video._count?.likes || 0) - (a.video._count?.likes || 0));
    else results.sort((a, b) => b.score - a.score); // default relevance

    const videos = results.slice(0, 30).map(r => r.video);

    // Soundtracks (still shown separately)
    const soundtracks = await prisma.soundtrack.findMany({
      where: {
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { artist: { contains: q, mode: 'insensitive' } },
          { album: { contains: q, mode: 'insensitive' } }
        ]
      },
      take: 20,
      include: {
        video: { select: { id: true, title: true, status: true, thumbnailUrl: true } }
      }
    });

    res.json({
      videos,
      soundtracks: soundtracks.filter(s => s.video?.status === 'APPROVED'),
      total: videos.length
    });
  } catch (err) {
    console.error('SEARCH failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- SEARCH SUGGEST (autocomplete) ----------
app.get('/api/search/suggest', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q || q.length < 2) return res.json({ videos: [], soundtracks: [], creators: [] });

    const [videos, soundtracks, creators] = await Promise.all([
      prisma.video.findMany({
        where: { status: 'APPROVED', title: { contains: q, mode: 'insensitive' } },
        take: 5,
        select: { id: true, title: true, thumbnailUrl: true, views: true }
      }),
      prisma.soundtrack.findMany({
        where: {
          OR: [
            { title: { contains: q, mode: 'insensitive' } },
            { artist: { contains: q, mode: 'insensitive' } }
          ]
        },
        take: 5,
        select: { id: true, title: true, artist: true, videoId: true }
      }),
      prisma.user.findMany({
        where: { name: { contains: q, mode: 'insensitive' } },
        take: 5,
        select: { id: true, name: true, avatarUrl: true }
      })
    ]);

    res.json({ videos, soundtracks, creators });
  } catch (err) {
    console.error('SUGGEST failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- UPLOAD ----------
app.post(
  '/api/videos/upload',
  authRequired,
  upload.fields([{ name: 'video' }, { name: 'thumbnail' }]),
  async (req, res) => {
    try {
      const { title, description, synopsis, duration, categoryIds } = req.body;
      const videoFile = req.files?.video?.[0];
      const thumbFile = req.files?.thumbnail?.[0];

      const problem = moderateUpload({ title, description, videoFile, thumbFile, duration });
      if (problem) return res.status(400).json({ error: problem });

      // --- Parse categories first ---
      let catIds = [];
      if (categoryIds) {
        try { catIds = JSON.parse(categoryIds); } catch { catIds = String(categoryIds).split(',').filter(Boolean); }
      }
      catIds = Array.isArray(catIds) ? catIds.filter(Boolean) : [];

      // --- If Shorts category chosen, enforce max 60s (before Cloudinary upload) ---
      const shortsCat = await prisma.category.findUnique({ where: { slug: 'shorts' } });
      if (shortsCat && catIds.includes(shortsCat.id)) {
        const m = /^(\d{1,3}):([0-5]\d)$/.exec(duration || '');
        if (m) {
          const totalSec = Number(m[1]) * 60 + Number(m[2]);
          if (totalSec > 60) {
            return res.status(400).json({ error: 'Shorts must be 60 seconds or less' });
          }
        }
      }

      const baseUrl = `${req.protocol}://${req.get('host')}`;

      // Push video to Cloudinary (fallback to local /uploads/)
      let videoUrl;
      try {
        videoUrl = await pushToCloudinary(videoFile.path, 'video');
      } catch (err) {
        console.error('CLOUDINARY VIDEO UPLOAD FAILED:', err.message);
        return res.status(500).json({ error: 'Cloud video upload failed: ' + err.message });
      }

      // Push thumbnail to Cloudinary (fallback to local /uploads/ or placeholder)
      let thumbnailUrl = 'https://via.placeholder.com/640x360?text=Soldout.com';
      if (thumbFile) {
        try {
          thumbnailUrl = await pushToCloudinary(thumbFile.path, 'image');
        } catch (err) {
          console.error('CLOUDINARY THUMB UPLOAD FAILED:', err.message);
          return res.status(500).json({ error: 'Cloud thumbnail upload failed: ' + err.message });
        }
      }

      const newVideo = await prisma.video.create({
        data: {
          title: title.trim(),
          description: description || '',
          synopsis: synopsis || '',
          duration: duration || '05:00',
          status: 'PENDING',
          moderationNote: 'Awaiting admin review',
          userId: req.user.id,
          videoUrl,
          thumbnailUrl,
          categories: catIds.length ? { create: catIds.map(cid => ({ categoryId: cid })) } : undefined
        },
        include: { categories: { include: { category: true } } }
      });
      res.status(201).json({ message: 'Upload received and is pending admin review', video: newVideo });
    } catch (err) {
      console.error('UPLOAD failed:', err);
      res.status(500).json({ error: err.message });
    }
  }
);

// ---------- LIKE / COMMENT / TRIVIA ----------
app.post('/api/videos/:id/like', authRequired, async (req, res) => {
  try {
    const existing = await prisma.videoLike.findUnique({
      where: { userId_videoId: { userId: req.user.id, videoId: req.params.id } }
    });
    if (existing) {
      await prisma.videoLike.delete({ where: { id: existing.id } });
      return res.json({ liked: false });
    }
    await prisma.videoLike.create({ data: { userId: req.user.id, videoId: req.params.id } });
    const video = await prisma.video.findUnique({ where: { id: req.params.id }, select: { userId: true, title: true } });
    if (video?.userId && video.userId !== req.user.id) {
      await notify(video.userId, 'NEW_LIKE', `${req.user.name} liked your video "${video.title}"`, req.params.id);
    }
    res.json({ liked: true });
  } catch (err) {
    console.error('LIKE failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/videos/:id/comments', authRequired, validate(commentSchema), async (req, res) => {
  try {
    const { text, parentId } = req.body;
    if (!text) return res.status(400).json({ error: 'Comment text required' });
    const comment = await prisma.comment.create({
      data: {
        text,
        author: req.user.name,
        userId: req.user.id,
        videoId: req.params.id,
        parentId: parentId || null
      }
    });
        const video = await prisma.video.findUnique({ where: { id: req.params.id }, select: { userId: true, title: true } });
    if (video?.userId && video.userId !== req.user.id) {
      await notify(video.userId, 'NEW_COMMENT', `${req.user.name} commented on your video "${video.title}"`, req.params.id);
    }
    if (parentId) {
      const parent = await prisma.comment.findUnique({ where: { id: parentId }, select: { userId: true } });
      if (parent?.userId && parent.userId !== req.user.id) {
        await notify(parent.userId, 'NEW_REPLY', `${req.user.name} replied to your comment`, req.params.id);
      }
    }
    res.status(201).json(comment);
  } catch (err) {
    console.error('COMMENT failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/videos/:id/related', async (req, res) => {
  try {
    const { id } = req.params;

    const shortsCat = await prisma.category.findUnique({ where: { slug: 'shorts' } });
    const shortsId = shortsCat?.id || null;

    const current = await prisma.video.findUnique({
      where: { id },
      include: {
        categories: {
          select: { categoryId: true, order: true, category: { select: { slug: true, name: true } } }
        }
      }
    });
    if (!current) return res.status(404).json({ error: 'Video not found' });

    const currentIsShort = current.categories.some(c => c.category.slug === 'shorts');

    // Genres of the current video, primary first, Shorts excluded
    const genreIds = current.categories
      .filter(c => c.category.slug !== 'shorts')
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map(c => c.categoryId);
    const primaryGenreId = genreIds[0] || null;

    const baseInclude = {
      _count: { select: { comments: true, likes: true, soundtracks: true } },
      user: { select: { id: true, name: true, avatarUrl: true } },
      categories: { include: { category: true } }
    };

    const notShortWhere = shortsId
      ? { NOT: { categories: { some: { categoryId: shortsId } } } }
      : {};

    // Shorts never appear in Up Next (they have their own feed)
    if (currentIsShort) {
      const fill = await prisma.video.findMany({
        where: { status: 'APPROVED', id: { not: id }, ...notShortWhere },
        orderBy: [{ views: 'desc' }, { createdAt: 'desc' }],
        take: 12,
        include: baseInclude
      });
      return res.json(fill);
    }

    // Candidate pool: any shared genre
    let candidates = [];
    if (genreIds.length > 0) {
      candidates = await prisma.video.findMany({
        where: {
          status: 'APPROVED',
          id: { not: id },
          ...notShortWhere,
          categories: { some: { categoryId: { in: genreIds } } }
        },
        take: 60,                                   // pool before scoring
        orderBy: [{ views: 'desc' }, { createdAt: 'desc' }],
        include: {
          ...baseInclude,
          categories: { select: { categoryId: true, order: true, category: true } }
        }
      });
    }

    // Score: overlap count > primary-genre match > views > recency
    const scored = candidates.map(v => {
      const vCatIds = v.categories.map(c => c.categoryId);
      const overlap = vCatIds.filter(cid => genreIds.includes(cid)).length;
      const sharesPrimary = primaryGenreId && vCatIds.includes(primaryGenreId) ? 1 : 0;
      const primaryOrder = v.categories.find(c => c.categoryId === primaryGenreId)?.order ?? 99;

      return {
        v,
        overlap,
        sharesPrimary,
        primaryOrder,
        views: v.views || 0,
        created: new Date(v.createdAt).getTime()
      };
    }).sort((a, b) =>
      b.overlap - a.overlap ||                 // most shared genres first
      b.sharesPrimary - a.sharesPrimary ||     // then primary-genre match
      a.primaryOrder - b.primaryOrder ||       // then matches on the *same* slot
      b.views - a.views ||                     // then popularity
      b.created - a.created                    // then freshness
    );

    let related = scored.slice(0, 12).map(s => s.v);

    // Fill with general popular long-form if we have < 6
    if (related.length < 6) {
      const fill = await prisma.video.findMany({
        where: {
          status: 'APPROVED',
          id: { notIn: [id, ...related.map(v => v.id)] },
          ...notShortWhere
        },
        orderBy: [{ views: 'desc' }, { createdAt: 'desc' }],
        take: 12 - related.length,
        include: baseInclude
      });
      related = [...related, ...fill];
    }

    res.json(related);
  } catch (err) {
    console.error('RELATED failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/videos/:id/trivia', authRequired, validate(triviaSchema), async (req, res) => {
  try {
    const { question, options, answerIndex } = req.body;
    if (!question) return res.status(400).json({ error: 'Question required' });
    if (!Array.isArray(options) || options.length < 2) {
      return res.status(400).json({ error: 'options must be an array of at least 2 strings' });
    }
    const trivia = await prisma.trivia.create({
      data: { question, options, answerIndex: Number(answerIndex), videoId: req.params.id }
    });
    res.status(201).json(trivia);
  } catch (err) {
    console.error('TRIVIA failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/trivia/:triviaId/vote', authRequired, async (req, res) => {
  try {
    const { choice } = req.body;
    const trivia = await prisma.trivia.findUnique({ where: { id: req.params.triviaId } });
    if (!trivia) return res.status(404).json({ error: 'Trivia not found' });

    const isCorrect = Number(choice) === trivia.answerIndex;
    const vote = await prisma.triviaVote.upsert({
      where: { userId_triviaId: { userId: req.user.id, triviaId: trivia.id } },
      update: { choice: Number(choice), isCorrect },
      create: { userId: req.user.id, triviaId: trivia.id, choice: Number(choice), isCorrect }
    });
    res.json({ correct: isCorrect, vote });
  } catch (err) {
    console.error('TRIVIA VOTE failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- DAILY TRIVIA GAME ----------
function shuffleArr(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function getDailyLeaderboard(date) {
  const plays = await prisma.triviaGamePlay.findMany({
    where: { playedDate: date },
    orderBy: [{ score: 'desc' }, { createdAt: 'asc' }],
    take: 20,
    include: { user: { select: { id: true, name: true, avatarUrl: true } } }
  });
  return plays.map((p, i) => ({
    rank: i + 1,
    userId: p.user.id,
    name: p.user.name,
    avatarUrl: p.user.avatarUrl,
    score: p.score,
    coinsEarned: p.coinsEarned
  }));
}

// GET /api/trivia-game/daily — today's 5 questions (or already-played state)
app.get('/api/trivia-game/daily', authRequired, async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const played = await prisma.triviaGamePlay.findUnique({
      where: { userId_playedDate: { userId: req.user.id, playedDate: today } }
    });
    if (played) {
      return res.json({
        alreadyPlayed: true,
        score: played.score,
        coinsEarned: played.coinsEarned,
        leaderboard: await getDailyLeaderboard(today)
      });
    }

    const pool = await prisma.video.findMany({
      where: { status: 'APPROVED' },
      take: 60,
      orderBy: { views: 'desc' },
      include: {
        user: { select: { id: true, name: true } },
        categories: { include: { category: true } }
      }
    });

    if (pool.length < 5) {
      return res.json({ alreadyPlayed: false, questions: [], message: 'Not enough videos yet' });
    }

    const picked = shuffleArr(pool).slice(0, 5);

    const questions = picked.map(v => {
      const genres = v.categories
        .filter(c => c.category.slug !== 'shorts')
        .map(c => c.category.name);

      const types = [];
      if (genres.length > 0) types.push('genre');
      if (v.user?.name) types.push('creator');
      types.push('views');

      const type = types[Math.floor(Math.random() * types.length)];

      if (type === 'genre') {
        const correct = genres[0];
        const allGenres = pool.flatMap(p =>
          p.categories.filter(c => c.category.slug !== 'shorts').map(c => c.category.name)
        );
        const wrong = shuffleArr(
          Array.from(new Set(allGenres.filter(g => g !== correct)))
        ).slice(0, 3);
        return {
          type: 'genre',
          videoId: v.id,
          thumbnailUrl: v.thumbnailUrl,
          title: v.title,
          question: 'Which genre best fits this video?',
          options: shuffleArr([correct, ...wrong]),
          _correct: correct
        };
      }

      if (type === 'creator') {
        const correct = v.user.name;
        const wrong = shuffleArr(
          Array.from(new Set(pool.map(p => p.user?.name).filter(n => n && n !== correct)))
        ).slice(0, 3);
        return {
          type: 'creator',
          videoId: v.id,
          thumbnailUrl: v.thumbnailUrl,
          title: v.title,
          question: 'Who uploaded this video?',
          options: shuffleArr([correct, ...wrong]),
          _correct: correct
        };
      }

      const bucket = v.views < 1000 ? '<1K' : v.views < 10000 ? '1K–10K' : v.views < 100000 ? '10K–100K' : '100K+';
      return {
        type: 'views',
        videoId: v.id,
        thumbnailUrl: v.thumbnailUrl,
        title: v.title,
        question: 'Roughly how many views does this video have?',
        options: shuffleArr(['<1K', '1K–10K', '10K–100K', '100K+']),
        _correct: bucket
      };
    });

    const publicQuestions = questions.map(({ _correct, ...rest }) => rest);
    res.json({ alreadyPlayed: false, questions: publicQuestions });
  } catch (err) {
    console.error('DAILY TRIVIA failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/trivia-game/submit — score answers, award coins
app.post('/api/trivia-game/submit', authRequired, async (req, res) => {
  try {
    const { answers } = req.body;
    if (!Array.isArray(answers) || answers.length !== 5) {
      return res.status(400).json({ error: '5 answers required' });
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const existing = await prisma.triviaGamePlay.findUnique({
      where: { userId_playedDate: { userId: req.user.id, playedDate: today } }
    });
    if (existing) return res.status(400).json({ error: 'Already played today' });

    let score = 0;
    for (const a of answers) {
      const video = await prisma.video.findUnique({
        where: { id: a.videoId },
        include: {
          user: { select: { name: true } },
          categories: { include: { category: true } }
        }
      });
      if (!video) continue;

      if (a.type === 'genre') {
        const correct = video.categories
          .filter(c => c.category.slug !== 'shorts')
          .map(c => c.category.name)[0];
        if (a.chosen === correct) score++;
      } else if (a.type === 'creator') {
        if (a.chosen === video.user.name) score++;
      } else if (a.type === 'views') {
        const bucket = video.views < 1000 ? '<1K'
          : video.views < 10000 ? '1K–10K'
          : video.views < 100000 ? '10K–100K'
          : '100K+';
        if (a.chosen === bucket) score++;
      }
    }

    const coinsEarned = score * 1 + (score === 5 ? 5 : 0);

    await prisma.triviaGamePlay.create({
      data: {
        userId: req.user.id,
        playedDate: today,
        score,
        coinsEarned
      }
    });

    await prisma.user.update({
      where: { id: req.user.id },
      data: { coins: { increment: coinsEarned } }
    });

    res.json({
      score,
      coinsEarned,
      leaderboard: await getDailyLeaderboard(today)
    });
  } catch (err) {
    console.error('TRIVIA SUBMIT failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/trivia-game/leaderboard — today's top 20
app.get('/api/trivia-game/leaderboard', async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    res.json(await getDailyLeaderboard(today));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/admin/videos/:id/synopsis', adminRequired, async (req, res) => {
  try {
    const { synopsis } = req.body;
    const video = await prisma.video.update({
      where: { id: req.params.id },
      data: { synopsis: synopsis || '' }
    });
    res.json(video);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/admin/videos/:id/extras', adminRequired, async (req, res) => {
  try {
    const { quotes, goofs } = req.body;
    const video = await prisma.video.update({
      where: { id: req.params.id },
      data: {
        quotes: quotes ? JSON.stringify(quotes) : null,
        goofs: goofs || null
      }
    });
    res.json(video);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ---------- ADMIN: VIDEO REVIEW ----------
app.get('/api/admin/videos', adminRequired, async (req, res) => {
  try {
    const status = req.query.status || 'PENDING';
    const where = status === 'ALL' ? {} : { status };
    const videos = await prisma.video.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } }
    });
    const counts = await prisma.video.groupBy({ by: ['status'], _count: { _all: true } });
    res.json({ videos, counts });
  } catch (err) {
    console.error('ADMIN list failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/videos/:id/approve', adminRequired, async (req, res) => {
  try {
    const { note } = req.body;
    const video = await prisma.video.update({
      where: { id: req.params.id },
      data: {
        status: 'APPROVED',
        moderationNote: note || 'Approved',
        reviewedById: req.user.id,
        reviewedAt: new Date()
      },
      include: { user: { select: { name: true } } }
    });
    await notify(video.userId, 'VIDEO_APPROVED', `Your video "${video.title}" was approved and is now live.`, video.id);

    // Notify all followers of the uploader
    try {
      const followers = await prisma.follow.findMany({
        where: { followingId: video.userId },
        select: { followerId: true }
      });
      for (const f of followers) {
        await notify(
          f.followerId,
          'FOLLOWED_UPLOAD',
          `${video.user?.name || 'A creator you follow'} uploaded "${video.title}"`,
          video.id
        );
      }
    } catch (e) { console.error('Notify followers failed:', e.message); }

    res.json(video);
  } catch (err) {
    console.error('ADMIN approve failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/videos/:id/reject', adminRequired, async (req, res) => {
  try {
    const { note } = req.body;
    const video = await prisma.video.update({
      where: { id: req.params.id },
      data: {
        status: 'REJECTED',
        moderationNote: note || 'Rejected by admin',
        reviewedById: req.user.id,
        reviewedAt: new Date()
      }
    });
    await notify(video.userId, 'VIDEO_REJECTED', `Your video "${video.title}" was rejected. ${note || ''}`, video.id);
    res.json(video);
  } catch (err) {
    console.error('ADMIN reject failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- ADMIN: USER MANAGEMENT ----------
app.get('/api/admin/users', adminRequired, async (req, res) => {
  try {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, name: true, email: true, role: true, isBlocked: true,
        avatarUrl: true, emailVerified: true, createdAt: true,
        _count: { select: { videos: true, comments: true } }
      }
    });
    res.json({ users });
  } catch (err) {
    console.error('ADMIN users failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/users', adminRequired, async (req, res) => {
  try {
    const { name, email, password, role } = req.body;
    if (!name || !email || !password) return res.status(400).json({ error: 'name, email, password required' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    const exists = await prisma.user.findUnique({ where: { email } });
    if (exists) return res.status(409).json({ error: 'Email already exists' });

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: { name, email, passwordHash, role: role === 'ADMIN' ? 'ADMIN' : 'USER' },
            select: {
        id: true, name: true, email: true, role: true, isBlocked: true,
        avatarUrl: true, emailVerified: true, createdAt: true
      }
    });
    res.status(201).json(user);
  } catch (err) {
    console.error('ADMIN create user failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/users/:id/block', adminRequired, async (req, res) => {
  try {
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot block yourself' });
    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { isBlocked: true },
      select: {
        id: true, name: true, email: true, role: true, isBlocked: true,
        avatarUrl: true, emailVerified: true, createdAt: true
      }
    });
    res.json(user);
  } catch (err) {
    console.error('ADMIN block failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/users/:id/unblock', adminRequired, async (req, res) => {
  try {
    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { isBlocked: false },
      select: {
        id: true, name: true, email: true, role: true, isBlocked: true,
        avatarUrl: true, emailVerified: true, createdAt: true
      }
    });
    res.json(user);
  } catch (err) {
    console.error('ADMIN unblock failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/users/:id/role', adminRequired, async (req, res) => {
  try {
    const { role } = req.body;
    if (!['USER', 'ADMIN'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
    if (req.params.id === req.user.id && role !== 'ADMIN') {
      return res.status(400).json({ error: 'You cannot demote yourself' });
    }
    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { role },
      select: {
        id: true, name: true, email: true, role: true, isBlocked: true,
        avatarUrl: true, emailVerified: true, createdAt: true
      }
    });
    res.json(user);
  } catch (err) {
    console.error('ADMIN role failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/users/:id', adminRequired, async (req, res) => {
  try {
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot delete yourself' });
    await prisma.user.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    console.error('ADMIN delete user failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- WATCH HISTORY ----------
// Save / update progress
app.post('/api/history/:videoId', authRequired, async (req, res) => {
  try {
    const { progressSec, durationSec } = req.body;
    const sec = Math.max(0, Math.floor(Number(progressSec) || 0));
    const total = Math.max(0, Math.floor(Number(durationSec) || 0));

    // If user finished (>= 95% of duration), remove from history
    if (total > 0 && sec >= total * 0.95) {
      await prisma.watchHistory.deleteMany({
        where: { userId: req.user.id, videoId: req.params.videoId }
      });
      return res.json({ removed: true });
    }

    // If user restarted from near the beginning, reset progress
    const entry = await prisma.watchHistory.upsert({
      where: { userId_videoId: { userId: req.user.id, videoId: req.params.videoId } },
      update: { progressSec: sec },
      create: { userId: req.user.id, videoId: req.params.videoId, progressSec: sec }
    });
    res.json(entry);
  } catch (err) {
    console.error('SAVE HISTORY failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Continue Watching list (last 12, excluding finished videos)
app.get('/api/me/continue-watching', authRequired, async (req, res) => {
  try {
    const rows = await prisma.watchHistory.findMany({
      where: { userId: req.user.id },
      orderBy: { updatedAt: 'desc' },
      take: 12,
      include: {
        video: {
          include: {
            _count: { select: { comments: true, likes: true, soundtracks: true } },
            categories: { include: { category: true } }
          }
        }
      }
    });
    const filtered = rows.filter(r => r.video?.status === 'APPROVED');
    res.json(filtered.map(r => ({ ...r.video, progressSec: r.progressSec, lastWatchedAt: r.updatedAt })));
  } catch (err) {
    console.error('CONTINUE WATCHING failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Get progress for a single video (for resume)
app.get('/api/history/:videoId', authRequired, async (req, res) => {
  try {
    const row = await prisma.watchHistory.findUnique({
      where: { userId_videoId: { userId: req.user.id, videoId: req.params.videoId } }
    });
    res.json({ progressSec: row?.progressSec || 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Like / unlike a comment
app.post('/api/comments/:id/like', authRequired, async (req, res) => {
  try {
    const existing = await prisma.commentLike.findUnique({
      where: { userId_commentId: { userId: req.user.id, commentId: req.params.id } }
    });
    if (existing) {
      await prisma.commentLike.delete({ where: { id: existing.id } });
      return res.json({ liked: false });
    }
    await prisma.commentLike.create({ data: { userId: req.user.id, commentId: req.params.id } });
    res.json({ liked: true });
  } catch (err) {
    console.error('COMMENT LIKE failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Edit own comment
app.put('/api/comments/:id', authRequired, async (req, res) => {
  try {
    const { text } = req.body;
    if (!text || !text.trim()) return res.status(400).json({ error: 'Text required' });
    const c = await prisma.comment.findUnique({ where: { id: req.params.id } });
    if (!c) return res.status(404).json({ error: 'Comment not found' });
    if (c.userId !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not allowed' });
    }
    const updated = await prisma.comment.update({
      where: { id: req.params.id },
      data: { text: text.trim() }
    });
    res.json(updated);
  } catch (err) {
    console.error('EDIT COMMENT failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Delete own comment (or admin)
app.delete('/api/comments/:id', authRequired, async (req, res) => {
  try {
    const c = await prisma.comment.findUnique({ where: { id: req.params.id } });
    if (!c) return res.status(404).json({ error: 'Comment not found' });
    if (c.userId !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not allowed' });
    }
    await prisma.comment.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE COMMENT failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- NOTIFICATIONS ----------
app.get('/api/me/notifications', authRequired, async (req, res) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'desc' },
      take: 30
    });
    const unread = await prisma.notification.count({ where: { userId: req.user.id, read: false } });
    res.json({ notifications, unread });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/me/notifications/read-all', authRequired, async (req, res) => {
  try {
    await prisma.notification.updateMany({
      where: { userId: req.user.id, read: false },
      data: { read: true }
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/me/notifications/:id/read', authRequired, async (req, res) => {
  try {
    await prisma.notification.update({
      where: { id: req.params.id },
      data: { read: true }
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- REPORTS ----------
app.post('/api/reports', authOptional, validate(reportSchema), async (req, res) => {
  try {
    const { targetType, targetId, reason } = req.body;
    if (!['VIDEO', 'COMMENT'].includes(targetType)) return res.status(400).json({ error: 'Invalid targetType' });
    if (!targetId || !reason) return res.status(400).json({ error: 'targetId and reason required' });

    const report = await prisma.report.create({
      data: {
        targetType,
        targetId,
        reason: String(reason).slice(0, 500),
        reportedById: req.user?.id || null
      }
    });
    res.status(201).json(report);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/reports', adminRequired, async (req, res) => {
  try {
    const status = req.query.status || 'OPEN';
    const reports = await prisma.report.findMany({
      where: status === 'ALL' ? {} : { status },
      orderBy: { createdAt: 'desc' },
      include: { reportedBy: { select: { id: true, name: true, email: true, avatarUrl: true } } }
    });

    const enriched = await Promise.all(reports.map(async (r) => {
      if (r.targetType === 'VIDEO') {
        const v = await prisma.video.findUnique({ where: { id: r.targetId }, select: { id: true, title: true, thumbnailUrl: true, status: true, userId: true } });
        return { ...r, video: v };
      } else {
        const c = await prisma.comment.findUnique({ where: { id: r.targetId }, select: { id: true, text: true, userId: true, videoId: true } });
        return { ...r, comment: c };
      }
    }));

    res.json({ reports: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/reports/:id/resolve', adminRequired, async (req, res) => {
  try {
    const r = await prisma.report.update({
      where: { id: req.params.id },
      data: { status: 'RESOLVED', adminNote: req.body.note || 'Resolved' }
    });
    res.json(r);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/admin/reports/:id/dismiss', adminRequired, async (req, res) => {
  try {
    const r = await prisma.report.update({
      where: { id: req.params.id },
      data: { status: 'DISMISSED', adminNote: req.body.note || 'Dismissed' }
    });
    res.json(r);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/admin/analytics', adminRequired, async (req, res) => {
  try {
    const [users, videos, pending, approved, rejected, viewsAgg, likes, comments, soundtracks, reportsOpen] = await Promise.all([
      prisma.user.count(),
      prisma.video.count(),
      prisma.video.count({ where: { status: 'PENDING' } }),
      prisma.video.count({ where: { status: 'APPROVED' } }),
      prisma.video.count({ where: { status: 'REJECTED' } }),
      prisma.video.aggregate({ _sum: { views: true } }),
      prisma.videoLike.count(),
      prisma.comment.count(),
      prisma.soundtrack.count(),
      prisma.report.count({ where: { status: 'OPEN' } })
    ]);

    const topViewed = await prisma.video.findMany({
      where: { status: 'APPROVED' },
      orderBy: { views: 'desc' },
      take: 5,
      select: { id: true, title: true, views: true, thumbnailUrl: true }
    });

    const topUploaders = await prisma.user.findMany({
      orderBy: { videos: { _count: 'desc' } },
      take: 5,
      select: { id: true, name: true, email: true, _count: { select: { videos: true } } }
    });

    res.json({
      totals: { users, videos, pending, approved, rejected, views: viewsAgg._sum.views || 0, likes, comments, soundtracks, reportsOpen },
      topViewed,
      topUploaders
    });
  } catch (err) {
    console.error('ANALYTICS failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- PROFILE / AVATAR ----------
// Upload or replace avatar (multipart: field name "avatar")
// ---------- PROFILE / AVATAR ----------
app.post('/api/me/avatar', authRequired, upload.single('avatar'), async (req, res) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ error: 'Avatar file required' });

    let avatarUrl;
    try {
      avatarUrl = await pushToCloudinary(file.path, 'image');
    } catch (err) {
      console.error('CLOUDINARY AVATAR UPLOAD FAILED:', err.message);
      return res.status(500).json({ error: 'Cloud avatar upload failed: ' + err.message });
    }

    const user = await prisma.user.update({
      where: { id: req.user.id },
      data: { avatarUrl },
      select: { id: true, name: true, email: true, role: true, avatarUrl: true, emailVerified: true, googleId: true }
    });
    res.json(user);
  } catch (err) {
    console.error('AVATAR upload failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Remove avatar
app.delete('/api/me/avatar', authRequired, async (req, res) => {
  try {
    const user = await prisma.user.update({
      where: { id: req.user.id },
      data: { avatarUrl: null },
      select: { id: true, name: true, email: true, role: true, avatarUrl: true, emailVerified: true, googleId: true }
    });
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: set/remove avatar for any user
app.post('/api/admin/users/:id/avatar', adminRequired, upload.single('avatar'), async (req, res) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ error: 'Avatar file required' });

    let avatarUrl;
    try {
      avatarUrl = await pushToCloudinary(file.path, 'image');
    } catch (err) {
      console.error('CLOUDINARY ADMIN AVATAR UPLOAD FAILED:', err.message);
      return res.status(500).json({ error: 'Cloud avatar upload failed: ' + err.message });
    }

    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { avatarUrl },
      select: { id: true, name: true, email: true, role: true, avatarUrl: true }
    });
    res.json(user);
  } catch (err) {
    console.error('ADMIN avatar upload failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/health', (req, res) => res.json({ ok: true, db: !!process.env.DATABASE_URL }));

app.use((err, req, res, next) => {
  console.error('SERVER ERROR:', err);
  res.status(500).json({ error: err.message });
});

app.get('/api/categories', async (req, res) => {
  try {
    const cats = await prisma.category.findMany({ orderBy: { name: 'asc' } });
    res.json(cats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- MY VIDEOS (creator dashboard) ----------
app.get('/api/me/videos', authRequired, async (req, res) => {
  try {
    const videos = await prisma.video.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { comments: true, likes: true, soundtracks: true } },
        categories: { include: { category: true } }
      }
    });
    res.json(videos);
  } catch (err) {
    console.error('MY VIDEOS failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/users/:name', async (req, res) => {
  try {
    const name = decodeURIComponent(req.params.name);
    const user = await prisma.user.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: {
        id: true, name: true, avatarUrl: true, role: true, createdAt: true,
        _count: { select: { videos: true, comments: true, followers: true, following: true } }
      }
    });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const videos = await prisma.video.findMany({
      where: { userId: user.id, status: 'APPROVED' },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { likes: true, comments: true, soundtracks: true } },
        categories: { include: { category: true } }
      }
    });
    res.json({ user, videos });
  } catch (err) {
    console.error('PUBLIC PROFILE failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- FOLLOW / UNFOLLOW ----------
app.post('/api/users/:name/follow', authRequired, async (req, res) => {
  try {
    const targetName = decodeURIComponent(req.params.name);
    const target = await prisma.user.findFirst({
      where: { name: { equals: targetName, mode: 'insensitive' } },
      select: { id: true, name: true }
    });
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (target.id === req.user.id) return res.status(400).json({ error: 'You cannot follow yourself' });

    const existing = await prisma.follow.findUnique({
      where: { followerId_followingId: { followerId: req.user.id, followingId: target.id } }
    });

    if (existing) {
      await prisma.follow.delete({ where: { id: existing.id } });
      return res.json({ following: false });
    }

    await prisma.follow.create({
      data: { followerId: req.user.id, followingId: target.id }
    });
    await notify(target.id, 'NEW_FOLLOWER', `${req.user.name} started following you`);

    res.json({ following: true });
  } catch (err) {
    console.error('FOLLOW failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/users/:name/follow-status', authOptional, async (req, res) => {
  try {
    const targetName = decodeURIComponent(req.params.name);
    const target = await prisma.user.findFirst({
      where: { name: { equals: targetName, mode: 'insensitive' } },
      select: { id: true }
    });
    if (!target) return res.status(404).json({ error: 'User not found' });

    const [followersCount, followingCount] = await Promise.all([
      prisma.follow.count({ where: { followingId: target.id } }),
      prisma.follow.count({ where: { followerId: target.id } })
    ]);

    let isFollowing = false;
    if (req.user) {
      const f = await prisma.follow.findUnique({
        where: { followerId_followingId: { followerId: req.user.id, followingId: target.id } }
      });
      isFollowing = !!f;
    }

    res.json({ isFollowing, followersCount, followingCount });
  } catch (err) {
    console.error('FOLLOW STATUS failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Following feed — videos from creators you follow
app.get('/api/me/following-feed', authRequired, async (req, res) => {
  try {
    const follows = await prisma.follow.findMany({
      where: { followerId: req.user.id },
      select: { followingId: true }
    });
    const ids = follows.map(f => f.followingId);
    if (!ids.length) return res.json([]);

    const videos = await prisma.video.findMany({
      where: { status: 'APPROVED', userId: { in: ids } },
      orderBy: { createdAt: 'desc' },
      take: 24,
      include: {
        _count: { select: { comments: true, likes: true, soundtracks: true } },
        user: { select: { id: true, name: true, avatarUrl: true } },
        categories: { include: { category: true } }
      }
    });
    res.json(videos);
  } catch (err) {
    console.error('FOLLOWING FEED failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// List following (for "Following" tab hint)
app.get('/api/me/following', authRequired, async (req, res) => {
  try {
    const rows = await prisma.follow.findMany({
      where: { followerId: req.user.id },
      include: {
        following: { select: { id: true, name: true, avatarUrl: true } }
      }
    });
    res.json(rows.map(r => r.following));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/me/account', authRequired, async (req, res) => {
  try {
    const userId = req.user.id;

    // Delete all user-owned data in a transaction
    // (Most relations already cascade, but be explicit for safety)
    await prisma.$transaction([
      prisma.videoLike.deleteMany({ where: { userId } }),
      prisma.commentLike.deleteMany({ where: { userId } }),
      prisma.triviaVote.deleteMany({ where: { userId } }),
      prisma.watchHistory.deleteMany({ where: { userId } }),
      prisma.notification.deleteMany({ where: { userId } }),
      prisma.soundtrack.deleteMany({ where: { addedById: userId } }),
      prisma.comment.deleteMany({ where: { userId } }),
      prisma.video.deleteMany({ where: { userId } }),
      prisma.user.delete({ where: { id: userId } })
    ]);

    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE ACCOUNT failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Edit own video metadata
app.put('/api/me/videos/:id', authRequired, async (req, res) => {
  try {
    const video = await prisma.video.findUnique({ where: { id: req.params.id } });
    if (!video) return res.status(404).json({ error: 'Video not found' });
    if (video.userId !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not allowed' });
    }

    const { title, description, synopsis, categoryIds } = req.body;
    if (!title || title.trim().length < 3) return res.status(400).json({ error: 'Title must be at least 3 characters' });

    let catIds = [];
    if (categoryIds) {
      try { catIds = JSON.parse(categoryIds); } catch { catIds = String(categoryIds).split(',').filter(Boolean); }
    }
    catIds = Array.isArray(catIds) ? catIds.filter(Boolean) : [];

    const updated = await prisma.video.update({
      where: { id: req.params.id },
      data: {
        title: title.trim(),
        description: description || '',
        synopsis: synopsis || '',
        categories: catIds.length
          ? { deleteMany: {}, create: catIds.map(cid => ({ categoryId: cid })) }
          : { deleteMany: {} }
      },
      include: { categories: { include: { category: true } } }
    });
    res.json(updated);
  } catch (err) {
    console.error('EDIT VIDEO failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Resubmit a rejected video for re-review
app.post('/api/me/videos/:id/resubmit', authRequired, async (req, res) => {
  try {
    const video = await prisma.video.findUnique({ where: { id: req.params.id } });
    if (!video) return res.status(404).json({ error: 'Video not found' });
    if (video.userId !== req.user.id) return res.status(403).json({ error: 'Not allowed' });
    if (video.status !== 'REJECTED') {
      return res.status(400).json({ error: 'Only rejected videos can be resubmitted' });
    }
    const updated = await prisma.video.update({
      where: { id: req.params.id },
      data: {
        status: 'PENDING',
        moderationNote: 'Resubmitted by creator — awaiting review'
      }
    });
    res.json(updated);
  } catch (err) {
    console.error('RESUBMIT failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Admin: update user info (name, email, role, emailVerified)
app.put('/api/admin/users/:id', adminRequired, async (req, res) => {
  try {
    const { name, email, role, emailVerified } = req.body;
    if (!name || !email) return res.status(400).json({ error: 'name and email required' });
    if (role && !['USER', 'ADMIN'].includes(role)) return res.status(400).json({ error: 'Invalid role' });

    // Prevent changing the admin's own role to USER accidentally
    if (req.params.id === req.user.id && role === 'USER') {
      return res.status(400).json({ error: 'You cannot demote yourself' });
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing && existing.id !== req.params.id) {
      return res.status(409).json({ error: 'Email already in use' });
    }

    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: {
        name: name.trim(),
        email: email.trim(),
        ...(role ? { role } : {}),
        ...(typeof emailVerified === 'boolean' ? { emailVerified } : {})
      },
      select: {
        id: true, name: true, email: true, role: true, isBlocked: true,
        avatarUrl: true, emailVerified: true, createdAt: true
      }
    });
    res.json(user);
  } catch (err) {
    console.error('ADMIN edit user failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Delete own video (or admin)
app.delete('/api/me/videos/:id', authRequired, async (req, res) => {
  try {
    const video = await prisma.video.findUnique({ where: { id: req.params.id } });
    if (!video) return res.status(404).json({ error: 'Video not found' });
    if (video.userId !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not allowed' });
    }
    await prisma.video.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE VIDEO failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Admin: create category
app.post('/api/admin/categories', adminRequired, async (req, res) => {
  try {
    const { name } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Name required' });
    const slug = name.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    const exists = await prisma.category.findUnique({ where: { slug } });
    if (exists) return res.status(409).json({ error: 'Category already exists' });
    const cat = await prisma.category.create({ data: { name: name.trim(), slug } });
    res.status(201).json(cat);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/verify-email', async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) return res.status(400).json({ error: 'Token required' });

    const record = await prisma.verificationToken.findUnique({ where: { token } });
    if (!record) return res.status(404).json({ error: 'Invalid token' });
    if (record.expiresAt < new Date()) {
      await prisma.verificationToken.delete({ where: { id: record.id } });
      return res.status(400).json({ error: 'Token expired — please request a new one' });
    }

    await prisma.user.update({
      where: { id: record.userId },
      data: { emailVerified: true }
    });
    await prisma.verificationToken.deleteMany({ where: { userId: record.userId } });

    res.json({ ok: true });
  } catch (err) {
    console.error('VERIFY EMAIL failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/resend-verification', authRequired, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.emailVerified) return res.json({ ok: true, alreadyVerified: true });

    await prisma.verificationToken.deleteMany({ where: { userId: user.id } });
    const token = crypto.randomBytes(32).toString('hex');
    await prisma.verificationToken.create({
      data: { userId: user.id, token, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) }
    });
    await sendVerificationEmail(user.email, user.name, token);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/forgot-password', authLimiter, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });

    // Always respond success to avoid email enumeration
    const user = await prisma.user.findUnique({ where: { email } });
    if (user) {
      await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } });
      const token = crypto.randomBytes(32).toString('hex');
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          token,
          expiresAt: new Date(Date.now() + 30 * 60 * 1000)
        }
      });
      sendPasswordResetEmail(user.email, user.name, token).catch(err =>
        console.error('SEND RESET EMAIL failed:', err.message)
      );
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/reset-password', authLimiter, async (req, res) => {
  try {
    const { token, password } = req.body;
    if (!token || !password) return res.status(400).json({ error: 'token and password required' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });

    const record = await prisma.passwordResetToken.findUnique({ where: { token } });
    if (!record) return res.status(404).json({ error: 'Invalid token' });
    if (record.usedAt) return res.status(400).json({ error: 'Token already used' });
    if (record.expiresAt < new Date()) return res.status(400).json({ error: 'Token expired' });

    const passwordHash = await bcrypt.hash(password, 10);
    await prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash }
    });
    await prisma.passwordResetToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() }
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/me/change-password', authRequired, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Both passwords required' });
    if (newPassword.length < 6) return res.status(400).json({ error: 'New password too short' });

    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    const ok = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!ok) return res.status(401).json({ error: 'Current password is wrong' });

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: delete category
app.delete('/api/admin/categories/:id', adminRequired, async (req, res) => {
  try {
    await prisma.category.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- PLAYLISTS ----------
// Auto-create "Watch Later" playlist for user if not exists
async function ensureWatchLater(userId) {
  let wl = await prisma.playlist.findFirst({ where: { userId, isWatchLater: true } });
  if (!wl) {
    wl = await prisma.playlist.create({
      data: { name: 'Watch Later', userId, isWatchLater: true }
    });
  }
  return wl;
}

// GET my playlists
app.get('/api/me/playlists', authRequired, async (req, res) => {
  try {
    await ensureWatchLater(req.user.id);
    const playlists = await prisma.playlist.findMany({
      where: { userId: req.user.id },
      orderBy: [{ isWatchLater: 'desc' }, { createdAt: 'desc' }],
      include: {
        _count: { select: { items: true } },
        items: {
          take: 4,
          orderBy: { addedAt: 'desc' },
          include: { video: { select: { thumbnailUrl: true, title: true } } }
        }
      }
    });
    res.json(playlists);
  } catch (err) {
    console.error('GET playlists failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST create playlist
app.post('/api/me/playlists', authRequired, async (req, res) => {
  try {
    const { name, description } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Name required' });
    const playlist = await prisma.playlist.create({
      data: { name: name.trim(), description: description || null, userId: req.user.id }
    });
    res.status(201).json(playlist);
  } catch (err) {
    console.error('CREATE playlist failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE playlist
app.delete('/api/me/playlists/:id', authRequired, async (req, res) => {
  try {
    const pl = await prisma.playlist.findUnique({ where: { id: req.params.id } });
    if (!pl) return res.status(404).json({ error: 'Playlist not found' });
    if (pl.userId !== req.user.id) return res.status(403).json({ error: 'Not allowed' });
    if (pl.isWatchLater) return res.status(400).json({ error: 'Cannot delete Watch Later' });
    await prisma.playlist.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE playlist failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET playlist with items
app.get('/api/playlists/:id', authRequired, async (req, res) => {
  try {
    const pl = await prisma.playlist.findUnique({
      where: { id: req.params.id },
      include: {
        items: {
          orderBy: { addedAt: 'desc' },
          include: {
            video: {
              include: {
                user: { select: { id: true, name: true, avatarUrl: true } },
                _count: { select: { likes: true, comments: true, soundtracks: true } }
              }
            }
          }
        }
      }
    });
    if (!pl) return res.status(404).json({ error: 'Playlist not found' });
    if (pl.userId !== req.user.id) return res.status(403).json({ error: 'Not allowed' });
    res.json(pl);
  } catch (err) {
    console.error('GET playlist failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST add video to a playlist (idempotent)
app.post('/api/playlists/:id/items', authRequired, async (req, res) => {
  try {
    const { videoId } = req.body;
    if (!videoId) return res.status(400).json({ error: 'videoId required' });
    const pl = await prisma.playlist.findUnique({ where: { id: req.params.id } });
    if (!pl) return res.status(404).json({ error: 'Playlist not found' });
    if (pl.userId !== req.user.id) return res.status(403).json({ error: 'Not allowed' });

    await prisma.playlistItem.upsert({
      where: { playlistId_videoId: { playlistId: pl.id, videoId } },
      update: {},
      create: { playlistId: pl.id, videoId }
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('ADD to playlist failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE remove item
app.delete('/api/playlists/:id/items/:videoId', authRequired, async (req, res) => {
  try {
    const pl = await prisma.playlist.findUnique({ where: { id: req.params.id } });
    if (!pl) return res.status(404).json({ error: 'Playlist not found' });
    if (pl.userId !== req.user.id) return res.status(403).json({ error: 'Not allowed' });
    await prisma.playlistItem.deleteMany({
      where: { playlistId: pl.id, videoId: req.params.videoId }
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('REMOVE from playlist failed:', err);
    res.status(500).json({ error: err.message });
  }
});



// Quick toggle Watch Later
app.post('/api/videos/:id/watch-later', authRequired, async (req, res) => {
  try {
    const wl = await ensureWatchLater(req.user.id);
    const existing = await prisma.playlistItem.findUnique({
      where: { playlistId_videoId: { playlistId: wl.id, videoId: req.params.id } }
    });
    if (existing) {
      await prisma.playlistItem.delete({ where: { id: existing.id } });
      return res.json({ added: false });
    }
    await prisma.playlistItem.create({ data: { playlistId: wl.id, videoId: req.params.id } });
    res.json({ added: true });
  } catch (err) {
    console.error('WATCH LATER failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- TIPS ----------
app.get('/api/me/coins', authRequired, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: { coins: true }
  });
  res.json({ coins: user?.coins || 0 });
});

// Send a tip
app.post('/api/tips', authRequired, async (req, res) => {
  try {
    const { receiverId, amount, videoId, message } = req.body;
    const amt = Number(amount);
    if (!receiverId || !amt || amt < 1) return res.status(400).json({ error: 'Invalid amount' });
    if (receiverId === req.user.id) return res.status(400).json({ error: 'Cannot tip yourself' });

    const sender = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!sender) return res.status(404).json({ error: 'Sender not found' });
    if (sender.coins < amt) return res.status(400).json({ error: 'Not enough coins' });

    // Transaction: deduct sender, add receiver, log tip
    await prisma.$transaction([
      prisma.user.update({ where: { id: sender.id }, data: { coins: { decrement: amt } } }),
      prisma.user.update({ where: { id: receiverId }, data: { coins: { increment: amt } } }),
      prisma.tip.create({
        data: {
          senderId: sender.id,
          receiverId,
          amount: amt,
          message: message || null,
          videoId: videoId || null
        }
      })
    ]);

    await notify(receiverId, 'NEW_TIP', `${req.user.name} tipped you ${amt} coins!${message ? ' "' + message + '"' : ''}`, videoId || null);
    res.json({ ok: true });
  } catch (err) {
    console.error('TIP failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Creator earnings (received tips)
app.get('/api/me/earnings', authRequired, async (req, res) => {
  try {
    const tips = await prisma.tip.findMany({
      where: { receiverId: req.user.id },
      orderBy: { createdAt: 'desc' },
      include: {
        sender: { select: { id: true, name: true, avatarUrl: true } },
        video: { select: { id: true, title: true } }
      }
    });
    const total = tips.reduce((s, t) => s + t.amount, 0);
    res.json({ tips, total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: grant coins to any user
app.post('/api/admin/users/:id/coins', adminRequired, async (req, res) => {
  try {
    const { amount, reason } = req.body;
    const amt = Number(amount);
    if (!amt || amt < 1) return res.status(400).json({ error: 'Invalid amount' });
    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { coins: { increment: amt } },
      select: { id: true, name: true, email: true, coins: true }
    });
    await notify(req.params.id, 'COINS_GRANTED', `You received ${amt} coins${reason ? ': ' + reason : ''}`);
    res.json(user);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- PUSH SUBSCRIPTION ----------
app.post('/api/push/subscribe', authRequired, async (req, res) => {
  try {
    const { endpoint, keys } = req.body;
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return res.status(400).json({ error: 'Invalid subscription object' });
    }
    await prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { userId: req.user.id, p256dh: keys.p256dh, auth: keys.auth },
      create: {
        userId: req.user.id,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        userAgent: req.headers['user-agent'] || null
      }
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('PUSH SUBSCRIBE failed:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/push/unsubscribe', authRequired, async (req, res) => {
  try {
    const { endpoint } = req.body;
    if (!endpoint) return res.status(400).json({ error: 'endpoint required' });
    await prisma.pushSubscription.deleteMany({ where: { userId: req.user.id, endpoint } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/push/public-key', (req, res) => {
  res.json({ publicKey: process.env.VAPID_PUBLIC_KEY || null });
});

// ---------- CREATOR ANALYTICS ----------
app.get('/api/me/analytics', authRequired, async (req, res) => {
  try {
    const userId = req.user.id;

    const videos = await prisma.video.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { likes: true, comments: true, soundtracks: true } }
      }
    });

    const approvedVideos = videos.filter(v => v.status === 'APPROVED');

    let tipsReceivedKobo = 0;
    try {
      const agg = await prisma.tip.aggregate({
        where: { receiverId: userId, status: 'COMPLETED' },
        _sum: { amountKobo: true }
      });
      tipsReceivedKobo = agg._sum?.amountKobo || 0;
    } catch (e) { /* Tip table may be empty or missing amountKobo */ }

    const totals = {
      videos: videos.length,
      approved: approvedVideos.length,
      pending: videos.filter(v => v.status === 'PENDING').length,
      rejected: videos.filter(v => v.status === 'REJECTED').length,
      views: videos.reduce((s, v) => s + (v.views || 0), 0),
      likes: videos.reduce((s, v) => s + (v._count?.likes || 0), 0),
      comments: videos.reduce((s, v) => s + (v._count?.comments || 0), 0),
      soundtracks: videos.reduce((s, v) => s + (v._count?.soundtracks || 0), 0),
      followers: await prisma.follow.count({ where: { followingId: userId } }).catch(() => 0),
      following: await prisma.follow.count({ where: { followerId: userId } }).catch(() => 0),
      tipsReceivedKobo
    };

    // Old approximation (delete this):
// const viewsByDay = {}; ... approvedVideos.forEach(...)

// New — real data:
const videoIds = videos.map(v => v.id);
const events = videoIds.length > 0 ? await prisma.viewEvent.findMany({
  where: { videoId: { in: videoIds }, createdAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } },
  select: { createdAt: true }
}) : [];

const viewsByDay = {};
for (let i = 29; i >= 0; i--) {
  const d = new Date();
  d.setDate(d.getDate() - i);
  viewsByDay[d.toISOString().slice(0, 10)] = 0;
}
events.forEach(e => {
  const key = e.createdAt.toISOString().slice(0, 10);
  if (key in viewsByDay) viewsByDay[key]++;
});
const viewsTrend = Object.entries(viewsByDay).map(([date, views]) => ({ date, views }));

    const topVideos = [...approvedVideos]
      .sort((a, b) => (b.views || 0) - (a.views || 0))
      .slice(0, 5)
      .map(v => ({
        id: v.id,
        title: v.title,
        thumbnailUrl: v.thumbnailUrl,
        views: v.views,
        likes: v._count?.likes || 0,
        comments: v._count?.comments || 0,
        createdAt: v.createdAt
      }));

    const engagementRate = approvedVideos.length
      ? approvedVideos.reduce((s, v) => {
          const views = v.views || 0;
          const inter = (v._count?.likes || 0) + (v._count?.comments || 0);
          return s + (views > 0 ? (inter / views) * 100 : 0);
        }, 0) / approvedVideos.length
      : 0;

    res.json({ totals, viewsTrend, topVideos, engagementRate: Number(engagementRate.toFixed(2)) });
  } catch (err) {
    console.error('ANALYTICS failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- DIRECT MESSAGES ----------
// Start or get a conversation with a user by name
app.post('/api/dm/with/:name', authRequired, async (req, res) => {
  try {
    const otherName = decodeURIComponent(req.params.name);
    const other = await prisma.user.findFirst({
      where: { name: { equals: otherName, mode: 'insensitive' } },
      select: { id: true, name: true, avatarUrl: true }
    });
    if (!other) return res.status(404).json({ error: 'User not found' });
    if (other.id === req.user.id) return res.status(400).json({ error: 'Cannot message yourself' });

    // Normalize order so [a,b] and [b,a] map to the same conversation
    const [a, b] = [req.user.id, other.id].sort();

    let conv = await prisma.conversation.findUnique({
      where: { userAId_userBId: { userAId: a, userBId: b } }
    });
    if (!conv) {
      conv = await prisma.conversation.create({ data: { userAId: a, userBId: b } });
    }
    res.json({ id: conv.id, other });
  } catch (err) {
    console.error('DM START failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// List my conversations
app.get('/api/dm/conversations', authRequired, async (req, res) => {
  try {
    const convs = await prisma.conversation.findMany({
      where: { OR: [{ userAId: req.user.id }, { userBId: req.user.id }] },
      orderBy: { lastMessageAt: 'desc' },
      include: {
        userA: { select: { id: true, name: true, avatarUrl: true } },
        userB: { select: { id: true, name: true, avatarUrl: true } },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { sender: { select: { id: true, name: true } } }
        }
      }
    });
    const shaped = convs.map(c => {
      const other = c.userAId === req.user.id ? c.userB : c.userA;
      const last = c.messages[0] || null;
      return {
        id: c.id,
        other,
        lastMessage: last ? { text: last.text, senderName: last.sender.name, createdAt: last.createdAt, senderId: last.senderId } : null,
        lastMessageAt: c.lastMessageAt,
        unread: last && last.senderId !== req.user.id && !last.readAt ? 1 : 0
      };
    });
    res.json(shaped);
  } catch (err) {
    console.error('DM LIST failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Get conversation with messages
app.get('/api/dm/:id', authRequired, async (req, res) => {
  try {
    const conv = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      include: {
        userA: { select: { id: true, name: true, avatarUrl: true } },
        userB: { select: { id: true, name: true, avatarUrl: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          include: { sender: { select: { id: true, name: true, avatarUrl: true } } }
        }
      }
    });
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (conv.userAId !== req.user.id && conv.userBId !== req.user.id) {
      return res.status(403).json({ error: 'Not allowed' });
    }
    const other = conv.userAId === req.user.id ? conv.userB : conv.userA;
    res.json({ id: conv.id, other, messages: conv.messages });
  } catch (err) {
    console.error('DM GET failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Send a message
app.post('/api/dm/:id/messages', authRequired, async (req, res) => {
  try {
    const { text } = req.body;
    if (!text || !text.trim()) return res.status(400).json({ error: 'Message text required' });
    const conv = await prisma.conversation.findUnique({ where: { id: req.params.id } });
    if (!conv) return res.status(404).json({ error: 'Conversation not found' });
    if (conv.userAId !== req.user.id && conv.userBId !== req.user.id) {
      return res.status(403).json({ error: 'Not allowed' });
    }
    const [msg] = await prisma.$transaction([
      prisma.message.create({
        data: { conversationId: conv.id, senderId: req.user.id, text: text.trim() }
      }),
      prisma.conversation.update({
        where: { id: conv.id },
        data: { lastMessageAt: new Date() }
      })
    ]);

    // Notify the other user
    const otherId = conv.userAId === req.user.id ? conv.userBId : conv.userAId;
    await notify(otherId, 'NEW_DM', `${req.user.name} sent you a message`, null);

    res.status(201).json(msg);
  } catch (err) {
    console.error('DM SEND failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Mark messages read
app.post('/api/dm/:id/read', authRequired, async (req, res) => {
  try {
    const conv = await prisma.conversation.findUnique({ where: { id: req.params.id } });
    if (!conv) return res.status(404).json({ error: 'Not found' });
    if (conv.userAId !== req.user.id && conv.userBId !== req.user.id) return res.status(403).json({ error: 'Not allowed' });
    await prisma.message.updateMany({
      where: { conversationId: conv.id, senderId: { not: req.user.id }, readAt: null },
      data: { readAt: new Date() }
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

let mux = null;
if (process.env.LIVE_ENABLED === 'true') {
  const Mux = require('@mux/mux-node');
  mux = new Mux({
    tokenId: process.env.MUX_TOKEN_ID,
    tokenSecret: process.env.MUX_TOKEN_SECRET
  });
  console.log('✅ Mux live streaming enabled');
} else {
  console.log('⏸ Live streaming parked (LIVE_ENABLED != true)');
}

// Middleware: reject live-stream routes when disabled
function liveRequired(req, res, next) {
  if (!LIVE_ENABLED) {
    return res.status(503).json({
      error: 'Live streaming is currently disabled. Enable LIVE_ENABLED=true to activate.',
      code: 'LIVE_DISABLED'
    });
  }
  next();
}

// ---------- LIVE STREAMING ----------
// Start a live stream — creates Mux stream, returns RTMP url + key
app.post('/api/live/start', authRequired, liveRequired, async (req, res) => {
  try {
    const { title } = req.body;
    if (!title) return res.status(400).json({ error: 'Title required' });

    const stream = await mux.video.liveStreams.create({
      playback_policy: ['public'],
      new_asset_settings: { playback_policy: ['public'] },
      name: `${title} — ${req.user.name}`
    });

    const live = await prisma.liveStream.create({
      data: {
        userId: req.user.id,
        title: title.trim(),
        status: 'IDLE',
        muxStreamId: stream.id,
        streamKey: stream.stream_key,
        rtmpUrl: 'rtmps://global-live.mux.com:443/app',
        muxPlaybackId: stream.playback_ids?.[0]?.id || null
      }
    });

    res.json({
      id: live.id,
      title: live.title,
      rtmpUrl: live.rtmpUrl,
      streamKey: live.streamKey,
      playbackId: live.muxPlaybackId
    });
  } catch (err) {
  console.error('LIVE START failed:', err.message, err.status, err.code);
  res.status(500).json({ error: err.message, code: err.code, status: err.status });
}
});

// Mark stream as LIVE (called by creator after starting OBS)
app.post('/api/live/:id/on', authRequired, liveRequired, async (req, res) => {
  try {
    const live = await prisma.liveStream.findUnique({ where: { id: req.params.id } });
    if (!live || live.userId !== req.user.id) return res.status(403).json({ error: 'Not allowed' });
    const updated = await prisma.liveStream.update({
      where: { id: live.id },
      data: { status: 'LIVE', startedAt: new Date() }
    });
    // Notify followers
    const followers = await prisma.follow.findMany({ where: { followingId: req.user.id } });
    for (const f of followers) {
      await notify(f.followerId, 'LIVE_STARTED', `${req.user.name} is live: "${live.title}"`, null);
    }
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/live/:id/off', authRequired, liveRequired, async (req, res) => {
  try {
    const live = await prisma.liveStream.findUnique({ where: { id: req.params.id } });
    if (!live || live.userId !== req.user.id) return res.status(403).json({ error: 'Not allowed' });
    const updated = await prisma.liveStream.update({
      where: { id: live.id },
      data: { status: 'ENDED', endedAt: new Date() }
    });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// List currently live streams (public)
app.get('/api/live', async (req, res) => {
  try {
    const live = await prisma.liveStream.findMany({
      where: { status: 'LIVE' },
      orderBy: { startedAt: 'desc' },
      include: { user: { select: { id: true, name: true, avatarUrl: true } } }
    });
    res.json(live);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get one live stream details
app.get('/api/live/:id', async (req, res) => {
  try {
    const live = await prisma.liveStream.findUnique({
      where: { id: req.params.id },
      include: { user: { select: { id: true, name: true, avatarUrl: true } } }
    });
    if (!live) return res.status(404).json({ error: 'Live stream not found' });
    res.json(live);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Toggle public/private
app.post('/api/me/playlists/:id/toggle-public', authRequired, async (req, res) => {
  try {
    const pl = await prisma.playlist.findUnique({ where: { id: req.params.id } });
    if (!pl) return res.status(404).json({ error: 'Playlist not found' });
    if (pl.userId !== req.user.id) return res.status(403).json({ error: 'Not allowed' });
    if (pl.isWatchLater) return res.status(400).json({ error: 'Watch Later cannot be public' });
    const updated = await prisma.playlist.update({
      where: { id: pl.id },
      data: { isPublic: !pl.isPublic }
    });
    res.json(updated);
  } catch (err) {
    console.error('TOGGLE PUBLIC failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Public playlist view (no auth needed)
app.get('/api/playlists/public/:id', async (req, res) => {
  try {
    const pl = await prisma.playlist.findUnique({
      where: { id: req.params.id },
      include: {
        user: { select: { id: true, name: true, avatarUrl: true } },
        items: {
          orderBy: { addedAt: 'desc' },
          include: {
            video: {
              include: {
                user: { select: { id: true, name: true, avatarUrl: true } },
                _count: { select: { likes: true, comments: true } }
              }
            }
          }
        }
      }
    });
    if (!pl || !pl.isPublic) return res.status(404).json({ error: 'Playlist not found or private' });
    res.json(pl);
  } catch (err) {
    console.error('PUBLIC PLAYLIST failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Public playlists by creator name
app.get('/api/users/:name/playlists', async (req, res) => {
  try {
    const name = decodeURIComponent(req.params.name);
    const user = await prisma.user.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true }
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    const playlists = await prisma.playlist.findMany({
      where: { userId: user.id, isPublic: true },
      orderBy: { updatedAt: 'desc' },
      include: {
        _count: { select: { items: true } },
        items: {
          take: 1,
          include: { video: { select: { thumbnailUrl: true } } }
        }
      }
    });
    res.json(playlists);
  } catch (err) {
    console.error('USER PLAYLISTS failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// Public minimal video data for embed
app.get('/api/videos/:id/embed', async (req, res) => {
  try {
    const video = await prisma.video.findUnique({
      where: { id: req.params.id },
      select: {
        id: true, title: true, videoUrl: true, thumbnailUrl: true,
        duration: true, status: true,
        user: { select: { name: true } }
      }
    });
    if (!video || video.status !== 'APPROVED') {
      return res.status(404).json({ error: 'Video not available' });
    }
    res.json(video);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/me/views-by-day', authRequired, async (req, res) => {
  try {
    const days = Math.min(Number(req.query.days) || 30, 90);
    const since = new Date();
    since.setDate(since.getDate() - days);

    // Get user's videos
    const videos = await prisma.video.findMany({
      where: { userId: req.user.id },
      select: { id: true }
    });
    const videoIds = videos.map(v => v.id);
    if (!videoIds.length) return res.json([]);

    // Group view events by day
    const events = await prisma.viewEvent.findMany({
      where: {
        videoId: { in: videoIds },
        createdAt: { gte: since }
      },
      select: { createdAt: true }
    });

    const byDay = {};
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      byDay[d.toISOString().slice(0, 10)] = 0;
    }
    events.forEach(e => {
      const key = e.createdAt.toISOString().slice(0, 10);
      if (key in byDay) byDay[key]++;
    });

    res.json(Object.entries(byDay).map(([date, views]) => ({ date, views })));
  } catch (err) {
    console.error('VIEWS BY DAY failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---------- SOCIALS (feed) ----------
// Separate multer storage for social media (mixed types)
const socialStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, 'uploads');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    cb(null, 'uploads/');
  },
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, 'social-' + unique + path.extname(file.originalname));
  }
});
const socialUpload = multer({
  storage: socialStorage,
  limits: { fileSize: 50 * 1024 * 1024 } // 50MB max per file
});

// GET feed (approved, paginated by cursor)
app.get('/api/posts', authOptional, async (req, res) => {
  try {
    const { cursor, limit = 20 } = req.query;
    const posts = await prisma.post.findMany({
      orderBy: { createdAt: 'desc' },
      take: Math.min(Number(limit) || 20, 50),
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      include: {
        user: { select: { id: true, name: true, avatarUrl: true } },
        media: true,
        _count: { select: { comments: true, reactions: true } },
        reactions: req.user ? { where: { userId: req.user.id } } : false
      }
    });
    const enriched = posts.map(p => ({
      ...p,
      myReactions: Array.isArray(p.reactions) ? p.reactions.map(r => r.emoji) : [],
      reactions: undefined
    }));
    res.json(enriched);
  } catch (err) {
    console.error('GET posts failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST create post (text + optional files)
app.post('/api/posts', authRequired, socialUpload.array('files', 6), async (req, res) => {
  try {
    const { text } = req.body;
    if (!text || !text.trim()) return res.status(400).json({ error: 'Text required' });

    const files = req.files || [];
    const baseUrl = `${req.protocol}://${req.get('host')}`;

    // Upload to Cloudinary when possible
    const mediaData = [];
    for (const file of files) {
      let url;
      try {
        let resourceType = 'image';
        if (file.mimetype.startsWith('video/')) resourceType = 'video';
        else if (file.mimetype.startsWith('audio/')) resourceType = 'video'; // Cloudinary treats audio as video
        else if (!file.mimetype.startsWith('image/')) resourceType = 'raw';

        if (cloudinaryReady && resourceType !== 'raw') {
          url = await pushToCloudinary(file.path, resourceType);
        } else {
          url = `${baseUrl}/uploads/${file.filename}`;
        }
      } catch (e) {
        console.error('Social media upload failed:', e.message);
        url = `${baseUrl}/uploads/${file.filename}`;
      }

      let type = 'DOCUMENT';
      if (file.mimetype.startsWith('image/')) type = 'IMAGE';
      else if (file.mimetype.startsWith('video/')) type = 'VIDEO';
      else if (file.mimetype.startsWith('audio/')) type = 'AUDIO';

      mediaData.push({
        type, url,
        filename: file.originalname,
        mimeType: file.mimetype,
        size: file.size
      });
    }

    const post = await prisma.post.create({
      data: {
        userId: req.user.id,
        text: text.trim(),
        media: mediaData.length ? { create: mediaData } : undefined
      },
      include: {
        user: { select: { id: true, name: true, avatarUrl: true } },
        media: true,
        _count: { select: { comments: true, reactions: true } }
      }
    });
    res.status(201).json({ ...post, myReactions: [] });
  } catch (err) {
    console.error('POST create failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE own post (or admin)
app.delete('/api/posts/:id', authRequired, async (req, res) => {
  try {
    const post = await prisma.post.findUnique({ where: { id: req.params.id } });
    if (!post) return res.status(404).json({ error: 'Post not found' });
    if (post.userId !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not allowed' });
    }
    await prisma.post.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE post failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST react to a post (toggle emoji)
app.post('/api/posts/:id/react', authRequired, async (req, res) => {
  try {
    const { emoji } = req.body;
    if (!emoji) return res.status(400).json({ error: 'emoji required' });
    const existing = await prisma.postReaction.findUnique({
      where: { postId_userId_emoji: { postId: req.params.id, userId: req.user.id, emoji } }
    });
    if (existing) {
      await prisma.postReaction.delete({ where: { id: existing.id } });
      return res.json({ added: false });
    }
    await prisma.postReaction.create({
      data: { postId: req.params.id, userId: req.user.id, emoji }
    });
    res.json({ added: true });
  } catch (err) {
    console.error('REACT failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET post comments (flat — build tree in frontend)
app.get('/api/posts/:id/comments', async (req, res) => {
  try {
    const comments = await prisma.postComment.findMany({
      where: { postId: req.params.id },
      orderBy: { createdAt: 'asc' },
      include: { user: { select: { id: true, name: true, avatarUrl: true } } }
    });
    res.json(comments);
  } catch (err) {
    console.error('GET post comments failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST comment
app.post('/api/posts/:id/comments', authRequired, async (req, res) => {
  try {
    const { text, parentId } = req.body;
    if (!text || !text.trim()) return res.status(400).json({ error: 'Text required' });
    const comment = await prisma.postComment.create({
      data: {
        postId: req.params.id,
        userId: req.user.id,
        text: text.trim(),
        parentId: parentId || null
      },
      include: { user: { select: { id: true, name: true, avatarUrl: true } } }
    });
    res.status(201).json(comment);
  } catch (err) {
    console.error('POST comment failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE comment
app.delete('/api/posts/comments/:id', authRequired, async (req, res) => {
  try {
    const c = await prisma.postComment.findUnique({ where: { id: req.params.id } });
    if (!c) return res.status(404).json({ error: 'Comment not found' });
    if (c.userId !== req.user.id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not allowed' });
    }
    await prisma.postComment.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE comment failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/users/suggestions — "who to follow" list
app.get('/api/users/suggestions', authOptional, async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 10, 20);
    const excludeIds = [];

    if (req.user) {
      excludeIds.push(req.user.id);
      const following = await prisma.follow.findMany({
        where: { followerId: req.user.id },
        select: { followingId: true }
      });
      excludeIds.push(...following.map(f => f.followingId));
    }

    const users = await prisma.user.findMany({
      where: { id: { notIn: excludeIds } },
      orderBy: [
        { followers: { _count: 'desc' } },
        { createdAt: 'desc' }
      ],
      take: limit,
      select: {
        id: true,
        name: true,
        avatarUrl: true,
        _count: { select: { followers: true, videos: true } }
      }
    });

    res.json(users);
  } catch (err) {
    console.error('SUGGESTIONS failed:', err);
    res.status(500).json({ error: err.message });
  }
});

if (!process.env.DATABASE_URL) {
  console.error('FATAL: DATABASE_URL is not set. Check backend/.env');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  console.error('FATAL: JWT_SECRET must be set in production.');
  process.exit(1);
}

const PORT = process.env.PORT || 5000;

ensureCategories()
  .catch((e) => console.error('Category seed failed:', e))
  .finally(() => {
    app.listen(PORT, () => console.log(`Soldout.com API running on http://localhost:${PORT}`));
  });