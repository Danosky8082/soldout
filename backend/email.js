const { Resend } = require('resend');

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = process.env.EMAIL_FROM || 'Soldout <onboarding@resend.dev>';
const APP_URL = process.env.APP_URL || 'http://localhost:5173';

async function sendVerificationEmail(to, name, token) {
  const link = `${APP_URL}/verify-email?token=${token}`;
  if (!process.env.RESEND_API_KEY) {
    console.log('📨 (DEV) Verification link for', to, '→', link);
    return;
  }
  await resend.emails.send({
    from: FROM,
    to,
    subject: 'Verify your Soldout.com email',
    html: `
      <h2>Welcome to Soldout.com, ${name}!</h2>
      <p>Click the button below to verify your email:</p>
      <p><a href="${link}" style="background:#dc2626;color:#fff;padding:10px 20px;border-radius:999px;text-decoration:none;">Verify Email</a></p>
      <p style="color:#666;font-size:12px;">Or paste this link: ${link}</p>
    `
  });
}

async function sendPasswordResetEmail(to, name, token) {
  const link = `${APP_URL}/reset-password?token=${token}`;
  if (!process.env.RESEND_API_KEY) {
    console.log('📨 (DEV) Password reset link for', to, '→', link);
    return;
  }
  await resend.emails.send({
    from: FROM,
    to,
    subject: 'Reset your Soldout.com password',
    html: `
      <h2>Hi ${name},</h2>
      <p>We received a request to reset your password. Click below to choose a new one:</p>
      <p><a href="${link}" style="background:#dc2626;color:#fff;padding:10px 20px;border-radius:999px;text-decoration:none;">Reset Password</a></p>
      <p style="color:#666;font-size:12px;">This link expires in 30 minutes. If you didn't request this, ignore this email.</p>
      <p style="color:#666;font-size:12px;">Or paste this link: ${link}</p>
    `
  });
}

module.exports = { sendVerificationEmail, sendPasswordResetEmail };