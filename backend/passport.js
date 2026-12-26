const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

passport.use(
  new GoogleStrategy(
    {
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: process.env.GOOGLE_CALLBACK_URL
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        const email = profile.emails?.[0]?.value;
        if (!email) return done(new Error('No email from Google'), null);

        // 1. Look up by googleId first
        let user = await prisma.user.findUnique({ where: { googleId: profile.id } });

        // 2. If not found, look up by email (existing account)
        if (!user) {
          user = await prisma.user.findUnique({ where: { email } });
        }

        if (user) {
          // Update existing user: link googleId + mark email verified
          user = await prisma.user.update({
            where: { id: user.id },
            data: {
              googleId: profile.id,
              emailVerified: true,
              avatarUrl: user.avatarUrl || profile.photos?.[0]?.value || null,
              name: user.name || profile.displayName
            }
          });
        } else {
          // Create new user — Google already verified email
          user = await prisma.user.create({
            data: {
              googleId: profile.id,
              name: profile.displayName || 'Google User',
              email,
              passwordHash: '', // no password for OAuth users
              emailVerified: true,
              avatarUrl: profile.photos?.[0]?.value || null,
              role: 'USER'
            }
          });
        }

        return done(null, user);
      } catch (err) {
        return done(err, null);
      }
    }
  )
);

module.exports = passport;