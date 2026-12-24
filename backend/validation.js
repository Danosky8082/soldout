const { z } = require('zod');

const registerSchema = z.object({
  name: z.string().min(2).max(60),
  email: z.string().email().max(120),
  password: z.string().min(6).max(100)
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6)
});

const commentSchema = z.object({
  text: z.string().min(1).max(1000),
  parentId: z.string().nullable().optional()
});

const triviaSchema = z.object({
  question: z.string().min(3).max(300),
  options: z.array(z.string().min(1)).min(2).max(6),
  answerIndex: z.number().int().min(0).max(5)
});

const soundtrackSchema = z.object({
  title: z.string().min(1).max(200),
  artist: z.string().min(1).max(200),
  album: z.string().max(200).optional().nullable(),
  year: z.union([z.string(), z.number()]).optional().nullable(),
  audioUrl: z.string().url().optional().or(z.literal('')).nullable(),
  coverUrl: z.string().url().optional().or(z.literal('')).nullable(),
  spotifyUrl: z.string().url().optional().or(z.literal('')).nullable(),
  youtubeUrl: z.string().url().optional().or(z.literal('')).nullable()
});

const reportSchema = z.object({
  targetType: z.enum(['VIDEO', 'COMMENT']),
  targetId: z.string().min(1),
  reason: z.string().min(2).max(500)
});

function validate(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({
        error: 'Invalid input',
        details: result.error.issues.map(i => `${i.path.join('.')}: ${i.message}`)
      });
    }
    req.body = result.data;
    next();
  };
}

module.exports = {
  registerSchema, loginSchema, commentSchema,
  triviaSchema, soundtrackSchema, reportSchema, validate
};