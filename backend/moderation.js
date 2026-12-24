const BLOCKED_WORDS = ['scam', 'porn', 'xxx', 'hate', 'kill', 'terror', 'abuse', 'nude'];
const ALLOWED_VIDEO_MIME = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska'];
const ALLOWED_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;   // 200 MB
const MAX_THUMB_BYTES = 5 * 1024 * 1024;     // 5 MB

function containsBlocked(text = '') {
  const lower = text.toLowerCase();
  return BLOCKED_WORDS.find(w => lower.includes(w));
}

function moderateUpload({ title, description, videoFile, thumbFile, duration }) {
  if (!title || title.trim().length < 3) return 'Title must be at least 3 characters';
  if (title.length > 120) return 'Title is too long (max 120 chars)';
  if (description && description.length > 2000) return 'Description too long (max 2000 chars)';

  const badTitle = containsBlocked(title);
  if (badTitle) return `Title contains blocked word: "${badTitle}"`;
  const badDesc = containsBlocked(description || '');
  if (badDesc) return `Description contains blocked word: "${badDesc}"`;

  if (!videoFile) return 'Video file is required';
  if (!ALLOWED_VIDEO_MIME.includes(videoFile.mimetype)) return `Unsupported video type: ${videoFile.mimetype}`;
  if (videoFile.size > MAX_VIDEO_BYTES) return 'Video exceeds 200 MB limit';

  if (thumbFile) {
    if (!ALLOWED_IMAGE_MIME.includes(thumbFile.mimetype)) return `Unsupported thumbnail type: ${thumbFile.mimetype}`;
    if (thumbFile.size > MAX_THUMB_BYTES) return 'Thumbnail exceeds 5 MB limit';
  }

  // Optional duration check like "MM:SS"
  if (duration) {
    const m = /^(\d{1,3}):([0-5]\d)$/.exec(duration);
    if (!m) return 'Duration must be in MM:SS format';
    const totalSec = Number(m[1]) * 60 + Number(m[2]);
    if (totalSec > 30 * 60) return 'Video duration cannot exceed 30 minutes';
  }

  return null; // ok
}

module.exports = { moderateUpload, containsBlocked };