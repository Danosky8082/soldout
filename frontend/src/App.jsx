import React, { useEffect, useRef, useState } from 'react';
import {
  Home, Compass, PlaySquare, Upload, MessageSquare,
  Send, HelpCircle, Search, Menu, Reply, ThumbsUp,
  Volume2, VolumeX, LogIn, LogOut, ShieldCheck, Users,
  Film, UserPlus, Ban, Trash2, CheckCircle2, XCircle,
  Loader2, Music, Info, Plus, Tag, TrendingUp, Clock,
  Eye, X, Pencil, BarChart3, Clapperboard, ArrowUpDown, RotateCcw,
  Bell, Flag
} from 'lucide-react';

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

const LIVE_ENABLED = import.meta.env.VITE_LIVE_ENABLED === 'true';

function getToken() { return localStorage.getItem('soldout_token'); }
function authHeaders() {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

let refreshingPromise = null;

async function tryRefreshToken() {
  if (refreshingPromise) return refreshingPromise;
  refreshingPromise = (async () => {
    try {
      const res = await fetch(`${API}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include'
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data.token) {
        localStorage.setItem('soldout_token', data.token);
        if (data.user) localStorage.setItem('soldout_user', JSON.stringify(data.user));
        if (data.refreshToken) localStorage.setItem('soldout_refresh', data.refreshToken);
        return data;
      }
      return null;
    } catch { return null; }
    finally { refreshingPromise = null; }
  })();
  return refreshingPromise;
}

async function apiFetch(path, options = {}) {
  let res = await fetch(`${API}${path}`, options);
  if (res.status === 401) {
    const refreshed = await tryRefreshToken();
    if (refreshed?.token) {
      const headers = { ...(options.headers || {}) };
      headers.Authorization = `Bearer ${refreshed.token}`;
      res = await fetch(`${API}${path}`, { ...options, headers });
    }
  }
  return res;
}

function formatViews(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(n);
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function isShortVideo(v) {
  return (v.categories || []).some(c => {
    const slug = c.category?.slug ?? c.slug;
    return slug === 'shorts';
  });
}

// Probe video file: get duration + capture a thumbnail frame
function probeVideoFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = url;

    const cleanup = () => { try { URL.revokeObjectURL(url); } catch {} };

    video.onloadedmetadata = () => {
      const durationSec = video.duration || 0;
      // Seek to ~1.5s (or 10% of duration, whichever smaller)
      const seekTo = Math.min(1.5, Math.max(0.1, durationSec * 0.1));
      const capture = () => {
        try {
          const canvas = document.createElement('canvas');
          const w = video.videoWidth || 640;
          const h = video.videoHeight || 360;
          const scale = Math.min(1, 640 / w);
          canvas.width = Math.round(w * scale);
          canvas.height = Math.round(h * scale);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((blob) => {
            resolve({
              durationSec,
              durationLabel: formatTime(durationSec),
              thumbnailBlob: blob
            });
          }, 'image/jpeg', 0.8);
        } catch (e) {
          resolve({ durationSec, durationLabel: formatTime(durationSec), thumbnailBlob: null });
        } finally {
          cleanup();
        }
      };

      const onSeeked = () => { video.removeEventListener('seeked', onSeeked); capture(); };
      video.addEventListener('seeked', onSeeked);
      try { video.currentTime = seekTo; } catch { capture(); }
    };

    video.onerror = () => { cleanup(); reject(new Error('Could not read video metadata')); };
  });
}


// Build unlimited-depth comment tree from flat list
function buildCommentTree(flat) {
  if (!flat || flat.length === 0) return [];
  if (!flat.some(c => c.parentId)) return flat; // already nested
  const map = {};
  const roots = [];
  flat.forEach(c => { map[c.id] = { ...c, replies: [] }; });
  flat.forEach(c => {
    if (c.parentId && map[c.parentId]) map[c.parentId].replies.push(map[c.id]);
    else roots.push(map[c.id]);
  });
  return roots;
}

const SoldoutLogo = () => (
  <div className="flex items-center gap-3 cursor-pointer select-none">
    <img
      src="/logo.png"
      alt="Soldout.com"
      className="h-11 sm:h-12 w-auto object-contain drop-shadow-md"
    />
  </div>
);

function Avatar({ name, url, size = 32, className = '' }) {
  const initial = (name || 'U')[0].toUpperCase();
  if (url) {
    return (
      <img
        src={url}
        alt={name || 'avatar'}
        style={{ width: size, height: size }}
        className={`rounded-full object-cover shrink-0 border border-gray-700 ${className}`}
      />
    );
  }
  return (
    <div
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.4) }}
      className={`rounded-full bg-red-600 text-white flex items-center justify-center font-bold shrink-0 ${className}`}
    >
      {initial}
    </div>
  );
}

const EMOJI_LIST = [
  '😀','😂','🤣','😊','😍','🥰','😎','🤩','😢','😭','😡','🤔',
  '👍','👎','👏','🙌','🔥','❤️','💯','🎉','✨','💪','🙏','👀',
  '😅','🤗','😴','🤯','🥳','😇','🤝','👌','💔','😱','😤','🤢'
];

function EmojiPicker({ onPick, onClose }) {
  return (
    <div
      className="absolute bottom-full mb-2 right-0 bg-[#181818] border border-gray-700 rounded-xl shadow-2xl p-2 z-30 w-[280px]"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="grid grid-cols-6 gap-1">
        {EMOJI_LIST.map(emoji => (
          <button
            key={emoji}
            type="button"
            onClick={() => { onPick(emoji); onClose(); }}
            className="text-lg hover:bg-[#272727] rounded p-1.5 transition"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}

function TopProgress({ active }) {
  return (
    <div className={`fixed top-0 left-0 right-0 h-0.5 z-[100] transition-opacity ${active ? 'opacity-100' : 'opacity-0'}`}>
      <div className="h-full bg-gradient-to-r from-red-500 via-amber-400 to-red-500 animate-progress" />
    </div>
  );
}

function FadeIn({ children, keyId }) {
  return <div key={keyId} className="animate-fadein">{children}</div>;
}

function VideoCard({ video, onOpen, compact = false }) {
  const videoRef = useRef(null);
  const [hovering, setHovering] = useState(false);
  const [muted, setMuted] = useState(true);
  const [imgLoaded, setImgLoaded] = useState(false);

  const handleEnter = () => {
    setHovering(true);
    // video mounts this render; play on next tick
  requestAnimationFrame(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = true; setMuted(true);
    try { v.currentTime = 0; } catch {}
    v.play().catch(() => {});
    });
};
  const handleLeave = () => {
    setHovering(false);
    const v = videoRef.current;
    if (v) { v.pause(); try { v.currentTime = 0; } catch {} }
  };
  const toggleSound = (e) => {
    e.stopPropagation();
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted; setMuted(v.muted);
    if (v.paused) v.play().catch(() => {});
  };

  return (
    <div
      onClick={() => onOpen(video.id)}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      className="cursor-pointer group animate-cardin card-lift"
    >
      <div className={`relative rounded-2xl overflow-hidden aspect-video bg-black w-full ${compact ? '' : 'shadow-lg'}`}>
        {!imgLoaded && (
          <div className="absolute inset-0 bg-gradient-to-r from-gray-900 via-gray-800 to-gray-900 animate-shimmer" />
        )}

        <img
           src={video.thumbnailUrl}
  alt={video.title}
  loading="lazy"
  onLoad={() => setImgLoaded(true)}
          className={`absolute inset-0 w-full h-full object-cover thumb-zoom transition-opacity duration-500 ${imgLoaded ? 'opacity-100' : 'opacity-0'} ${hovering ? 'opacity-0' : 'opacity-100'}`}
        />

        <video
          ref={videoRef}
          src={video.videoUrl}
          poster={video.thumbnailUrl}
          muted={muted}
          loop
          playsInline
          preload="metadata"
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${hovering ? 'opacity-100' : 'opacity-0'}`}
        />

        {/* Gradient overlay at bottom for legibility */}
        <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/80 to-transparent pointer-events-none" />

        {/* Duration pill */}
        <span className="absolute bottom-2 right-2 bg-black/80 backdrop-blur text-white text-[11px] font-semibold px-2 py-0.5 rounded-md">
          {video.duration}
        </span>

        {/* Hover sound toggle */}
        {hovering && (
          <button
            onClick={toggleSound}
            className="absolute bottom-2 left-2 bg-black/70 hover:bg-black text-white p-1.5 rounded-full z-10 backdrop-blur"
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        )}

        {/* Hover play indicator center */}
        {hovering && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none hover-overlay">
            <div className="w-12 h-12 rounded-full bg-white/90 flex items-center justify-center shadow-2xl">
              <PlaySquare className="w-6 h-6 text-black" />
            </div>
          </div>
        )}
      </div>

      {!compact && (
        <>
          <h3 className="font-semibold mt-3 line-clamp-2 text-sm text-white leading-snug">{video.title}</h3>
          <p className="text-xs text-gray-400 mt-1">
            {formatViews(video.views)} views • {video._count?.likes || 0} likes
          </p>
          {video._count?.soundtracks > 0 && (
            <p className="text-[11px] text-purple-400 mt-0.5">
              ♪ {video._count.soundtracks} soundtrack{video._count.soundtracks > 1 ? 's' : ''}
            </p>
          )}
          {video.categories?.length > 0 && (
            <div className="flex gap-1 mt-2 flex-wrap">
              {video.categories.slice(0, 2).map(({ category }) => (
                <span key={category.id} className="text-[10px] px-2 py-0.5 rounded-full bg-gray-800/80 text-gray-300 border border-gray-700/60">
                  {category.name}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ShortsFeed({ shorts, onOpen, onLike, user, requireAuth, onRefresh, startId }) {
  const containerRef = useRef(null);
  const videoRefs = useRef({});
  const [activeId, setActiveId] = useState(startId || shorts[0]?.id || null);
  const [muted, setMuted] = useState(true);
  const [liking, setLiking] = useState(false);
  const [commentsFor, setCommentsFor] = useState(null);   // 👈 add
  const [counts, setCounts] = useState({});              // local overrides for comment counts

  // Track which short is visible using IntersectionObserver
  useEffect(() => {
    if (!shorts.length) return;
    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio > 0.6) {
            const id = entry.target.dataset.shortId;
            setActiveId(id);
          }
        });
      },
      { threshold: [0.6], root: containerRef.current }
    );

    containerRef.current?.querySelectorAll('[data-short-id]').forEach(el => obs.observe(el));
    return () => obs.disconnect();
  }, [shorts]);

  // NEW: jump to startId once shorts are present
  useEffect(() => {
    if (!startId || !shorts.length) return;
    const el = containerRef.current?.querySelector(`[data-short-id="${startId}"]`);
    if (el) {
      // 'auto' (no smooth) so it lands instantly; change to 'smooth' if you want animation
      el.scrollIntoView({ behavior: 'auto', block: 'start' });
      setActiveId(startId);
    }
  }, [startId, shorts]);

  

  // Auto-play the active short, pause others
  useEffect(() => {
    Object.entries(videoRefs.current).forEach(([id, v]) => {
      if (!v) return;
      if (id === activeId) {
        v.muted = muted;
        v.play().catch(() => {});
      } else {
        v.pause();
        try { v.currentTime = 0; } catch {}
      }
    });
  }, [activeId, muted]);

  useEffect(() => {
    if (!shorts.length && onRefresh) onRefresh();
  }, [shorts.length]);

  const togglePlay = (id) => {
    const v = videoRefs.current[id];
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  };

  const toggleMute = () => setMuted(m => !m);

  if (!shorts.length) {
    return (
      <div className="flex flex-col items-center justify-center h-[70vh] text-center">
        <Film className="w-12 h-12 text-gray-700 mb-3" />
        <p className="text-gray-400 text-sm">No Shorts yet.</p>
        <p className="text-gray-500 text-xs mt-1">Upload a video and tag it <b>Shorts</b> to appear here.</p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="h-[calc(100vh-64px)] md:h-[calc(100vh-64px)] overflow-y-scroll snap-y snap-mandatory scroll-smooth category-scroll"
      style={{ scrollSnapType: 'y mandatory' }}
    >
      {shorts.map((v) => (
        <div
          key={v.id}
          data-short-id={v.id}
          className="snap-start snap-always h-[calc(100vh-64px)] w-full flex items-center justify-center relative bg-black"
        >
          {/* Video container */}
          <div className="relative h-full w-full max-w-[500px] mx-auto">
            <video
              ref={(el) => { if (el) videoRefs.current[v.id] = el; }}
              src={v.videoUrl}
              poster={v.thumbnailUrl}
              loop
              playsInline
              muted={muted}
              preload="metadata"
              className="w-full h-full object-contain bg-black"
              onClick={() => togglePlay(v.id)}
            />

            {/* Mute button */}
            <button
              onClick={(e) => { e.stopPropagation(); toggleMute(); }}
              className="absolute top-4 right-4 z-20 bg-black/60 hover:bg-black text-white p-2 rounded-full"
              title={muted ? 'Unmute' : 'Mute'}
            >
              {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            </button>

            {/* Right-side action rail */}
            <div className="absolute right-3 bottom-24 flex flex-col items-center gap-4 z-20">
              <button
                onClick={async (e) => {
                  e.stopPropagation();
                  if (liking) return;
                  setLiking(true);
                  await onLike(v.id, v.likedByMe);
                  setLiking(false);
                }}
                className={`flex flex-col items-center gap-1 ${v.likedByMe ? 'text-red-500' : 'text-white'}`}
              >
                <div className={`p-2.5 rounded-full ${v.likedByMe ? 'bg-red-600' : 'bg-black/60'} backdrop-blur`}>
                  <ThumbsUp className="w-5 h-5" />
                </div>
                <span className="text-xs font-semibold">{v._count?.likes || 0}</span>
              </button>

              <button
  onClick={(e) => { e.stopPropagation(); setCommentsFor(v); }}
  className="flex flex-col items-center gap-1 text-white"
>
  <div className="p-2.5 rounded-full bg-black/60 backdrop-blur">
    <MessageSquare className="w-5 h-5" />
  </div>
  <span className="text-xs font-semibold">
    {counts[v.id] ?? v._count?.comments ?? 0}
  </span>
</button>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  navigator.clipboard?.writeText(`${window.location.origin}/?v=${v.id}`);
                  alert('Link copied');
                }}
                className="flex flex-col items-center gap-1 text-white"
              >
                <div className="p-2.5 rounded-full bg-black/60 backdrop-blur">
                  <Search className="w-5 h-5" />
                </div>
                <span className="text-xs font-semibold">Share</span>
              </button>
            </div>

            {/* Bottom-left caption */}
            <div className="absolute left-3 bottom-6 right-20 z-20 text-white">
              <div className="flex items-center gap-2 mb-2">
                <Avatar name={v.user?.name || 'User'} url={v.user?.avatarUrl} size={32} />
                <span className="text-sm font-bold">@{v.user?.name || 'creator'}</span>
              </div>
              <p className="text-sm font-medium line-clamp-2 mb-1">{v.title}</p>
              {v.duration && (
                <p className="text-[11px] text-gray-300">⏱ {v.duration}</p>
              )}
            </div>
          </div>
        </div>
      ))}

      {/* End-of-feed hint */}
      <div className="snap-start h-[200px] flex items-center justify-center text-gray-500 text-sm bg-[#0f0f0f]">
        You've reached the end — swipe up to watch again or open Home.
      </div>

      {commentsFor && (
        <ShortCommentsPanel
          video={commentsFor}
          user={user}
          requireAuth={requireAuth}
          onClose={() => setCommentsFor(null)}
          onCountChange={(id, delta) =>
            setCounts(prev => ({ ...prev, [id]: (prev[id] ?? commentsFor._count?.comments ?? 0) + delta }))
          }
        />
      )}
    </div>
  );
}


  

function ShortCommentsPanel({ video, user, requireAuth, onClose, onCountChange }) {
  const [comments, setComments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [replyText, setReplyText] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);

  // Fetch comments when the panel opens / video changes
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        // Reuse the single-video endpoint — it returns comments already
        const res = await apiFetch(`/videos/${video.id}?meta=1`, { headers: authHeaders() });
        const data = await res.json();
        if (cancelled) return;
        if (res.ok) {
          const tree = buildCommentTree(data.comments || []);
          setComments(tree);
        }
      } catch {}
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [video.id]);

  const postComment = async (e, parentId = null) => {
    e.preventDefault();
    if (!requireAuth('comment')) return;
    const body = parentId ? replyText : text;
    if (!body.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch(`/videos/${video.id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ text: body, parentId })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Comment failed');

      const newComment = {
        ...json,
        user: { id: user.id, name: user.name, avatarUrl: user.avatarUrl },
        replies: []
      };

      setComments(prev => {
        if (!parentId) return [newComment, ...prev];
        const insert = (nodes) => nodes.map(n => {
          if (n.id === parentId) return { ...n, replies: [...(n.replies || []), newComment] };
          if (n.replies?.length) return { ...n, replies: insert(n.replies) };
          return n;
        });
        return insert(prev);
      });

      onCountChange?.(video.id, +1);
      if (parentId) { setReplyText(''); setReplyTo(null); }
      else setText('');
    } catch (e) { /* surface via a toast if you have one */ }
    finally { setBusy(false); }
  };

  const likeComment = async (commentId) => {
    if (!requireAuth('like comments')) return;
    try {
      const res = await apiFetch(`/comments/${commentId}/like`, {
        method: 'POST', headers: authHeaders()
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      const updateTree = (nodes) => nodes.map(n => {
        if (n.id === commentId) {
          return {
            ...n,
            likedByMe: json.liked,
            _count: { ...n._count, likes: (n._count?.likes || 0) + (json.liked ? 1 : -1) }
          };
        }
        if (n.replies?.length) return { ...n, replies: updateTree(n.replies) };
        return n;
      });
      setComments(updateTree);
    } catch {}
  };

  return (
    <>
      {/* backdrop */}
      <div
        className="fixed inset-0 z-[80] bg-black/60"
        onClick={onClose}
      />

      {/* bottom sheet */}
      <div
        className="fixed left-0 right-0 bottom-0 z-[81] bg-[#181818] border-t border-gray-800 rounded-t-2xl max-h-[75vh] flex flex-col sm:max-w-[500px] sm:mx-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-800">
          <span className="text-sm font-bold text-white">
            {video._count?.comments ?? comments.length} comments
          </span>
          <button onClick={onClose} className="text-gray-400 hover:text-white p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto custom-scroll category-scroll px-4 py-3 space-y-4">
          {loading ? (
            <div className="flex items-center gap-2 text-gray-400 text-sm py-6">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading comments...
            </div>
          ) : comments.length === 0 ? (
            <p className="text-gray-500 text-sm py-8 text-center">No comments yet. Be the first!</p>
          ) : (
            comments.map(c => (
              <div key={c.id} className="flex gap-2">
                <Avatar name={c.user?.name || c.author || 'U'} url={c.user?.avatarUrl} size={32} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-gray-400">
                    <span className="font-semibold text-gray-200">@{c.user?.name || c.author}</span>
                    {' · '}
                    {new Date(c.createdAt).toLocaleDateString()}
                  </p>
                  <p className="text-sm text-gray-100 break-words whitespace-pre-wrap">{c.text}</p>

                  <div className="flex items-center gap-3 mt-1.5 text-xs text-gray-500">
                    <button
                      onClick={() => likeComment(c.id)}
                      className={`flex items-center gap-1 hover:text-gray-300 ${c.likedByMe ? 'text-red-500' : ''}`}
                    >
                      <ThumbsUp className="w-3 h-3" /> {c._count?.likes || 0}
                    </button>
                    {user && (
                      <button
                        onClick={() => { setReplyTo(c.id); setReplyText(''); }}
                        className="hover:text-gray-300"
                      >
                        Reply
                      </button>
                    )}
                  </div>

                  {replyTo === c.id && (
                    <form onSubmit={(e) => postComment(e, c.id)} className="flex gap-2 mt-2">
                      <input
                        autoFocus
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        placeholder="Reply..."
                        className="flex-1 min-w-0 bg-[#121212] border border-gray-800 rounded-full px-3 py-1.5 text-xs text-gray-100 focus:outline-none focus:border-red-600"
                      />
                      <button
                        type="submit"
                        disabled={busy || !replyText.trim()}
                        className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white px-3 py-1.5 rounded-full text-xs font-semibold"
                      >
                        Send
                      </button>
                    </form>
                  )}

                  {/* nested replies */}
                  {c.replies?.length > 0 && (
                    <div className="mt-2 pl-3 border-l border-gray-800 space-y-2">
                      {c.replies.map(r => (
                        <div key={r.id} className="flex gap-2">
                          <Avatar name={r.user?.name || r.author || 'U'} url={r.user?.avatarUrl} size={24} />
                          <div className="min-w-0">
                            <p className="text-[11px] text-gray-400">
                              <span className="font-semibold text-gray-200">@{r.user?.name || r.author}</span>
                            </p>
                            <p className="text-xs text-gray-100 break-words whitespace-pre-wrap">{r.text}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* composer */}
        <form
          onSubmit={(e) => postComment(e, null)}
          className="border-t border-gray-800 px-3 py-2.5 flex gap-2 items-center relative"
        >
          <div className="relative flex-1 min-w-0">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={user ? 'Add a comment...' : 'Sign in to comment...'}
              disabled={!user || busy}
              className="w-full bg-[#121212] border border-gray-800 rounded-full px-4 py-2 pr-10 text-sm text-gray-100 focus:outline-none focus:border-red-600"
            />
            <button
              type="button"
              onClick={() => setShowEmoji(s => !s)}
              disabled={!user}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-lg disabled:opacity-40"
              title="Add emoji"
            >
              😊
            </button>
            {showEmoji && (
              <EmojiPicker
                onPick={(emoji) => setText(t => t + emoji)}
                onClose={() => setShowEmoji(false)}
              />
            )}
          </div>
          <button
            type="submit"
            disabled={!user || busy || !text.trim()}
            className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white px-4 py-2 rounded-full text-sm font-semibold flex items-center gap-1"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </>
  );
}

function ShortsRail({ shorts, onOpen, onOpenFeed }) {
  if (!shorts.length) return null;
  return (
    <div className="mb-8">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-red-600 to-amber-500 flex items-center justify-center shadow-lg shadow-red-900/40">
            <PlaySquare className="w-4 h-4 text-white" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white leading-none">Shorts</h3>
            <p className="text-[10px] text-gray-500 mt-0.5">Short clips · swipe to watch</p>
          </div>
        </div>
        <button
          onClick={onOpenFeed}
          className="text-xs font-semibold text-gray-300 hover:text-white bg-[#181818] hover:bg-[#272727] border border-gray-800 rounded-full px-3 py-1.5 transition flex items-center gap-1.5"
        >
          View all <span className="text-red-400 text-sm">→</span>
        </button>
      </div>

      <div className="relative">
        <div className="pointer-events-none absolute left-0 top-0 bottom-2 w-12 bg-gradient-to-r from-[#0f0f0f] to-transparent z-10" />
        <div className="pointer-events-none absolute right-0 top-0 bottom-2 w-12 bg-gradient-to-l from-[#0f0f0f] to-transparent z-10" />

        <div className="flex gap-4 overflow-x-auto pb-3 snap-x category-scroll">
          {shorts.map(v => (
            <ShortsRailCard key={v.id} video={v} onOpen={onOpen} />
          ))}
        </div>
      </div>
    </div>
  );
}

function ShortsRailCard({ video, onOpen }) {
  const videoRef = useRef(null);
  const [hovering, setHovering] = useState(false);
  const [muted, setMuted] = useState(true);

 const handleEnter = () => {
  setHovering(true);
  requestAnimationFrame(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = true;
    setMuted(true);
    try { v.currentTime = 0; } catch {}
    v.play().catch(() => {});
  });
};

const handleLeave = () => {
  setHovering(false);
  const v = videoRef.current;
  if (v) {
    v.pause();
    try { v.currentTime = 0; } catch {}
  }
};

const toggleSound = (e) => {
  e.stopPropagation();
  const v = videoRef.current;
  if (!v) return;
  v.muted = !v.muted;
  setMuted(v.muted);
  if (v.paused) v.play().catch(() => {});
};
  return (
    <div
      onClick={() => onOpen(video.id)}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      className="snap-start shrink-0 w-[150px] sm:w-[180px] cursor-pointer group"
    >
      <div className="relative rounded-2xl overflow-hidden bg-black aspect-[9/16] shadow-lg shorts-glow">
        <img
          src={video.thumbnailUrl}
  alt={video.title}
  loading="lazy"
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${hovering ? 'opacity-0' : 'opacity-100'}`}
        />
        <video
          ref={videoRef}
          src={video.videoUrl}
          poster={video.thumbnailUrl}
          muted={muted}
          loop
          playsInline
          preload="metadata"
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${hovering ? 'opacity-100' : 'opacity-0'}`}
        />

        {/* Bottom gradient */}
        <div className="absolute bottom-0 left-0 right-0 h-24 bg-gradient-to-t from-black via-black/70 to-transparent" />
        {/* Top gradient for badges */}
        <div className="absolute top-0 left-0 right-0 h-14 bg-gradient-to-b from-black/60 to-transparent" />

        {/* Duration badge */}
        <span className="absolute top-2.5 right-2.5 bg-black/70 backdrop-blur text-white text-[10px] font-bold px-2 py-0.5 rounded-md">
          {video.duration}
        </span>

        {/* Like badge */}
        <span className="absolute top-2.5 left-2.5 bg-black/70 backdrop-blur text-white text-[10px] px-2 py-0.5 rounded-md flex items-center gap-1 font-semibold">
          <ThumbsUp className="w-2.5 h-2.5 text-red-400" /> {video._count?.likes || 0}
        </span>

        {/* Mute toggle on hover */}
        {hovering && (
          <button
            onClick={toggleSound}
            className="absolute bottom-16 right-2.5 bg-black/70 hover:bg-black text-white p-1.5 rounded-full z-10 backdrop-blur"
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
        )}

        {/* Title + creator */}
        <div className="absolute bottom-0 left-0 right-0 p-2.5 z-10">
          <p className="text-[11px] font-bold text-white line-clamp-2 leading-tight drop-shadow">{video.title}</p>
          <p className="text-[10px] text-gray-300 mt-1 truncate font-medium">@{video.user?.name || 'creator'}</p>
        </div>
      </div>
    </div>
  );
}

function EmptyState({ icon, title, subtitle, action }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <div className="text-gray-700 mb-4">{icon}</div>
      <p className="text-gray-300 text-base font-semibold mb-1">{title}</p>
      {subtitle && <p className="text-gray-500 text-xs max-w-md mb-4">{subtitle}</p>}
      {action && (
        <button
          onClick={action.onClick}
          className="bg-red-600 hover:bg-red-700 text-white text-sm px-4 py-2 rounded-full font-semibold transition"
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

function highlightText(text, query) {
  if (!query || !text) return text;
  const parts = text.split(new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'));
  return parts.map((p, i) =>
    p.toLowerCase() === query.toLowerCase()
      ? <mark key={i} className="bg-amber-500/30 text-amber-200 rounded px-0.5">{p}</mark>
      : <span key={i}>{p}</span>
  );
}

function TriviaLeaderboard({ rows }) {
  if (!rows || rows.length === 0) {
    return (
      <p className="text-xs text-gray-500 text-center py-2">
        No one has played yet today — be the first!
      </p>
    );
  }
  return (
    <div className="text-left">
      <h3 className="font-bold text-white mb-2 text-sm">Today's leaderboard</h3>
      <div className="space-y-1">
        {rows.slice(0, 10).map(r => (
          <div
            key={r.userId}
            className="flex items-center gap-2 bg-[#121212] border border-gray-800 rounded-lg px-3 py-1.5"
          >
            <span className="text-xs font-bold text-amber-400 w-6">#{r.rank}</span>
            <Avatar name={r.name} url={r.avatarUrl} size={20} />
            <span className="text-xs text-gray-200 flex-1 truncate">@{r.name}</span>
            <span className="text-xs font-semibold text-white">{r.score}/5</span>
            <span className="text-[10px] text-amber-400">+{r.coinsEarned}🪙</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function App() {

  // Automatic access-token refresh every 12 minutes
useEffect(() => {
  const refreshTimer = setInterval(async () => {
    const token = localStorage.getItem('soldout_token');

    if (!token) return;

    const result = await tryRefreshToken();

    if (!result?.token) {
      console.warn('[Auth] Automatic token refresh failed or returned no token.');
    } else {
      console.log('[Auth] Access token refreshed successfully.');
    }
  }, 12 * 60 * 1000);

  return () => clearInterval(refreshTimer);
}, []);

  
  const [page, setPage] = useState('home');
  const [videos, setVideos] = useState([]);
  const [selectedVideo, setSelectedVideo] = useState(null);
  const [theater, setTheater] = useState(false);
  const [autoNext, setAutoNext] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [relatedLimit, setRelatedLimit] = useState(6);
  const [commentText, setCommentText] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const [replyText, setReplyText] = useState('');
  const [triviaAnswer, setTriviaAnswer] = useState({});
  const [triviaResult, setTriviaResult] = useState({});
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [publicProfile, setPublicProfile] = useState(null);
  const [publicProfileLoading, setPublicProfileLoading] = useState(false);

  const [profilePlaylists, setProfilePlaylists] = useState([]);

  
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });

  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [synopsis, setSynopsis] = useState('');
  const [duration, setDuration] = useState('05:00');

  // Optional soundtrack rows added during upload
const [uploadTracks, setUploadTracks] = useState([]);
// Optional trivia added during upload
const [uploadTrivia, setUploadTrivia] = useState({
  question: '',
  options: ['', '', '', ''],
  answerIndex: 0
});
  
  const [videoFile, setVideoFile] = useState(null);
  const [thumbFile, setThumbFile] = useState(null);
const [notifications, setNotifications] = useState([]);
const [unreadCount, setUnreadCount] = useState(0);
const [notifOpen, setNotifOpen] = useState(false);
const [viewedIds, setViewedIds] = useState(() => new Set());

const [followStatus, setFollowStatus] = useState({}); // { [name]: { isFollowing, followersCount, followingCount } }
const [followingFeed, setFollowingFeed] = useState([]);
const [followingFeedLoading, setFollowingFeedLoading] = useState(false);

const [suggestedUsers, setSuggestedUsers] = useState([]);
const [suggestedLoading, setSuggestedLoading] = useState(false);


  const [uploadProgress, setUploadProgress] = useState(0);
    const [probing, setProbing] = useState(false);
    const [autoThumbPreview, setAutoThumbPreview] = useState(null);
    const [myVideos, setMyVideos] = useState([]);
    const [myVideosFilter, setMyVideosFilter] = useState('ALL'); // ALL | PENDING | APPROVED | REJECTED
    const [myVideosSort, setMyVideosSort] = useState('newest'); // newest | oldest | views | likes | title
    const [bulkSelected, setBulkSelected] = useState(() => new Set());
    const [bulkBusy, setBulkBusy] = useState(false);
    const [myVideosLoading, setMyVideosLoading] = useState(false);
    const [editingVideo, setEditingVideo] = useState(null); // { id, title, description, synopsis, categoryIds }  
    const [shorts, setShorts] = useState([]);
    const [shortsLoading, setShortsLoading] = useState(false);
    const [shortsStartId, setShortsStartId] = useState(null);

  const [videosOffset, setVideosOffset] = useState(0);
  const [hasMoreVideos, setHasMoreVideos] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const sentinelRef = useRef(null);
  
  const [newTrivia, setNewTrivia] = useState({ question: '', options: ['', '', '', ''], answerIndex: 0 });
  

  const [newTrack, setNewTrack] = useState({ title: '', artist: '', album: '', year: '', audioUrl: '', coverUrl: '', spotifyUrl: '', youtubeUrl: '' });

  const [categories, setCategories] = useState([]);
  const [activeCategory, setActiveCategory] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [searchTab, setSearchTab] = useState('videos');
  const [sortBy, setSortBy] = useState('random');
  const [selectedCategoryIds, setSelectedCategoryIds] = useState([]);
  const [related, setRelated] = useState([]);
  const [continueWatching, setContinueWatching] = useState([]);
  const [commentSort, setCommentSort] = useState('newest'); // newest | top
  const [editingComment, setEditingComment] = useState(null); // { id, text }


  // Separate loaders: bar (background) vs overlay (only upload/auth)
  const [barLoading, setBarLoading] = useState(0);
  const [blockingLoading, setBlockingLoading] = useState(0);
  const [commentBusy, setCommentBusy] = useState(false);
  const [pageKey, setPageKey] = useState(0);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [likePulse, setLikePulse] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);

  const beginBar = () => setBarLoading(c => c + 1);
  const endBar = () => setBarLoading(c => Math.max(0, c - 1));
  const beginBlocking = () => setBlockingLoading(c => c + 1);
  const endBlocking = () => setBlockingLoading(c => Math.max(0, c - 1));

  const goTo = (p) => { setPage(p); setPageKey(k => k + 1); };

  const [verifyToken, setVerifyToken] = useState(null);
const [resetToken, setResetToken] = useState(null);
const [newPassword, setNewPassword] = useState('');
const [changePw, setChangePw] = useState({ current: '', next: '' });
const [changePwBusy, setChangePwBusy] = useState(false);
const [forgotEmail, setForgotEmail] = useState('');

const [myPlaylists, setMyPlaylists] = useState([]);
const [showPlaylistPicker, setShowPlaylistPicker] = useState(false);
const [newPlaylistName, setNewPlaylistName] = useState('');

const [publicPlaylist, setPublicPlaylist] = useState(null);
const [publicPlaylistLoading, setPublicPlaylistLoading] = useState(false);

const [coins, setCoins] = useState(0);
const [tipAmount, setTipAmount] = useState(5);
const [tipMessage, setTipMessage] = useState('');
const [showTipModal, setShowTipModal] = useState(false);
const [showEmbedModal, setShowEmbedModal] = useState(false);
const [earnings, setEarnings] = useState({ tips: [], total: 0 });

const [pushEnabled, setPushEnabled] = useState(false);

const [creatorAnalytics, setCreatorAnalytics] = useState(null);

// ---------- DAILY TRIVIA GAME ----------
const [triviaGame, setTriviaGame] = useState(null);
const [triviaAnswers, setTriviaAnswers] = useState({});   // { videoId: chosen }
const [triviaGameResult, setTriviaGameResult] = useState(null); // { score, coinsEarned, leaderboard }
const [triviaLeaderboard, setTriviaLeaderboard] = useState([]);
const [triviaLoading, setTriviaLoading] = useState(false);

  
const [creatorAnalyticsLoading, setCreatorAnalyticsLoading] = useState(false);

const [dmList, setDmList] = useState([]);
const [activeConv, setActiveConv] = useState(null);
const [dmText, setDmText] = useState('');

const [posts, setPosts] = useState([]);
const [postsLoading, setPostsLoading] = useState(false);
const [postText, setPostText] = useState('');
const [postFiles, setPostFiles] = useState([]);
const [postBusy, setPostBusy] = useState(false);
const [activePostComments, setActivePostComments] = useState(null); // postId
const [postComments, setPostComments] = useState([]);
const [postCommentText, setPostCommentText] = useState('');
const [postReplyTo, setPostReplyTo] = useState(null);
const [postReplyText, setPostReplyText] = useState('');
const [reactionPickerPost, setReactionPickerPost] = useState(null);
const [showCommentEmoji, setShowCommentEmoji] = useState(false);

const [liveStreams, setLiveStreams] = useState([]);
const [liveForm, setLiveForm] = useState({ title: '' });
const [myLive, setMyLive] = useState(null);

  const [searchSuggestions, setSearchSuggestions] = useState({ videos: [], soundtracks: [], creators: [] });
const [showSuggestions, setShowSuggestions] = useState(false);
const [recentSearches, setRecentSearches] = useState(() => {
  try { return JSON.parse(localStorage.getItem('soldout_recent_searches') || '[]'); }
  catch { return []; }
});
const [searchFilters, setSearchFilters] = useState({
  category: '', dateRange: 'all', durationMin: '', durationMax: '', minViews: '', sort: 'relevance'
});

  const suggestTimer = useRef(null);
const handleSearchInput = (val) => {
  setSearchQuery(val);
  clearTimeout(suggestTimer.current);
  if (!val || val.trim().length < 2) {
    setShowSuggestions(false);
    setSearchSuggestions({ videos: [], soundtracks: [], creators: [] });
    return;
  }
  suggestTimer.current = setTimeout(async () => {
    try {
      const res = await fetch(`${API}/search/suggest?q=${encodeURIComponent(val.trim())}`);
      const data = await res.json();
      setSearchSuggestions(data);
      setShowSuggestions(true);
    } catch {}
  }, 200);
};

const addTrackRow = () =>
  setUploadTracks(prev => [...prev, { title: '', artist: '', album: '', year: '', spotifyUrl: '', youtubeUrl: '' }]);

const updateTrackRow = (i, field, val) =>
  setUploadTracks(prev => prev.map((t, idx) => idx === i ? { ...t, [field]: val } : t));

const removeTrackRow = (i) =>
  setUploadTracks(prev => prev.filter((_, idx) => idx !== i));

  const fetchVideos = async () => {
    beginBar();
    try {
      const res = await fetch(`${API}/videos`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setVideos(await res.json());
      setError('');
    } catch (e) { setError('Could not load videos: ' + e.message); }
    finally { endBar(); }
  };

//   const fetchShorts = async () => {
//   setShortsLoading(true);
//   try {
//     const res = await apiFetch(`/shorts`, { headers: authHeaders() });
//     const data = await res.json();
//     setShorts(Array.isArray(data) ? data : []);
//   } catch (e) { setError('Could not load Shorts: ' + e.message); }
//   finally { setShortsLoading(false); }
// };

const fetchShorts = async (sort = 'random') => {
  setShortsLoading(true);
  try {
    const res = await apiFetch(`/shorts?sort=${sort}`, { headers: authHeaders() });
    const data = await res.json();
    setShorts(Array.isArray(data) ? data : []);
  } catch (e) { setError('Could not load Shorts: ' + e.message); }
  finally { setShortsLoading(false); }
};

  const likeShort = async (id, currentlyLiked) => {
  if (!requireAuth('like videos')) return;
  try {
    const res = await apiFetch(`/videos/${id}/like`, {
      method: 'POST',
      headers: authHeaders()
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setShorts(prev => prev.map(s => s.id === id ? {
      ...s,
      likedByMe: json.liked,
      _count: { ...s._count, likes: (s._count?.likes || 0) + (json.liked ? 1 : -1) }
    } : s));
  } catch (e) { setError(e.message); }
};

  const fetchCategories = async () => {
  try {
    const res = await fetch(`${API}/categories`);
    setCategories(await res.json());
  } catch {}
};

const fetchVideosFiltered = async (cat = activeCategory, sort = sortBy, append = false) => {
  if (!append) beginBar();
  try {
    const params = new URLSearchParams();
    if (cat && cat !== 'all') params.set('category', cat);
    if (sort) params.set('sort', sort);
    params.set('limit', '24');
    if (append) params.set('offset', String(videosOffset));
    const res = await fetch(`${API}/videos?${params.toString()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (append) {
      setVideos(prev => [...prev, ...data]);
      setVideosOffset(o => o + data.length);
      setHasMoreVideos(data.length === 24);
    } else {
      setVideos(data);
      setVideosOffset(data.length);
      setHasMoreVideos(data.length === 24);
    }
  } catch (e) { setError('Could not load videos: ' + e.message); }
  finally { if (!append) endBar(); }
};

  const loadMoreVideos = async () => {
  if (loadingMore || !hasMoreVideos) return;
  setLoadingMore(true);
  await fetchVideosFiltered(activeCategory, sortBy, true);
  setLoadingMore(false);
};

const fetchRelated = async (videoId) => {
  try {
    const res = await fetch(`${API}/videos/${videoId}/related`);
    setRelated(await res.json());
  } catch {}
};

const fetchLiveStreams = async () => {
  try {
    const res = await fetch(`${API}/live`);
    setLiveStreams(await res.json());
  } catch {}
};

const startLive = async (e) => {
  e.preventDefault();
  if (!requireAuth('go live')) return;
  beginBlocking();
  try {
    const res = await apiFetch('/live/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ title: liveForm.title })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setMyLive(data);
    setInfo('Stream created — paste RTMP URL + key into OBS');
  } catch (e) { setError(e.message); }
  finally { endBlocking(); }
};

const goLive = async () => {
  if (!myLive) return;
  await apiFetch(`/live/${myLive.id}/on`, { method: 'POST', headers: authHeaders() });
  setInfo('You are LIVE!');
  fetchLiveStreams();
};

const endLive = async () => {
  if (!myLive) return;
  await apiFetch(`/live/${myLive.id}/off`, { method: 'POST', headers: authHeaders() });
  setMyLive(null);
  setInfo('Stream ended');
  fetchLiveStreams();
};
    
    const fetchMyVideos = async () => {
  if (!user) return;
  setMyVideosLoading(true);
  try {
    const res = await apiFetch(`/me/videos`, { headers: authHeaders() });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setMyVideos(data);
  } catch (e) { setError('Could not load your videos: ' + e.message); }
  finally { setMyVideosLoading(false); }
};

  const resubmitVideo = async (id) => {
  if (!requireAuth('resubmit videos')) return;
  if (!confirm('Resubmit this video for admin review?')) return;
  beginBar();
  try {
    const res = await apiFetch(`/me/videos/${id}/resubmit`, {
      method: 'POST',
      headers: authHeaders()
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    await fetchMyVideos();
    setInfo('Resubmitted! An admin will review it again.');
  } catch (e) { setError('Resubmit failed: ' + e.message); }
  finally { endBar(); }
};

const fetchPublicPlaylist = async (id) => {
  setPublicPlaylistLoading(true);
  try {
    const res = await fetch(`${API}/playlists/public/${id}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setPublicPlaylist(data);
    goTo('public-playlist');
  } catch (e) { setError('Playlist not found: ' + e.message); }
  finally { setPublicPlaylistLoading(false); }
};

const togglePlaylistPublic = async (id) => {
  try {
    const res = await apiFetch(`/me/playlists/${id}/toggle-public`, {
      method: 'POST', headers: authHeaders()
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    await fetchMyPlaylists();
    setInfo(json.isPublic ? 'Playlist is now public' : 'Playlist is now private');
  } catch (e) { setError(e.message); }
};

  const fetchFollowStatus = async (name) => {
  try {
    const res = await apiFetch(`/users/${encodeURIComponent(name)}/follow-status`, { headers: authHeaders() });
    const data = await res.json();
    if (res.ok) setFollowStatus(prev => ({ ...prev, [name]: data }));
  } catch {}
};

const toggleFollow = async (name) => {
  if (!requireAuth('follow creators')) return;
  beginBar();
  try {
    const res = await apiFetch(`/users/${encodeURIComponent(name)}/follow`, {
      method: 'POST',
      headers: authHeaders()
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    await fetchFollowStatus(name);
    if (json.following) setInfo(`You are now following @${name}`);
    else setInfo(`Unfollowed @${name}`);
  } catch (e) { setError(e.message); }
  finally { endBar(); }
};

const fetchFollowingFeed = async () => {
  if (!user) { setFollowingFeed([]); return; }
  setFollowingFeedLoading(true);
  try {
    const res = await apiFetch(`/me/following-feed`, { headers: authHeaders() });
    const data = await res.json();
    setFollowingFeed(Array.isArray(data) ? data : []);
  } catch { setFollowingFeed([]); }
  finally { setFollowingFeedLoading(false); }
};

const fetchDmList = async () => {
  if (!user) return;
  try {
    const res = await apiFetch('/dm/conversations', { headers: authHeaders() });
    setDmList(await res.json());
  } catch {}
};

const openConversation = async (id) => {
  try {
    const res = await apiFetch(`/dm/${id}`, { headers: authHeaders() });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setActiveConv(data);
    await apiFetch(`/dm/${id}/read`, { method: 'POST', headers: authHeaders() });
    fetchDmList();
  } catch (e) { setError(e.message); }
};

const startDmWith = async (name) => {
  try {
    const res = await apiFetch(`/dm/with/${encodeURIComponent(name)}`, {
      method: 'POST', headers: authHeaders()
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    await openConversation(data.id);
    goTo('messages');
  } catch (e) { setError(e.message); }
};

const sendDm = async (e) => {
  e.preventDefault();
  if (!dmText.trim() || !activeConv) return;
  try {
    const res = await apiFetch(`/dm/${activeConv.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ text: dmText })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setDmText('');
    await openConversation(activeConv.id);
    fetchDmList();
  } catch (e) { setError(e.message); }
};

const fetchCreatorAnalytics = async () => {
  if (!user) return;
  setCreatorAnalyticsLoading(true);
  try {
    const res = await apiFetch('/me/analytics', { headers: authHeaders() });
    if (!res.ok) throw new Error('Failed');
    setCreatorAnalytics(await res.json());
  } catch {}
  finally { setCreatorAnalyticsLoading(false); }
};

const deleteBulk = async () => {
  if (!bulkSelected.size) return;
  if (!confirm(`Delete ${bulkSelected.size} videos? This cannot be undone.`)) return;
  setBulkBusy(true);
  try {
    for (const id of bulkSelected) {
      await apiFetch(`/me/videos/${id}`, { method: 'DELETE', headers: authHeaders() });
    }
    setBulkSelected(new Set());
    await fetchMyVideos();
  } catch (e) { setError('Bulk delete failed: ' + e.message); }
  finally { setBulkBusy(false); }
};

const toggleBulk = (id) => {
  setBulkSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
};

const toggleBulkAll = (ids) => {
  setBulkSelected(prev => {
    if (prev.size === ids.length) return new Set();
    return new Set(ids);
  });
};

const fetchContinueWatching = async () => {
  if (!user) { setContinueWatching([]); return; }
  try {
    const res = await apiFetch(`/me/continue-watching`, { headers: authHeaders() });
    const data = await res.json();
    setContinueWatching(Array.isArray(data) ? data : []);
  } catch { setContinueWatching([]); }
};
const fetchNotifications = async () => {
  if (!user) { setNotifications([]); setUnreadCount(0); return; }
  try {
    const res = await apiFetch(`/me/notifications`, { headers: authHeaders() });
    const data = await res.json();
    setNotifications(data.notifications || []);
    setUnreadCount(data.unread || 0);
  } catch {}
};

  const fetchCoins = async () => {
  if (!user) return;
  try {
    const res = await apiFetch(`/me/coins`, { headers: authHeaders() });
    const data = await res.json();
    setCoins(data.coins || 0);
  } catch {}
};

const fetchEarnings = async () => {
  if (!user) return;
  try {
    const res = await apiFetch(`/me/earnings`, { headers: authHeaders() });
    setEarnings(await res.json());
  } catch {}
  };   

  // Convert base64 VAPID key to Uint8Array for subscribe()
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

const registerPush = async () => {
  if (!user) return;

  // 1. Check support FIRST
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    setError('Push notifications are not supported in this browser');
    return;
  }

  // 2. Request permission SYNCHRONOUSLY (no await before this!)
  //    This must be the first thing that happens after the click.
  const permission = await Notification.requestPermission();

  if (permission !== 'granted') {
    setError('Notifications permission denied. Please enable it in your browser settings.');
    return;
  }

  // 3. Only AFTER permission is granted, do the async work
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;

    const keyRes = await fetch(`${API}/push/public-key`);
    const { publicKey } = await keyRes.json();
    if (!publicKey) return setError('Push not configured on server');

    const subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });

    const subJson = subscription.toJSON();
    const res = await apiFetch('/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ endpoint: subJson.endpoint, keys: subJson.keys })
    });
    if (!res.ok) throw new Error('Failed to save subscription');
    setPushEnabled(true);
    setInfo('Push notifications enabled!');
  } catch (e) {
    setError('Could not enable push: ' + e.message);
  }
};

const unregisterPush = async () => {
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) {
      await apiFetch('/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ endpoint: sub.endpoint })
      });
      await sub.unsubscribe();
    }
    setPushEnabled(false);
    setInfo('Push notifications disabled');
  } catch (e) { setError(e.message); }
};
  
const markAllRead = async () => {
  try {
    await apiFetch(`/me/notifications/read-all`, { method: 'POST', headers: authHeaders() });
    setUnreadCount(0);
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
  } catch {}
};

  const uploadAvatar = async (e) => {
  e.preventDefault();
  if (!requireAuth('upload avatar')) return;
  if (!avatarFile) return setError('Please select an image file');
  setAvatarUploading(true);
  try {
    const fd = new FormData();
    fd.append('avatar', avatarFile);
    const res = await apiFetch(`/me/avatar`, {
  method: 'POST',
  headers: authHeaders(),
  body: fd
});
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    // update local user + localStorage
    setUser(json);
    localStorage.setItem('soldout_user', JSON.stringify(json));
    // also update any cached comment avatars? simple: refresh video if on watch
    if (selectedVideo) fetchSingleVideo(selectedVideo.id, { silent: true, noNavigate: true });
    setAvatarFile(null);
    setInfo('Profile picture updated!');
  } catch (e) { setError('Avatar upload failed: ' + e.message); }
  finally { setAvatarUploading(false); }
};

const removeAvatar = async () => {
  if (!requireAuth('remove avatar')) return;
  try {
    const res = await apiFetch(`/me/avatar`, { method: 'DELETE', headers: authHeaders() });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setUser(json);
    localStorage.setItem('soldout_user', JSON.stringify(json));
    setInfo('Profile picture removed.');
  } catch (e) { setError(e.message); }
};


  const fetchPublicProfile = async (name) => {
  setPublicProfileLoading(true);
  try {
    const res = await fetch(`${API}/users/${encodeURIComponent(name)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setPublicProfile(data);
    if (data.user?.name) fetchFollowStatus(data.user.name);

    // Also fetch public playlists
    try {
      const pr = await fetch(`${API}/users/${encodeURIComponent(name)}/playlists`);
      const pls = await pr.json();
      setProfilePlaylists(Array.isArray(pls) ? pls : []);
    } catch { setProfilePlaylists([]); }

    goTo('public-profile');
  } catch (e) { setError('Profile not found: ' + e.message); }
  finally { setPublicProfileLoading(false); }
};

  const fetchSingleVideo = async (id, opts = {}) => {
  beginBar();
  try {
    const headers = { ...authHeaders() };
    if (opts.silent || viewedIds.has(id)) headers['x-viewed'] = '1';
    const res = await fetch(`${API}/videos/${id}`, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const tree = buildCommentTree(data.comments || []);
    let progressSec = 0;
    if (user) {
      try {
        const pr = await fetch(`${API}/history/${id}`, { headers: authHeaders() });
        const pj = await pr.json();
        progressSec = pj.progressSec || 0;
      } catch {}
    }
    setSelectedVideo({ ...data, comments: tree, progressSec });
if (data.user?.name) fetchFollowStatus(data.user.name);
setViewedIds(prev => new Set(prev).add(id));
    fetchRelated(id);
    if (!opts.noNavigate) goTo('watch');
    setError('');
  } catch (e) { setError('Could not load video: ' + e.message); }
  finally { endBar(); }
};

const openShort = async (id) => {
  // ensure the feed is loaded before navigating
  if (!shorts.length) await fetchShorts();
  setShortsStartId(id);
  goTo('shorts');
};

  useEffect(() => {

  // Handle Google OAuth redirect: /auth/success?token=...&user=...
if (window.location.pathname === '/auth/success') {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token');
  const refreshToken = params.get('refreshToken');
  const userStr = params.get('user');
  const err = params.get('error');

  if (err) {
    setError('Google sign-in failed. Please try again.');
    window.history.replaceState({}, '', '/');
    return;
  }

  if (token && userStr) {
    try {
      const parsedUser = JSON.parse(decodeURIComponent(userStr));
      localStorage.setItem('soldout_token', token);
      if (refreshToken) localStorage.setItem('soldout_refresh', refreshToken);
      localStorage.setItem('soldout_user', JSON.stringify(parsedUser));
      setUser(parsedUser);
      window.history.replaceState({}, '', '/');
      goTo('home');
    } catch (e) {
      setError('Google sign-in failed: ' + e.message);
    }
  }
} 

// Handle public profile URL: /u/username
if (window.location.pathname.startsWith('/u/')) {
  const username = decodeURIComponent(window.location.pathname.slice(3));
  fetchPublicProfile(username);
  return;
}

 // Handle public playlist URL: /playlist/:id
  if (window.location.pathname.startsWith('/playlist/')) {
    const plId = decodeURIComponent(window.location.pathname.slice(10));
    fetchPublicPlaylist(plId);
    return;
  }

  // Handle shared video link: ?v=<videoId>
const sharedV = new URLSearchParams(window.location.search).get('v');
if (sharedV) {
  fetchSingleVideo(sharedV);
  return;
}
    
    fetchCategories();
    fetchVideosFiltered('all', 'random');
    fetchShorts();
    fetchCoins();
    
  const savedUser = localStorage.getItem('soldout_user');
  if (savedUser) {
    const parsed = JSON.parse(savedUser);
    setUser(parsed);
    // fetch continue watching once user is restored
    apiFetch(`/me/continue-watching`, { headers: authHeaders() })
  .then(r => r.json()).then(d => setContinueWatching(Array.isArray(d) ? d : []))
  .catch(() => {});
apiFetch(`/me/notifications`, { headers: authHeaders() })
  .then(r => r.json())
  .then(d => { setNotifications(d.notifications || []); setUnreadCount(d.unread || 0); })
  .catch(() => {});

   // Validate the session — if refresh also fails, clear it
  apiFetch(`/me/coins`, { headers: authHeaders() })
    .then(r => {
      if (r.status === 401) {
        localStorage.removeItem('soldout_token');
        localStorage.removeItem('soldout_refresh');
        localStorage.removeItem('soldout_user');
        setUser(null);
      }
    })
    .catch(() => {});

  }

  //   // Proactive token refresh every 12 minutes
  // const refreshTimer = setInterval(() => {
  //   if (localStorage.getItem('soldout_token')) {
  //     tryRefreshToken();
  //   }
  // }, 12 * 60 * 1000);

  // return () => clearInterval(refreshTimer);

  // Check push subscription
if ('serviceWorker' in navigator && 'PushManager' in window && savedUser) {
  navigator.serviceWorker.getRegistration('/sw.js').then(async (reg) => {
    const sub = await reg?.pushManager?.getSubscription();
    setPushEnabled(!!sub);
  }).catch(() => {});
}
}, []);

  

  useEffect(() => {
  const params = new URLSearchParams(window.location.search);
  if (params.get('token')) {
    if (window.location.pathname.includes('verify-email')) {
      setVerifyToken(params.get('token'));
      goTo('verify-email');
    } else if (window.location.pathname.includes('reset-password')) {
      setResetToken(params.get('token'));
      goTo('reset-password');
    }
  }
}, []);

useEffect(() => {
  if (page !== 'shorts') setShortsStartId(null);
}, [page]);

useEffect(() => {
  if (page !== 'home' || activeCategory === 'following') return;
  const el = sentinelRef.current;
  if (!el) return;
  const obs = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) loadMoreVideos();
  }, { rootMargin: '300px' });
  obs.observe(el);
  return () => obs.disconnect();
}, [page, activeCategory, loadingMore, hasMoreVideos]);

  // Keyboard shortcuts for the watch page
useEffect(() => {
  if (page !== 'watch') return;
  const handler = (e) => {
    // Ignore when typing in inputs
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;

    const v = document.querySelector('video[data-watch-player="1"]');
    if (!v) return;

    if (e.code === 'Space') { e.preventDefault(); v.paused ? v.play() : v.pause(); }
    else if (e.key === 'f' || e.key === 'F') {
      const wrap = v.parentElement;
      if (!document.fullscreenElement && wrap?.requestFullscreen) wrap.requestFullscreen().catch(() => {});
      else if (document.exitFullscreen) document.exitFullscreen();
    } else if (e.key === 'm' || e.key === 'M') { v.muted = !v.muted; }
    else if (e.key === 'ArrowRight') { v.currentTime = Math.min((v.currentTime || 0) + 5, v.duration || 0); }
    else if (e.key === 'ArrowLeft') { v.currentTime = Math.max((v.currentTime || 0) - 5, 0); }
    else if (e.key === 't' || e.key === 'T') { setTheater(t => !t); }
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}, [page]);

    useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 400);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
  if (activeConv) {
    const el = document.getElementById('dm-messages');
    if (el) el.scrollTop = el.scrollHeight;
  }
}, [activeConv]);

  const saveProgress = async (videoId, progressSec, durationSec = 0) => {
  if (!user) return null;
  try {
    const res = await apiFetch(`/history/${videoId}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...authHeaders() },
  body: JSON.stringify({ progressSec, durationSec })
    });
    
    const json = await res.json();
    if (json?.removed) {
      setContinueWatching(prev => prev.filter(x => x.id !== videoId));
    }
    return json;
  } catch { return null; }
};

  const handleAutoNext = () => {
  if (!autoNext) return;
  const list = related.length ? related : videos.filter(v => v.id !== selectedVideo.id);
  if (!list.length) return;
  fetchSingleVideo(list[0].id);
};

const shareVideo = async (platform) => {
  const url = `${window.location.origin}/?v=${selectedVideo.id}`;
  const text = `Watch "${selectedVideo.title}" on Soldout.com`;
  if (platform === 'copy') {
    try { await navigator.clipboard.writeText(url); setInfo('Link copied to clipboard'); }
    catch { setError('Could not copy link'); }
    return;
  }
  const encoded = encodeURIComponent(url);
  const encodedText = encodeURIComponent(text);
  let target = '';
  if (platform === 'whatsapp') target = `https://wa.me/?text=${encodedText}%20${encoded}`;
  else if (platform === 'x') target = `https://twitter.com/intent/tweet?text=${encodedText}&url=${encoded}`;
  else if (platform === 'facebook') target = `https://www.facebook.com/sharer/sharer.php?u=${encoded}`;
  if (target) window.open(target, '_blank');
};

  const submitAuth = async (e) => {
  e.preventDefault(); setError(''); beginBlocking();
  try {
    const endpoint = authMode === 'login' ? '/auth/login' : '/auth/register';
    const body = authMode === 'login' ? { email: authForm.email, password: authForm.password } : authForm;
    const res = await fetch(`${API}${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Auth failed');
    localStorage.setItem('soldout_token', data.token);
    if (data.refreshToken) localStorage.setItem('soldout_refresh', data.refreshToken);
    localStorage.setItem('soldout_user', JSON.stringify(data.user));
    setUser(data.user);
    apiFetch(`/me/coins`, { headers: authHeaders() }).then(r => r.json()).then(d => setCoins(d.coins || 0)).catch(() => {});
    apiFetch(`/me/continue-watching`, { headers: { Authorization: `Bearer ${data.token}` } })
  .then(r => r.json()).then(d => setContinueWatching(Array.isArray(d) ? d : []))
  .catch(() => {});
    goTo('home');
    setAuthForm({ name: '', email: '', password: '' });
  } catch (e) { setError(e.message); }
  finally { endBlocking(); }
};


const verifyEmailNow = async () => {
  beginBlocking();
  try {
    const res = await fetch(`${API}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: verifyToken })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setInfo('Email verified!');
    if (user) setUser({ ...user, emailVerified: true });
    goTo('home');
  } catch (e) { setError(e.message); }
  finally { endBlocking(); }
};

const sendForgot = async (e) => {
  e.preventDefault();
  beginBlocking();
  try {
    const res = await fetch(`${API}/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: forgotEmail })
    });
    if (!res.ok) throw new Error('Failed');
    setInfo('If that email exists, a reset link has been sent.');
    setForgotEmail('');
  } catch (e) { setError(e.message); }
  finally { endBlocking(); }
};

const resetPasswordNow = async (e) => {
  e.preventDefault();
  beginBlocking();
  try {
    const res = await fetch(`${API}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: resetToken, password: newPassword })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setInfo('Password reset! You can now log in.');
    setNewPassword('');
    goTo('auth');
  } catch (e) { setError(e.message); }
  finally { endBlocking(); }
};

const changePasswordNow = async (e) => {
  e.preventDefault();
  setChangePwBusy(true);
  try {
    const res = await apiFetch(`/me/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ currentPassword: changePw.current, newPassword: changePw.next })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setInfo('Password updated!');
    setChangePw({ current: '', next: '' });
  } catch (e) { setError(e.message); }
  finally { setChangePwBusy(false); }
};

const resendVerify = async () => {
  beginBlocking();
  try {
    const res = await apiFetch(`/auth/resend-verification`, {
      method: 'POST',
      headers: authHeaders()
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setInfo('Verification email sent!');
  } catch (e) { setError(e.message); }
  finally { endBlocking(); }
};

const logout = async () => {
  try {
    await fetch(`${API}/auth/logout`, { method: 'POST', credentials: 'include' });
  } catch {}
  localStorage.removeItem('soldout_token');
  localStorage.removeItem('soldout_refresh');
  localStorage.removeItem('soldout_user');
  setUser(null);
  goTo('home');
  setContinueWatching([]);
  setNotifications([]); setUnreadCount(0); setNotifOpen(false);
};

const requireAuth = (action) => {
  if (!user) { setError('You need to sign in to ' + action); goTo('auth'); return false; }
  return true;
};

const runSearch = async (q, opts = {}) => {
  const term = (q || '').trim();
  if (!term) return;
  beginBar();
  try {
    const params = new URLSearchParams({ q: term });
    const f = { ...searchFilters, ...(opts.filters || {}) };
    if (f.category) params.set('category', f.category);
    if (f.dateRange && f.dateRange !== 'all') params.set('dateRange', f.dateRange);
    if (f.durationMin) params.set('durationMin', f.durationMin);
    if (f.durationMax) params.set('durationMax', f.durationMax);
    if (f.minViews) params.set('minViews', f.minViews);
    if (f.sort) params.set('sort', f.sort);

    const res = await fetch(`${API}/search?${params.toString()}`);
    const data = await res.json();
    setSearchResults(data);
    setSearchQuery(term);
    setSearchTab('videos');
    setShowSuggestions(false);

    // Save to recent searches
    const next = [term, ...recentSearches.filter(x => x !== term)].slice(0, 5);
    setRecentSearches(next);
    try { localStorage.setItem('soldout_recent_searches', JSON.stringify(next)); } catch {}

    // Update URL query
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('q', term);
      window.history.replaceState({}, '', url.pathname + '?' + url.searchParams.toString());
    } catch {}

    goTo('search');
  } catch (e) { setError(e.message); }
  finally { endBar(); }
};

// Auto-load search if ?q= is in URL
const urlQ = new URLSearchParams(window.location.search).get('q');
if (urlQ) {
  setTimeout(() => runSearch(urlQ), 100);
}

const selectCategory = (slug) => {
  setActiveCategory(slug);
  fetchVideosFiltered(slug, sortBy);
};

  const handleUpload = async (e) => {
  e.preventDefault();
  await tryRefreshToken();
  if (!requireAuth('upload videos')) return;
  if (!videoFile) return setError('Please choose a video file');

  const formData = new FormData();
  formData.append('title', title);
  formData.append('description', desc);
  formData.append('synopsis', synopsis);
  formData.append('duration', duration);
  formData.append('video', videoFile);
  formData.append('categoryIds', JSON.stringify(selectedCategoryIds));
  if (thumbFile) formData.append('thumbnail', thumbFile);

  setUploadProgress(0);
  beginBlocking();
  setError('');

  try {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API}/videos/upload`);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    const json = await new Promise((resolve, reject) => {
      xhr.onload = () => {
        try { resolve(JSON.parse(xhr.responseText)); }
        catch { reject(new Error('Invalid server response')); }
      };
      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.send(formData);
    });

    if (xhr.status >= 200 && xhr.status < 300) {
      const newVideoId = json.video?.id;

      // Optional: attach soundtracks
      if (newVideoId && uploadTracks.length > 0) {
        for (const t of uploadTracks) {
          if (!t.title.trim() || !t.artist.trim()) continue;
          try {
            await apiFetch(`/videos/${newVideoId}/soundtracks`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...authHeaders() },
              body: JSON.stringify({
                title: t.title.trim(),
                artist: t.artist.trim(),
                album: t.album?.trim() || null,
                year: t.year ? Number(t.year) : null,
                spotifyUrl: t.spotifyUrl?.trim() || null,
                youtubeUrl: t.youtubeUrl?.trim() || null
              })
            });
          } catch {}
        }
      }

      // Optional: attach trivia
      if (
        newVideoId &&
        uploadTrivia.question.trim() &&
        uploadTrivia.options.filter(o => o.trim()).length >= 2
      ) {
        try {
          await apiFetch(`/videos/${newVideoId}/trivia`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify({
              question: uploadTrivia.question.trim(),
              options: uploadTrivia.options.map(o => o.trim()).filter(Boolean),
              answerIndex: uploadTrivia.answerIndex
            })
          });
        } catch {}
      }

      setInfo('Upload complete! Pending admin review.');
      setTitle(''); setDesc(''); setSynopsis(''); setDuration('05:00');
      setVideoFile(null); setThumbFile(null); setAutoThumbPreview(null);
      setSelectedCategoryIds([]);
      setUploadProgress(0);

      // Reset optional sections
      setUploadTracks([]);
      setUploadTrivia({ question: '', options: ['', '', '', ''], answerIndex: 0 });

      await fetchVideosFiltered(activeCategory, sortBy);
      goTo('home');
    } else {
      throw new Error(json.error || 'Upload failed');
    }
  } catch (err) {
    setError('Upload failed: ' + err.message);
  } finally {
    endBlocking();
  }
};

const fetchMyPlaylists = async () => {
  if (!user) return;
  try {
    const res = await apiFetch(`/me/playlists`, { headers: authHeaders() });
    const data = await res.json();
    setMyPlaylists(Array.isArray(data) ? data : []);
  } catch {}
};

  const fetchPosts = async () => {
  setPostsLoading(true);
  try {
    const res = await apiFetch('/posts', { headers: authHeaders() });
    setPosts(await res.json());
  } catch {}
  finally { setPostsLoading(false); }
};

const createPost = async (e) => {
  e.preventDefault();
  if (!requireAuth('post')) return;
  if (!postText.trim() && postFiles.length === 0) return setError('Write something or attach a file');
  setPostBusy(true);
  try {
    const fd = new FormData();
    fd.append('text', postText);
    postFiles.forEach(f => fd.append('files', f));
    const res = await apiFetch('/posts', {
      method: 'POST', headers: authHeaders(), body: fd
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setPostText(''); setPostFiles([]);
    await fetchPosts();
  } catch (e) { setError(e.message); }
  finally { setPostBusy(false); }
};

const reactToPost = async (postId, emoji) => {
  if (!requireAuth('react')) return;
  try {
    const res = await apiFetch(`/posts/${postId}/react`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ emoji })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    // Refresh that post
    await fetchPosts();
    setReactionPickerPost(null);
  } catch (e) { setError(e.message); }
};

const fetchPostComments = async (postId) => {
  try {
    const res = await apiFetch(`/posts/${postId}/comments`, { headers: authHeaders() });
    const flat = await res.json();
    setPostComments(flat);
    setActivePostComments(postId);
  } catch {}
};

  const fetchSuggestedUsers = async () => {
  setSuggestedLoading(true);
  try {
    const res = await apiFetch('/users/suggestions', { headers: authHeaders() });
    const data = await res.json();
    setSuggestedUsers(Array.isArray(data) ? data : []);
  } catch {}
  finally { setSuggestedLoading(false); }
};

const fetchDailyTrivia = async () => {
  if (!user) return;
  setTriviaLoading(true);
  try {
    const res = await apiFetch('/trivia-game/daily', { headers: authHeaders() });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    setTriviaGame(data);
    setTriviaAnswers({});
    setTriviaGameResult(
      data.alreadyPlayed
        ? { score: data.score, coinsEarned: data.coinsEarned || 0, leaderboard: data.leaderboard || [] }
        : null
    );
    setTriviaLeaderboard(data.leaderboard || []);
  } catch (e) {
    setError('Could not load trivia: ' + e.message);
  } finally {
    setTriviaLoading(false);
  }
};

const submitTriviaGame = async () => {
  if (!triviaGame?.questions?.length) return;
  if (Object.keys(triviaAnswers).length < triviaGame.questions.length) {
    setError('Answer all 5 questions first');
    return;
  }
  beginBlocking();
  try {
    const answers = triviaGame.questions.map(q => ({
      videoId: q.videoId,
      type: q.type,
      chosen: triviaAnswers[q.videoId]
    }));
    const res = await apiFetch('/trivia-game/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ answers })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setTriviaGameResult(json);
    setTriviaLeaderboard(json.leaderboard || []);
    fetchCoins();   // refresh coin balance
  } catch (e) {
    setError(e.message);
  } finally {
    endBlocking();
  }
};

const addPostComment = async (e, parentId = null) => {
  e.preventDefault();
  if (!requireAuth('comment')) return;
  const text = parentId ? postReplyText : postCommentText;
  if (!text.trim()) return;
  try {
    const res = await apiFetch(`/posts/${activePostComments}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ text, parentId })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    if (parentId) { setPostReplyText(''); setPostReplyTo(null); }
    else setPostCommentText('');
    fetchPostComments(activePostComments);
  } catch (e) { setError(e.message); }
};

const toggleWatchLater = async () => {
  if (!requireAuth('save to Watch Later')) return;
  beginBar();
  try {
    const res = await apiFetch(`/videos/${selectedVideo.id}/watch-later`, {
      method: 'POST', headers: authHeaders()
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setSelectedVideo(prev => ({ ...prev, inWatchLater: json.added }));
    setInfo(json.added ? 'Added to Watch Later' : 'Removed from Watch Later');
  } catch (e) { setError(e.message); }
  finally { endBar(); }
};
  
const sendTip = async () => {
  if (!selectedVideo?.user?.id) return;
  if (tipAmount < 1) return setError('Minimum tip is 1 coin');
  if (coins < tipAmount) return setError('Not enough coins');
  beginBlocking();
  try {
    const res = await apiFetch(`/tips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        receiverId: selectedVideo.user.id,
        amount: tipAmount,
        videoId: selectedVideo.id,
        message: tipMessage
      })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setInfo(`Tipped ${tipAmount} coins to @${selectedVideo.user.name}`);
    setTipMessage('');
    setShowTipModal(false);
    fetchCoins();
  } catch (e) { setError(e.message); }
  finally { endBlocking(); }
};

const addToPlaylist = async (playlistId) => {
  try {
    const res = await apiFetch(`/playlists/${playlistId}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ videoId: selectedVideo.id })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setInfo('Added to playlist');
    setShowPlaylistPicker(false);
  } catch (e) { setError(e.message); }
};

const createPlaylist = async (e) => {
  e.preventDefault();
  if (!newPlaylistName.trim()) return;
  try {
    const res = await apiFetch(`/me/playlists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ name: newPlaylistName })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setNewPlaylistName('');
    await fetchMyPlaylists();
  } catch (e) { setError(e.message); }
};

  // ---------- COMMENTS (local update, no page reset) ----------
  const postComment = async (e, parentId = null) => {
    e.preventDefault();
    if (!requireAuth('comment')) return;
    const text = parentId ? replyText : commentText;
    if (!text.trim()) return;

    setCommentBusy(true);
    try {
      const res = await apiFetch(`/videos/${selectedVideo.id}/comments`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...authHeaders() },
  body: JSON.stringify({ text, parentId })
});
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Comment failed');

      // Append locally to tree without refetching video
      setSelectedVideo(prev => {
        if (!prev) return prev;
        const newComment = { ...json, user: { id: user.id, name: user.name, avatarUrl: user.avatarUrl }, replies: [] };
        let comments = [...prev.comments];

        if (!parentId) {
          comments = [newComment, ...comments];
        } else {
          const insert = (nodes) => {
            return nodes.map(n => {
              if (n.id === parentId) return { ...n, replies: [...(n.replies || []), newComment] };
              if (n.replies?.length) return { ...n, replies: insert(n.replies) };
              return n;
            });
          };
          comments = insert(comments);
        }
        return {
          ...prev,
          comments,
          _count: { ...prev._count, comments: (prev._count?.comments || 0) + 1 }
        };
      });

      if (parentId) { setReplyText(''); setReplyTo(null); }
      else setCommentText('');
    } catch (e) { setError('Comment failed: ' + e.message); }
    finally { setCommentBusy(false); }
  };

  const likeComment = async (commentId) => {
  if (!requireAuth('like comments')) return;
  try {
    const res = await apiFetch(`/comments/${commentId}/like`, {
  method: 'POST',
  headers: authHeaders()
});
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);

    // local tree update
    const updateTree = (nodes) => nodes.map(n => {
      if (n.id === commentId) {
        return {
          ...n,
          likedByMe: json.liked,
          _count: { ...n._count, likes: (n._count?.likes || 0) + (json.liked ? 1 : -1) }
        };
      }
      if (n.replies?.length) return { ...n, replies: updateTree(n.replies) };
      return n;
    });
    setSelectedVideo(prev => ({ ...prev, comments: updateTree(prev.comments) }));
  } catch (e) { setError(e.message); }
};

const deleteComment = async (commentId) => {
  if (!requireAuth('delete comments')) return;
  if (!confirm('Delete this comment?')) return;
  try {
    const res = await apiFetch(`/comments/${commentId}`, {
  method: 'DELETE',
  headers: authHeaders()
});
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);

    const removeFromTree = (nodes) => nodes
      .filter(n => n.id !== commentId)
      .map(n => ({ ...n, replies: n.replies ? removeFromTree(n.replies) : [] }));

    setSelectedVideo(prev => {
      const newComments = removeFromTree(prev.comments);
      return {
        ...prev,
        comments: newComments,
        _count: { ...prev._count, comments: Math.max(0, (prev._count?.comments || 1) - 1) }
      };
    });
  } catch (e) { setError(e.message); }
};

const saveEditComment = async (commentId, text) => {
  if (!text.trim()) return;
  try {
    const res = await apiFetch(`/comments/${commentId}`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json', ...authHeaders() },
  body: JSON.stringify({ text })
});
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);

    const updateTree = (nodes) => nodes.map(n => {
      if (n.id === commentId) return { ...n, text: json.text };
      if (n.replies?.length) return { ...n, replies: updateTree(n.replies) };
      return n;
    });
    setSelectedVideo(prev => ({ ...prev, comments: updateTree(prev.comments) }));
    setEditingComment(null);
  } catch (e) { setError(e.message); }
};

const sortedComments = (list) => {
  const clone = [...(list || [])];
  if (commentSort === 'top') {
    clone.sort((a, b) => (b._count?.likes || 0) - (a._count?.likes || 0));
  }
  return clone;
};

  const toggleLike = async () => {
  if (!requireAuth('like videos')) return;
  beginBar();
  try {
    const res = await apiFetch(`/videos/${selectedVideo.id}/like`, { method: 'POST', headers: authHeaders() });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    setSelectedVideo(prev => ({
      ...prev,
      likedByMe: json.liked,
      _count: { ...prev._count, likes: (prev._count?.likes || 0) + (json.liked ? 1 : -1) }
    }));
    setLikePulse(true);
    setTimeout(() => setLikePulse(false), 400);
  } catch (e) { setError(e.message); }
  finally { endBar(); }
};

  const voteTrivia = async (triviaId, idx) => {
  if (!requireAuth('vote on trivia')) return;
  beginBar();
  try {
    const res = await apiFetch(`/trivia/${triviaId}/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ choice: idx })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
        setTriviaResult(prev => ({ ...prev, [triviaId]: { choice: idx, correct: json.correct } }));
  } catch (e) { setError(e.message); }
  finally { endBar(); }
};

  const submitTrivia = async (e) => {
    e.preventDefault();
    if (!requireAuth('add trivia')) return;
    beginBar();
    try {
      const options = newTrivia.options.filter(o => o.trim());
      const res = await apiFetch(`/videos/${selectedVideo.id}/trivia`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...authHeaders() },
  body: JSON.stringify({ question: newTrivia.question, options, answerIndex: newTrivia.answerIndex })
});
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setNewTrivia({ question: '', options: ['', '', '', ''], answerIndex: 0 });
      // append locally
      setSelectedVideo(prev => ({ ...prev, trivia: [...prev.trivia, json] }));
    } catch (e) { setError(e.message); }
    finally { endBar(); }
  };

  const addSoundtrack = async (e) => {
    e.preventDefault();
    if (!requireAuth('add soundtracks')) return;
    beginBar();
    try {
      const res = await apiFetch(`/videos/${selectedVideo.id}/soundtracks`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...authHeaders() },
  body: JSON.stringify(newTrack)
});
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setNewTrack({ title: '', artist: '', album: '', year: '', audioUrl: '', coverUrl: '', spotifyUrl: '', youtubeUrl: '' });
      // append locally
      setSelectedVideo(prev => ({
        ...prev,
        soundtracks: [...(prev.soundtracks || []), json],
        _count: { ...prev._count, soundtracks: (prev._count?.soundtracks || 0) + 1 }
      }));
    } catch (e) { setError('Add soundtrack failed: ' + e.message); }
    finally { endBar(); }
  };

  const removeSoundtrack = async (id) => {
    if (!requireAuth('delete soundtracks')) return;
    beginBar();
    try {
      const res = await apiFetch(`/soundtracks/${id}`, { method: 'DELETE', headers: authHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setSelectedVideo(prev => ({
        ...prev,
        soundtracks: (prev.soundtracks || []).filter(t => t.id !== id),
        _count: { ...prev._count, soundtracks: Math.max(0, (prev._count?.soundtracks || 1) - 1) }
      }));
    } catch (e) { setError('Delete soundtrack failed: ' + e.message); }
    finally { endBar(); }
  };

  const barActive = barLoading > 0;
  const blockingActive = blockingLoading > 0;

  return (
    <div className="min-h-screen bg-[#0f0f0f] text-gray-100 font-sans">
      <TopProgress active={barActive} />

      {blockingActive && (
  <div className="fixed bottom-4 right-4 z-[90] pointer-events-none">
    <div className="bg-[#181818] border border-gray-800 rounded-xl px-4 py-2.5 flex items-center gap-2 shadow-xl animate-pop">
      <Loader2 className="w-4 h-4 text-red-500 animate-spin" />
      <span className="text-xs text-gray-200">Processing...</span>
    </div>
  </div>
)}

      <header className="sticky top-0 z-50 bg-[#181818] border-b border-gray-800 px-2 sm:px-4 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-4">
          <Menu
  onClick={() => setMobileNavOpen(true)}
  className="w-6 h-6 cursor-pointer text-gray-300 md:hidden"
/>
          <div onClick={() => goTo('home')}><SoldoutLogo /></div>
  </div>
        <div className="hidden md:flex items-center w-1/3 max-w-xl relative">
  <div className="flex w-full group">
    <input
      value={searchQuery}
      onChange={(e) => handleSearchInput(e.target.value)}
      onFocus={() => { if (searchQuery.trim().length >= 2) setShowSuggestions(true); }}
      onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
      onKeyDown={(e) => { if (e.key === 'Enter') { runSearch(searchQuery); } }}
      placeholder="Search videos, soundtracks, creators..."
      className="w-full bg-[#121212] border border-gray-800 rounded-l-full px-5 py-2 text-sm text-gray-200 placeholder-gray-500 focus:outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/30 transition"
    />
    <button
      onClick={() => runSearch(searchQuery)}
      className="bg-[#1a1a1a] border border-l-0 border-gray-800 rounded-r-full px-5 py-2 text-gray-300 hover:bg-red-600 hover:border-red-600 hover:text-white transition"
    >
      <Search className="w-4 h-4" />
    </button>
  </div>

  {/* Suggestions dropdown */}
  {showSuggestions && (
    <div className="absolute top-full left-0 right-0 mt-1 bg-[#181818] border border-gray-800 rounded-xl shadow-2xl max-h-[400px] overflow-y-auto custom-scroll category-scroll z-50">
      {searchSuggestions.videos.length > 0 && (
        <div className="p-2">
          <p className="text-[10px] uppercase text-gray-500 px-2 py-1">Videos</p>
          {searchSuggestions.videos.map(v => (
            <button
              key={v.id}
              onMouseDown={(e) => { e.preventDefault(); fetchSingleVideo(v.id); setShowSuggestions(false); }}
              className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-[#272727] rounded text-left"
            >
              <img src={v.thumbnailUrl} alt="" className="w-10 h-7 object-cover rounded" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-gray-100 truncate">{v.title}</p>
                <p className="text-[10px] text-gray-500">{formatViews(v.views)} views</p>
              </div>
            </button>
          ))}
        </div>
      )}

      {searchSuggestions.soundtracks.length > 0 && (
        <div className="p-2 border-t border-gray-800">
          <p className="text-[10px] uppercase text-gray-500 px-2 py-1">Soundtracks</p>
          {searchSuggestions.soundtracks.map(s => (
            <button
              key={s.id}
              onMouseDown={(e) => { e.preventDefault(); fetchSingleVideo(s.videoId); setShowSuggestions(false); }}
              className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-[#272727] rounded text-left"
            >
              <Music className="w-4 h-4 text-purple-400" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-gray-100 truncate">{s.title}</p>
                <p className="text-[10px] text-gray-500 truncate">{s.artist}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      {searchSuggestions.creators.length > 0 && (
        <div className="p-2 border-t border-gray-800">
          <p className="text-[10px] uppercase text-gray-500 px-2 py-1">Creators</p>
          {searchSuggestions.creators.map(c => (
            <button
              key={c.id}
              onMouseDown={(e) => { e.preventDefault(); fetchPublicProfile(c.name); setShowSuggestions(false); }}
              className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-[#272727] rounded text-left"
            >
              <Avatar name={c.name} url={c.avatarUrl} size={24} />
              <p className="text-xs font-medium text-gray-100 truncate">{c.name}</p>
            </button>
          ))}
        </div>
      )}

      {searchSuggestions.videos.length === 0 &&
        searchSuggestions.soundtracks.length === 0 &&
        searchSuggestions.creators.length === 0 && (
          <p className="text-xs text-gray-500 p-3">No suggestions</p>
        )}
    </div>
  )}
</div>
        <div className="flex items-center gap-2">
  {user && (
    <div className="relative">
      <button
        onClick={() => {
          setNotifOpen(o => !o);
          if (!notifOpen) fetchNotifications();
        }}
        className="relative p-2 rounded-full bg-[#272727] hover:bg-gray-700 text-gray-200 transition"
        title="Notifications"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 bg-red-600 text-white text-[10px] font-bold rounded-full px-1.5 py-0.5 min-w-[16px] text-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {notifOpen && (
  <div className="fixed sm:absolute left-2 right-2 sm:left-auto sm:right-0 top-16 sm:top-full sm:mt-2 sm:w-80 sm:max-w-[360px] bg-[#181818] border border-gray-800 rounded-xl shadow-xl z-[70] max-h-[70vh] sm:max-h-[400px] overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-gray-800">
            <span className="text-sm font-bold text-white">Notifications</span>
            <button onClick={markAllRead} className="text-xs text-red-400 hover:text-red-300">Mark all read</button>
          </div>
          <div className="max-h-[340px] overflow-y-auto custom-scroll category-scroll">
            {notifications.filter(n => !n.read).length === 0 ? (
  <p className="text-xs text-gray-400 p-3">No new notifications.</p>
) : notifications.filter(n => !n.read).map(n => (
              <div
                key={n.id}
                onClick={async () => {
                  if (!n.read) {
                    await apiFetch(`/me/notifications/${n.id}/read`, { method: 'POST', headers: authHeaders() });
                    setNotifications(prev => prev.map(x => x.id === n.id ? { ...x, read: true } : x));
                    setUnreadCount(c => Math.max(0, c - 1));
                  }
                  if (n.link) { fetchSingleVideo(n.link); setNotifOpen(false); }
                }}
                className={`px-3 py-2 border-b border-gray-800 cursor-pointer hover:bg-[#272727] ${n.read ? 'opacity-70' : ''}`}
              >
                <p className="text-xs text-gray-200 break-words whitespace-pre-wrap">{n.message}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">{new Date(n.createdAt).toLocaleString()}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )}

  {user && (
  <div className="hidden sm:flex items-center gap-1 bg-amber-900/40 border border-amber-700/50 text-amber-300 px-2 py-1 rounded-full text-xs font-semibold">
    🪙 {coins}
  </div>
)}

  {user?.role === 'ADMIN' && (
    <button
      onClick={() => goTo('admin')}
      className="hidden sm:flex items-center gap-1 bg-amber-600 hover:bg-amber-700 text-white px-3 py-2 rounded-full text-sm font-medium transition"
    >
      <ShieldCheck className="w-4 h-4" /> Admin
    </button>
  )}

  <button
    onClick={() => goTo('upload')}
    className="flex items-center gap-1 sm:gap-2 bg-red-600 hover:bg-red-700 text-white px-2 sm:px-4 py-2 rounded-full font-medium text-xs sm:text-sm transition"
  >
    <Upload className="w-4 h-4" />
    <span className="hidden sm:inline">Upload</span>
  </button>

  {user ? (
    <div className="flex items-center gap-1">
      <button
        onClick={() => goTo('profile')}
        className="flex items-center gap-2 bg-[#272727] hover:bg-gray-700 text-gray-200 p-1 sm:px-2 sm:py-1.5 rounded-full text-sm transition"
        title="My Profile"
      >
        <Avatar name={user.name} url={user.avatarUrl} size={28} />
        <span className="hidden md:inline">{user.name}</span>
      </button>
      <button
        onClick={logout}
        className="p-2 rounded-full bg-[#272727] hover:bg-gray-700 text-gray-200 transition"
        title="Logout"
      >
        <LogOut className="w-4 h-4" />
      </button>
    </div>
  ) : (
    <button
      onClick={() => goTo('auth')}
      className="flex items-center gap-1 bg-white text-black px-2 sm:px-3 py-2 rounded-full text-xs sm:text-sm font-semibold transition hover:bg-gray-200"
    >
      <LogIn className="w-4 h-4" />
      <span className="hidden sm:inline">Sign in</span>
    </button>
  )}
</div>
</header>

{mobileNavOpen && (
  <div
    className="fixed inset-0 z-[80] bg-black/60 md:hidden"
    onClick={() => setMobileNavOpen(false)}
  >
    <div
      className="absolute left-0 top-0 h-full w-64 bg-[#181818] border-r border-gray-800 p-4 space-y-1"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between mb-4">
        <SoldoutLogo />
        <button
          onClick={() => setMobileNavOpen(false)}
          className="text-gray-400 text-xl"
        >
          ✕
        </button>

        <button
  onClick={() => setShowEmbedModal(true)}
  className="bg-[#181818] hover:bg-[#272727] border border-gray-700 rounded-full px-3 py-1.5 text-xs text-gray-300 flex items-center gap-1"
  title="Get embed code"
>
  &lt;/&gt; Embed
</button>
      </div>

      <div className="px-3 py-2 mb-1">
  <p className="text-[10px] uppercase text-gray-500 font-bold tracking-wider">Browse</p>
</div>
<SidebarBtn icon={<Home />} label="Home" active={page === 'home'} onClick={() => { goTo('home'); setMobileNavOpen(false); }} />
<SidebarBtn icon={<PlaySquare />} label="Shorts" active={page === 'shorts'} onClick={() => { goTo('shorts'); fetchShorts(); setMobileNavOpen(false); }} />
<SidebarBtn icon={<Upload />} label="Upload" active={page === 'upload'} onClick={() => { goTo('upload'); setMobileNavOpen(false); }} />
<SidebarBtn icon={<Clapperboard />} label="My Videos" active={page === 'my-videos'} onClick={() => { goTo('my-videos'); fetchMyVideos(); setMobileNavOpen(false); }} />
{LIVE_ENABLED && (
  <SidebarBtn icon={<PlaySquare />} label="Live" active={page === 'live'} onClick={() => { goTo('live'); fetchLiveStreams(); setMobileNavOpen(false); }} />
)}

<div className="px-3 py-2 mt-3 mb-1">
  <p className="text-[10px] uppercase text-gray-500 font-bold tracking-wider">Library</p>
</div>
<SidebarBtn icon={<Clock />} label="Watch Later" active={page === 'watch-later'} onClick={() => { goTo('watch-later'); fetchMyPlaylists(); setMobileNavOpen(false); }} />
<SidebarBtn icon={<PlaySquare />} label="Playlists" active={page === 'playlists'} onClick={() => { goTo('playlists'); fetchMyPlaylists(); setMobileNavOpen(false); }} />
<SidebarBtn icon={<BarChart3 />} label="Analytics" active={page === 'analytics'} onClick={() => { goTo('analytics'); fetchCreatorAnalytics(); setMobileNavOpen(false); }} />
<SidebarBtn icon={<MessageSquare />} label="Socials" active={page === 'socials'} onClick={() => { goTo('socials'); fetchPosts(); }} />
<SidebarBtn icon={<HelpCircle />} label="Daily Trivia" active={page === 'trivia'} onClick={() => { goTo('trivia'); fetchDailyTrivia(); }} />
<SidebarBtn icon={<TrendingUp />} label="Earnings" active={page === 'earnings'} onClick={() => { goTo('earnings'); fetchEarnings(); fetchCoins(); setMobileNavOpen(false); }} />
<SidebarBtn icon={<MessageSquare />} label="Messages" active={page === 'messages'} onClick={() => { goTo('messages'); fetchDmList(); setMobileNavOpen(false); }} />

{user?.role === 'ADMIN' && (
  <>
    <div className="px-3 py-2 mt-3 mb-1">
      <p className="text-[10px] uppercase text-gray-500 font-bold tracking-wider">Admin</p>
    </div>
    <SidebarBtn icon={<ShieldCheck />} label="Admin" active={page === 'admin'} onClick={() => { goTo('admin'); setMobileNavOpen(false); }} />
  </>
)}

{user && (
  <>
    <div className="px-3 py-2 mt-3 mb-1">
      <p className="text-[10px] uppercase text-gray-500 font-bold tracking-wider">Account</p>
    </div>
    <SidebarBtn icon={<Pencil />} label="Profile" active={page === 'profile'} onClick={() => { goTo('profile'); setMobileNavOpen(false); }} />
  </>
)}
            
    </div>
  </div>
)}


      {error && (
        <div className="bg-red-900/40 border-b border-red-700 text-red-200 text-sm px-4 py-2 flex justify-between animate-fadein">
          <span>{error}</span><button onClick={() => setError('')} className="underline">dismiss</button>
        </div>
      )}
      {info && (
        <div className="bg-green-900/40 border-b border-green-700 text-green-200 text-sm px-4 py-2 flex justify-between animate-fadein">
          <span>{info}</span><button onClick={() => setInfo('')} className="underline">dismiss</button>
        </div>
      )}
      {user && !user.emailVerified && !user.googleId && (
  <div className="bg-amber-900/40 border-b border-amber-700 text-amber-200 text-sm px-4 py-2 flex justify-between items-center">
    <span>Please verify your email to unlock all features.</span>
    <button
      onClick={resendVerify}
      className="bg-amber-600 hover:bg-amber-700 text-white text-xs px-3 py-1 rounded-full ml-2"
    >
      Resend email
    </button>
  </div>
)}

      <div className="flex">
       <aside className="w-60 hidden md:flex flex-col gap-0.5 p-3 sticky top-14 h-[calc(100vh-56px)] bg-[#181818] border-r border-gray-800 overflow-y-auto custom-scroll">
  <div className="px-3 py-2 mb-2">
    <p className="text-[10px] uppercase text-gray-500 font-bold tracking-wider">Browse</p>
  </div>
  <SidebarBtn icon={<Home />} label="Home" active={page === 'home'} onClick={() => goTo('home')} />
  <SidebarBtn icon={<PlaySquare />} label="Shorts" active={page === 'shorts'} onClick={() => { goTo('shorts'); fetchShorts(); }} />
  <SidebarBtn icon={<Upload />} label="Upload Video" active={page === 'upload'} onClick={() => goTo('upload')} />
  <SidebarBtn icon={<Clapperboard />} label="My Videos" active={page === 'my-videos'} onClick={() => { goTo('my-videos'); fetchMyVideos(); }} />
  {LIVE_ENABLED && (
    <SidebarBtn icon={<PlaySquare />} label="Live" active={page === 'live'} onClick={() => { goTo('live'); fetchLiveStreams(); }} />
  )}

  <div className="px-3 py-2 mt-3 mb-1">
    <p className="text-[10px] uppercase text-gray-500 font-bold tracking-wider">Library</p>
  </div>
  <SidebarBtn icon={<Clock />} label="Watch Later" active={page === 'watch-later'} onClick={() => { goTo('watch-later'); fetchMyPlaylists(); }} />
  <SidebarBtn icon={<PlaySquare />} label="Playlists" active={page === 'playlists'} onClick={() => { goTo('playlists'); fetchMyPlaylists(); }} />
  <SidebarBtn icon={<MessageSquare />} label="Socials" active={page === 'socials'} onClick={() => { goTo('socials'); fetchPosts(); }} />
  <SidebarBtn icon={<BarChart3 />} label="Analytics" active={page === 'analytics'} onClick={() => { goTo('analytics'); fetchCreatorAnalytics(); }} />
  <SidebarBtn icon={<HelpCircle />} label="Daily Trivia" active={page === 'trivia'} onClick={() => { goTo('trivia'); fetchDailyTrivia(); }} />
  <SidebarBtn icon={<TrendingUp />} label="Earnings" active={page === 'earnings'} onClick={() => { goTo('earnings'); fetchEarnings(); fetchCoins(); }} />
  <SidebarBtn icon={<MessageSquare />} label="Messages" active={page === 'messages'} onClick={() => { goTo('messages'); fetchDmList(); }} />

  {user?.role === 'ADMIN' && (
    <>
      <div className="px-3 py-2 mt-3 mb-1">
        <p className="text-[10px] uppercase text-gray-500 font-bold tracking-wider">Admin</p>
      </div>
      <SidebarBtn icon={<ShieldCheck />} label="Admin Review" active={page === 'admin'} onClick={() => goTo('admin')} />
    </>
  )}

  {user && (
    <>
      <div className="px-3 py-2 mt-3 mb-1">
        <p className="text-[10px] uppercase text-gray-500 font-bold tracking-wider">Account</p>
      </div>
      <SidebarBtn icon={<Pencil />} label="Profile" active={page === 'profile'} onClick={() => goTo('profile')} />
    </>
  )}
</aside>

{page === 'watch-later' && (
  <div className="animate-fadein">
    <div className="flex items-center gap-3 mb-5">
      <Clock className="w-6 h-6 text-amber-500" />
      <h1 className="text-2xl font-bold text-white">Watch Later</h1>
    </div>
    {!user ? (
      <p className="text-gray-400">Sign in to use Watch Later.</p>
    ) : (() => {
      const wl = myPlaylists.find(p => p.isWatchLater);
      if (!wl) return <EmptyState icon={<Clock className="w-12 h-12" />} title="Loading..." subtitle="Watch Later is being prepared." />;
      if ((wl._count?.items || 0) === 0) return <EmptyState icon={<Clock className="w-12 h-12" />} title="Nothing in Watch Later" subtitle="Tap Watch Later on any video to save it here." />;
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {(wl.items || []).map(it => (
            <div key={it.id} onClick={() => fetchSingleVideo(it.video?.id || it.videoId)} className="cursor-pointer group">
              <div className="relative rounded-xl overflow-hidden aspect-video bg-black">
                <img src={it.video?.thumbnailUrl} alt={it.video?.title} className="w-full h-full object-cover group-hover:scale-105 transition" />
              </div>
              <p className="font-semibold mt-2 line-clamp-2 text-sm text-gray-100">{it.video?.title}</p>
            </div>
          ))}
        </div>
      );
    })()}
  </div>
)}

{page === 'playlists' && (
  <div className="animate-fadein">
    <div className="flex items-center gap-3 mb-5">
      <PlaySquare className="w-6 h-6 text-red-500" />
      <h1 className="text-2xl font-bold text-white">My Playlists</h1>
    </div>
    {!user ? (
      <p className="text-gray-400">Sign in to see playlists.</p>
    ) : myPlaylists.length === 0 ? (
      <EmptyState
        icon={<PlaySquare className="w-12 h-12" />}
        title="No playlists yet"
        subtitle="Create a playlist when you add a video to one from the watch page."
      />
    ) : (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {myPlaylists.map(p => (
          <div key={p.id} className="bg-[#181818] border border-gray-800 rounded-xl p-4 hover:border-gray-700 transition">
            <div className="flex justify-between items-start mb-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h3 className="font-bold text-white truncate">{p.name}</h3>
                  {p.isPublic && (
                    <span className="text-[9px] uppercase font-bold px-1.5 py-0.5 rounded bg-green-900/60 text-green-300">
                      Public
                    </span>
                  )}
                  {p.isWatchLater && <span className="text-xs text-amber-400">(auto)</span>}
                </div>
              </div>
              {!p.isWatchLater && (
                <button
                  onClick={async () => {
                    if (!confirm(`Delete playlist "${p.name}"?`)) return;
                    await apiFetch(`/me/playlists/${p.id}`, { method: 'DELETE', headers: authHeaders() });
                    fetchMyPlaylists();
                  }}
                  className="text-red-400 hover:text-red-300 text-xs shrink-0"
                >
                  Delete
                </button>
              )}
            </div>
            <p className="text-xs text-gray-400 mb-3">{p._count?.items || 0} videos</p>
            <div className="grid grid-cols-2 gap-1 mb-3">
              {(p.items || []).slice(0, 4).map(it => (
                <img key={it.id} src={it.video?.thumbnailUrl} alt={it.video?.title} className="rounded aspect-video object-cover" />
              ))}
            </div>
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  const res = await apiFetch(`/playlists/${p.id}`, { headers: authHeaders() });
                  const data = await res.json();
                  if (data.items?.length) fetchSingleVideo(data.items[0].video.id);
                }}
                className="flex-1 text-xs bg-red-600 hover:bg-red-700 text-white py-1.5 rounded-full font-semibold"
              >
                Open
              </button>
              {!p.isWatchLater && (
                <>
                  <button
                    onClick={() => togglePlaylistPublic(p.id)}
                    className={`text-xs px-3 py-1.5 rounded-full font-semibold transition ${
                      p.isPublic
                        ? 'bg-green-900/60 text-green-300 hover:bg-green-900'
                        : 'bg-[#272727] text-gray-300 hover:bg-gray-700'
                    }`}
                    title={p.isPublic ? 'Make private' : 'Make public'}
                  >
                    {p.isPublic ? '🌐 Public' : '🔒 Private'}
                  </button>
                  {p.isPublic && (
                    <button
                      onClick={() => {
                        const url = `${window.location.origin}/playlist/${p.id}`;
                        navigator.clipboard?.writeText(url);
                        setInfo('Playlist link copied');
                      }}
                      className="text-xs px-3 py-1.5 rounded-full bg-[#272727] text-gray-300 hover:bg-gray-700"
                      title="Copy public link"
                    >
                      Share
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    )}
  </div>
)}

{page === 'trivia' && (
  <div className="animate-fadein max-w-3xl mx-auto">
    <div className="flex items-center gap-3 mb-1">
      <HelpCircle className="w-6 h-6 text-amber-500" />
      <h1 className="text-2xl font-bold text-white">Daily Trivia</h1>
    </div>
    <p className="text-xs text-gray-500 mb-5">
      5 questions about videos on Soldout. 1 coin per correct answer · +5 bonus for a perfect score.
    </p>

    {!user ? (
      <EmptyState
        icon={<HelpCircle className="w-12 h-12" />}
        title="Sign in to play Daily Trivia"
        subtitle="Answer 5 questions, earn coins, top the leaderboard."
        action={{ label: 'Sign in', onClick: () => goTo('auth') }}
      />
    ) : triviaLoading ? (
      <div className="flex items-center gap-2 text-gray-400 py-8">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading today's questions…
      </div>
    ) : !triviaGame ? (
      <EmptyState
        icon={<HelpCircle className="w-12 h-12" />}
        title="Couldn't load trivia"
        subtitle="Try refreshing the page."
      />
    ) : triviaGame.questions?.length === 0 ? (
      <EmptyState
        icon={<HelpCircle className="w-12 h-12" />}
        title="Not enough videos yet"
        subtitle="The quiz is generated from existing videos. Check back once there are more."
      />
    ) : triviaGameResult ? (
      <div className="bg-[#181818] border border-gray-800 rounded-2xl p-6 text-center mb-4">
        <p className="text-5xl mb-3">
          {triviaGameResult.score === 5 ? '🏆' : triviaGameResult.score >= 3 ? '🎉' : '💪'}
        </p>
        <h2 className="text-2xl font-bold text-white mb-1">
          {triviaGameResult.score} / 5
        </h2>
        {triviaGameResult.coinsEarned > 0 && (
          <p className="text-amber-400 font-semibold mb-3">
            +{triviaGameResult.coinsEarned} coins earned
          </p>
        )}
        <p className="text-sm text-gray-400 mb-4">
          Come back tomorrow for a new set of questions.
        </p>
      </div>
    ) : (
      <>
        <div className="space-y-4 mb-6">
          {triviaGame.questions.map((q, i) => (
            <div
              key={q.videoId}
              className="bg-[#181818] border border-gray-800 rounded-2xl p-4"
            >
              <div className="flex gap-3 mb-3">
                {q.thumbnailUrl && (
                  <img
                    src={q.thumbnailUrl}
                    alt=""
                    className="w-24 h-16 rounded object-cover shrink-0 bg-[#121212]"
                    loading="lazy"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] uppercase font-bold text-gray-500">
                    Question {i + 1} of {triviaGame.questions.length}
                  </p>
                  <p className="text-sm font-semibold text-white leading-snug">
                    {q.question}
                  </p>
                  {q.title && (
                    <p className="text-[11px] text-gray-500 truncate mt-0.5">
                      "{q.title}"
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {q.options.map(opt => {
                  const selected = triviaAnswers[q.videoId] === opt;
                  return (
                    <button
                      key={opt}
                      onClick={() =>
                        setTriviaAnswers(prev => ({ ...prev, [q.videoId]: opt }))
                      }
                      className={`text-xs px-3 py-2 rounded-lg border transition ${
                        selected
                          ? 'bg-red-600 border-red-600 text-white'
                          : 'bg-[#121212] border-gray-800 text-gray-300 hover:border-gray-600'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <button
          onClick={submitTriviaGame}
          disabled={Object.keys(triviaAnswers).length < triviaGame.questions.length}
          className="w-full bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed text-white py-3 rounded-full font-semibold transition"
        >
          Submit answers
        </button>
      </>
    )}

    {/* Leaderboard — always shown */}
    <div className="mt-8 bg-[#181818] border border-gray-800 rounded-2xl p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-bold text-white text-sm">Today's leaderboard</h3>
        <button
          onClick={() => fetchDailyTrivia && fetchDailyTrivia()}
          className="text-[11px] text-gray-400 hover:text-gray-200"
        >
          Refresh
        </button>
      </div>
      <TriviaLeaderboard rows={triviaLeaderboard} />
    </div>
  </div>
)}

{page === 'earnings' && (
  <div className="animate-fadein max-w-2xl mx-auto">
    <div className="flex items-center gap-3 mb-5">
      <TrendingUp className="w-6 h-6 text-amber-500" />
      <h1 className="text-2xl font-bold text-white">Creator Earnings</h1>
    </div>
    <div className="grid grid-cols-2 gap-3 mb-6">
      <div className="bg-[#181818] border border-gray-800 rounded-xl p-4">
        <p className="text-[10px] text-gray-400 uppercase">Balance</p>
        <p className="text-2xl font-bold text-amber-400">🪙 {coins}</p>
      </div>
      <div className="bg-[#181818] border border-gray-800 rounded-xl p-4">
        <p className="text-[10px] text-gray-400 uppercase">Total Tips Received</p>
        <p className="text-2xl font-bold text-green-400">{earnings.total || 0}</p>
      </div>
    </div>
    <h2 className="font-bold text-white mb-2">Recent tips</h2>
    {earnings.tips.length === 0 ? (
      <p className="text-gray-400 text-sm">No tips received yet.</p>
    ) : (
      <div className="space-y-2">
        {earnings.tips.map(t => (
          <div key={t.id} className="bg-[#181818] border border-gray-800 rounded-lg p-3 flex items-center gap-3">
            <Avatar name={t.sender.name} url={t.sender.avatarUrl} size={32} />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-white">{t.sender.name} tipped <span className="text-amber-400">{t.amount} coins</span></p>
              {t.message && <p className="text-xs text-gray-400 italic">"{t.message}"</p>}
              {t.video && <p className="text-[10px] text-gray-500">on "{t.video.title}"</p>}
            </div>
            <span className="text-xs text-gray-500">{new Date(t.createdAt).toLocaleString()}</span>
          </div>
        ))}
      </div>
    )}
  </div>
)}

        <main className="flex-1 min-w-0 p-3 sm:p-4 md:p-6 max-w-[1400px] mx-auto w-full overflow-x-hidden pb-20 md:pb-6">
          <FadeIn keyId={pageKey}>
           {page === 'home' && (
  <>
    {/* Category pills */}
    <div className="flex items-center gap-2 overflow-x-auto pb-5 category-scroll">
      <button
        onClick={() => selectCategory('all')}
        className={`px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap transition cat-pill ${
          activeCategory === 'all'
            ? 'bg-white text-black shadow-lg'
            : 'bg-[#1a1a1a] border border-gray-800 text-gray-300 hover:bg-[#272727] hover:border-gray-700'
        }`}
      >
        All
      </button>

      <button
        onClick={() => { setActiveCategory('following'); if (user) fetchFollowingFeed(); }}
        className={`px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap transition cat-pill ${
          activeCategory === 'following'
            ? 'bg-white text-black shadow-lg'
            : 'bg-[#1a1a1a] border border-gray-800 text-gray-300 hover:bg-[#272727] hover:border-gray-700'
        }`}
      >
        Following
      </button>

      {categories.filter(c => c.slug !== 'shorts').slice(0, 12).map(c => (
        <button
          key={c.id}
          onClick={() => selectCategory(c.slug)}
          className={`px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap transition cat-pill ${
            activeCategory === c.slug
              ? 'bg-white text-black shadow-lg'
              : 'bg-[#1a1a1a] border border-gray-800 text-gray-300 hover:bg-[#272727] hover:border-gray-700'
          }`}
        >
          {c.name}
        </button>
      ))}

      {categories.filter(c => c.slug !== 'shorts').length > 12 && (
        <select
          value={categories.some(c => c.slug === activeCategory) && !categories.slice(0, 12).some(c => c.slug === activeCategory) ? activeCategory : ''}
          onChange={(e) => e.target.value && selectCategory(e.target.value)}
          className="bg-[#1a1a1a] border border-gray-800 rounded-full px-4 py-2 text-xs text-gray-300"
        >
          <option value="">More ▾</option>
          {categories.filter(c => c.slug !== 'shorts').slice(12).map(c => (
            <option key={c.id} value={c.slug}>{c.name}</option>
          ))}
        </select>
      )}

      <div className="ml-auto flex items-center gap-2 shrink-0">
        <select
          value={sortBy}
          onChange={(e) => { setSortBy(e.target.value); fetchVideosFiltered(activeCategory, e.target.value); }}
          className="bg-[#1a1a1a] border border-gray-800 rounded-full px-3 py-2 text-xs text-gray-300 hover:border-gray-700"
        >
          <option value="random">🎲 Shuffle</option>
          <option value="newest">Newest</option>
          <option value="views">Most Viewed</option>
          <option value="oldest">Oldest</option>
        </select>
      </div>
    </div>

    {/* Shorts rail */}
    <ShortsRail
      shorts={shorts}
      onOpen={openShort}
      onOpenFeed={() => { goTo('shorts'); if (!shorts.length) fetchShorts(); }}
    />

    {/* Continue Watching */}
    {user && continueWatching.length > 0 && (
      <div className="mb-8">
        <div className="flex items-center gap-2.5 mb-3">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-red-600 to-amber-500 flex items-center justify-center shadow-lg shadow-red-900/40">
            <Clock className="w-3.5 h-3.5 text-white" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white leading-none">Continue Watching</h3>
            <p className="text-[10px] text-gray-500 mt-0.5">Pick up where you left off</p>
          </div>
        </div>
        <div className="flex gap-4 overflow-x-auto pb-3 category-scroll">
          {continueWatching.map(v => {
            const pct = Math.min(100, Math.round((v.progressSec || 0) * 100 / 600));
            return (
              <div
                key={v.id}
                onClick={() => fetchSingleVideo(v.id)}
                className="w-60 shrink-0 cursor-pointer group card-lift"
              >
                <div className="relative rounded-2xl overflow-hidden aspect-video bg-black shadow-lg">
                  <img src={v.thumbnailUrl} alt={v.title} className="w-full h-full object-cover thumb-zoom" />
                  <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <div className="w-12 h-12 rounded-full bg-white/90 flex items-center justify-center shadow-2xl">
                      <PlaySquare className="w-6 h-6 text-black" />
                    </div>
                  </div>
                  <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/60">
                    <div className="h-full bg-gradient-to-r from-red-500 to-amber-500 progress-glow" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="absolute bottom-2 right-2 bg-black/80 backdrop-blur text-white text-[10px] px-2 py-0.5 rounded-md flex items-center gap-1 font-semibold">
                    <RotateCcw className="w-3 h-3" /> {formatTime(v.progressSec)}
                  </span>
                </div>
                <p className="text-xs font-semibold mt-2 line-clamp-2 text-gray-100 leading-snug">{v.title}</p>
              </div>
            );
          })}
        </div>
      </div>
    )}

    {/* Videos grid */}
    {activeCategory === 'following' ? (
      !user ? (
        <EmptyState
          icon={<Users className="w-12 h-12" />}
          title="Sign in to see your Following feed"
          subtitle="Follow creators and their new videos appear here."
          action={{ label: 'Sign in', onClick: () => goTo('auth') }}
        />
      ) : followingFeedLoading ? (
        <div className="flex items-center gap-2 text-gray-400 text-sm">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading...
        </div>
      ) : followingFeed.length === 0 ? (
        <EmptyState
          icon={<Users className="w-12 h-12" />}
          title="No videos from creators you follow yet"
          subtitle="Tap Follow on any creator's profile — their new videos will appear here."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {followingFeed.map(v => <VideoCard key={v.id} video={v} onOpen={fetchSingleVideo} />)}
        </div>
      )
    ) : videos.length === 0 ? (
      <EmptyState
        icon={<Film className="w-12 h-12" />}
        title="No videos here yet"
        subtitle={activeCategory === 'all'
          ? "Sign in and upload the first video — it will appear after admin approval."
          : `Nothing in "${activeCategory}" yet. Try another category or upload one.`}
        action={user ? { label: 'Upload a video', onClick: () => goTo('upload') } : undefined}
      />
    ) : (
    
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
        {videos.map(v => <VideoCard key={v.id} video={v} onOpen={fetchSingleVideo} />)}
      </div>
    )}

    {/* Infinite-scroll sentinel — must be inside the Home fragment */}
    <div ref={sentinelRef} className="h-8" />
    {loadingMore && (
      <div className="flex items-center justify-center py-4">
        <Loader2 className="w-5 h-5 text-red-500 animate-spin" />
      </div>
    )}
    {!hasMoreVideos && videos.length > 0 && (
      <p className="text-center text-xs text-gray-500 py-4">You've reached the end</p>
    )}
  </>
)}

{page === 'shorts' && (
  <div className="-mx-3 sm:-mx-4 md:-mx-6">
    {shortsLoading ? (
      <div className="flex items-center justify-center h-[70vh]">
        <Loader2 className="w-6 h-6 text-red-500 animate-spin" />
      </div>
    ) : (
      <ShortsFeed
        shorts={shorts}
        onOpen={(id) => fetchSingleVideo(id)}
        onLike={likeShort}
        user={user}
        requireAuth={requireAuth}
        onRefresh={fetchShorts}
        startId={shortsStartId}
      />
    )}
  </div>
)}

    
           {page === 'watch' && selectedVideo && (
  <div className={theater ? 'space-y-4' : 'grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 min-w-0'}>
    {/* LEFT (or full-width in theater mode) */}
    <div className={theater ? 'space-y-4' : 'lg:col-span-2 space-y-4 sm:space-y-6 min-w-0'}>

      {/* Video player container */}
      <div className="rounded-2xl overflow-hidden bg-black relative shadow-2xl ring-1 ring-gray-800/80">
  <video
    data-watch-player="1"
    src={selectedVideo.videoUrl}
    controls
    className="w-full h-full max-h-[70vh] object-contain bg-black"
    onLoadedMetadata={(e) => {
      if (selectedVideo.progressSec && selectedVideo.progressSec > 2) {
        try { e.target.currentTime = selectedVideo.progressSec; } catch {}
      }
      try { e.target.playbackRate = playbackRate; } catch {}
    }}
    onTimeUpdate={(e) => {
      const t = e.target.currentTime;
      const d = e.target.duration || 0;
      if (Math.floor(t) % 5 === 0 && t > 0) saveProgress(selectedVideo.id, t, d);
    }}
    onPause={(e) => saveProgress(selectedVideo.id, e.target.currentTime, e.target.duration || 0)}
    onRateChange={(e) => setPlaybackRate(e.target.playbackRate)}
    onEnded={(e) => {
      saveProgress(selectedVideo.id, e.target.duration || 0, e.target.duration || 0);
      setContinueWatching(prev => prev.filter(x => x.id !== selectedVideo.id));
      handleAutoNext();
    }}
  />
</div>

      {/* Control bar */}
<div className="flex flex-wrap items-center gap-2 mt-2">
  {/* Left group: playback + layout */}
  <div className="flex items-center gap-1.5 bg-[#181818] border border-gray-800 rounded-full p-1">
    <select
      value={playbackRate}
      onChange={(e) => {
        const r = Number(e.target.value);
        setPlaybackRate(r);
        const v = document.querySelector('video[data-watch-player="1"]');
        if (v) v.playbackRate = r;
      }}
      className="bg-transparent text-xs text-gray-300 px-2 py-1 rounded-full focus:outline-none"
      title="Playback speed"
    >
      {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(r => (
        <option key={r} value={r}>{r}x</option>
      ))}
    </select>

    <button
      onClick={async () => {
        const v = document.querySelector('video[data-watch-player="1"]');
        if (!v) return;
        try {
          if (document.pictureInPictureElement) await document.exitPictureInPicture();
          else await v.requestPictureInPicture();
        } catch {}
      }}
      className="text-xs text-gray-300 hover:text-white px-2 py-1 rounded-full hover:bg-[#272727] transition flex items-center gap-1"
      title="Picture in Picture"
    >
      <PlaySquare className="w-3.5 h-3.5" /> PiP
    </button>

    <button
      onClick={() => setTheater(t => !t)}
      className={`text-xs px-2 py-1 rounded-full transition flex items-center gap-1 ${
        theater ? 'bg-red-600 text-white' : 'text-gray-300 hover:text-white hover:bg-[#272727]'
      }`}
      title="Theater mode (T)"
    >
      <Film className="w-3.5 h-3.5" /> Theater
    </button>
  </div>

  {/* Right group: share */}
  <div className="flex items-center gap-1.5 bg-[#181818] border border-gray-800 rounded-full p-1">
    <button
      onClick={() => shareVideo('copy')}
      className="text-xs text-gray-300 hover:text-white px-2 py-1 rounded-full hover:bg-[#272727] transition flex items-center gap-1"
      title="Copy link"
    >
      <Search className="w-3.5 h-3.5" /> Copy
    </button>
    <button
      onClick={() => shareVideo('whatsapp')}
      className="text-xs text-green-300 hover:text-green-200 px-2 py-1 rounded-full hover:bg-green-900/40 transition"
      title="Share on WhatsApp"
    >
      WhatsApp
    </button>
    <button
      onClick={() => shareVideo('x')}
      className="text-xs text-gray-300 hover:text-white px-2 py-1 rounded-full hover:bg-[#272727] transition"
      title="Share on X"
    >
      X
    </button>
  </div>

  {/* Auto-play toggle */}
  <label className="ml-auto flex items-center gap-2 text-xs text-gray-400 cursor-pointer select-none bg-[#181818] border border-gray-800 rounded-full px-3 py-1.5">
    <input
      type="checkbox"
      checked={autoNext}
      onChange={(e) => setAutoNext(e.target.checked)}
      className="accent-red-600"
    />
    Auto-play next
  </label>
</div>

      <div className="text-[11px] text-gray-600 mt-2 hidden sm:flex items-center gap-3">
  <span><kbd className="bg-[#1a1a1a] border border-gray-800 rounded px-1.5 py-0.5 text-gray-400 font-mono">Space</kbd> play</span>
  <span><kbd className="bg-[#1a1a1a] border border-gray-800 rounded px-1.5 py-0.5 text-gray-400 font-mono">F</kbd> fullscreen</span>
  <span><kbd className="bg-[#1a1a1a] border border-gray-800 rounded px-1.5 py-0.5 text-gray-400 font-mono">M</kbd> mute</span>
  <span><kbd className="bg-[#1a1a1a] border border-gray-800 rounded px-1.5 py-0.5 text-gray-400 font-mono">T</kbd> theater</span>
</div>

      {/* Title */}
<h1 className="text-xl sm:text-2xl font-bold text-white leading-tight break-words">{selectedVideo.title}</h1>

{/* Action row — Like · Watch Later · Playlist · Share · Message */}
<div className="flex flex-wrap items-center gap-2">
  <button
    onClick={toggleLike}
    className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-semibold transition ${
      selectedVideo.likedByMe
        ? 'bg-red-600 text-white shadow-lg shadow-red-900/40'
        : 'bg-[#181818] border border-gray-800 text-gray-200 hover:bg-[#272727] hover:border-gray-700'
    } ${likePulse ? 'like-pop' : ''}`}
  >
    <ThumbsUp className={`w-4 h-4 ${likePulse ? 'like-heart' : ''}`} />
    {selectedVideo._count?.likes || 0}
  </button>

  <button
    onClick={toggleWatchLater}
    className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-semibold transition ${
      selectedVideo.inWatchLater
        ? 'bg-amber-600 text-white shadow-lg shadow-amber-900/40'
        : 'bg-[#181818] border border-gray-800 text-gray-200 hover:bg-[#272727] hover:border-gray-700'
    }`}
    title="Watch Later"
  >
    <Clock className="w-4 h-4" /> {selectedVideo.inWatchLater ? 'Saved' : 'Watch Later'}
  </button>

  <button
    onClick={() => { if (!requireAuth('save to playlist')) return; fetchMyPlaylists(); setShowPlaylistPicker(true); }}
    className="flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-semibold bg-[#181818] border border-gray-800 text-gray-200 hover:bg-[#272727] hover:border-gray-700 transition"
    title="Add to playlist"
  >
    <Plus className="w-4 h-4" /> Playlist
  </button>
</div>

{/* Creator row — Avatar · Name · Follow · Message · Followers */}
{selectedVideo.user && (
  <div className="flex items-center gap-3 flex-wrap py-3 border-y border-gray-800/70">
  <button
    type="button"
    onClick={() => fetchPublicProfile(selectedVideo.user.name)}
    className="flex items-center gap-2.5 hover:opacity-80 transition text-left"
    title={`View @${selectedVideo.user.name}'s profile`}
  >
    <Avatar name={selectedVideo.user.name} url={selectedVideo.user.avatarUrl} size={40} />
    <div>
      <p className="text-sm font-semibold text-white leading-none hover:underline">
        @{selectedVideo.user.name}
      </p>
      {followStatus[selectedVideo.user.name]?.followersCount > 0 && (
        <p className="text-[11px] text-gray-500 mt-0.5">
          {formatViews(followStatus[selectedVideo.user.name].followersCount)} followers
        </p>
      )}
    </div>
  </button>

    {user?.id !== selectedVideo.user.id && (
      <>
        {(() => {
          const st = followStatus[selectedVideo.user.name] || {};
          return (
            <button
              onClick={() => toggleFollow(selectedVideo.user.name)}
              className={`ml-auto text-xs px-4 py-2 rounded-full font-semibold transition ${
                st.isFollowing
                  ? 'bg-[#181818] border border-gray-800 text-gray-200 hover:bg-[#272727]'
                  : 'bg-red-600 text-white hover:bg-red-700 shadow-lg shadow-red-900/40'
              }`}
            >
              {st.isFollowing ? 'Following ✓' : 'Follow'}
            </button>
          );
        })()}

        <button
          onClick={() => startDmWith(selectedVideo.user.name)}
          className="text-xs px-4 py-2 rounded-full bg-[#181818] border border-gray-800 text-gray-200 hover:bg-[#272727] transition flex items-center gap-1.5"
        >
          <MessageSquare className="w-3.5 h-3.5" /> Message
        </button>
      </>
    )}
  </div>
)}

      {/* Report + categories + views */}
      {/* Views + categories + report */}
<div className="flex flex-wrap items-center gap-3 text-xs text-gray-400">
  <span className="flex items-center gap-1.5">
    <span className="font-semibold text-white">{formatViews(selectedVideo.views)}</span> views
  </span>

  {selectedVideo.categories?.map(({ category }) => (
    <button
      key={category.id}
      onClick={() => { selectCategory(category.slug); goTo('home'); }}
      className="text-xs px-2.5 py-1 rounded-full bg-[#181818] border border-gray-800 hover:bg-[#272727] hover:border-gray-700 text-gray-300 transition flex items-center gap-1"
    >
      <Tag className="w-3 h-3" /> {category.name}
    </button>
  ))}

  <button
    onClick={async () => {
      const reason = prompt('Why are you reporting this video?');
      if (!reason) return;
      beginBar();
      try {
        const res = await fetch(`${API}/reports`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ targetType: 'VIDEO', targetId: selectedVideo.id, reason })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error);
        setInfo('Report submitted. Thank you!');
      } catch (e) { setError('Report failed: ' + e.message); }
      finally { endBar(); }
    }}
    className="ml-auto text-xs text-gray-500 hover:text-amber-400 flex items-center gap-1 transition"
  >
    <Flag className="w-3 h-3" /> Report
  </button>
</div>

{(() => {
  const quotes = (() => {
    try { return JSON.parse(selectedVideo.quotes || '[]'); } catch { return []; }
  })();
  if (!quotes.length && !selectedVideo.goofs) return null;
  return (
    <div className="border-t border-gray-800 pt-4 mt-4 space-y-3">
      {quotes.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-white mb-2">Quotes</h3>
          <ul className="space-y-1 text-xs text-gray-300 italic">
            {quotes.map((q, i) => <li key={i}>“{q}”</li>)}
          </ul>
        </div>
      )}
      {selectedVideo.goofs && (
        <div>
          <h3 className="text-sm font-bold text-white mb-2">Goofs</h3>
          <p className="text-xs text-gray-300 whitespace-pre-wrap">{selectedVideo.goofs}</p>
        </div>
      )}
    </div>
  );
})()}

      {/* Comments */}
      <div className="bg-[#181818] border border-gray-800 rounded-xl p-5">
        <div className="flex items-center justify-between mb-5">
  <div className="flex items-center gap-2">
    <MessageSquare className="w-5 h-5 text-gray-400" />
    <h2 className="font-bold text-lg text-white">
      {selectedVideo._count?.comments ?? selectedVideo.comments.length}
      <span className="text-gray-500 font-normal ml-1">comments</span>
    </h2>
  </div>
  <div className="flex items-center gap-2">
    {commentBusy && <Loader2 className="w-4 h-4 text-red-500 animate-spin" />}
    <select
      value={commentSort}
      onChange={(e) => setCommentSort(e.target.value)}
      className="bg-[#181818] border border-gray-800 rounded-full px-3 py-1.5 text-xs text-gray-300 hover:border-gray-700"
    >
      <option value="newest">Newest</option>
      <option value="top">Top</option>
    </select>
  </div>
</div>

       <form
  onSubmit={(e) => postComment(e, null)}
  className="flex gap-2 mb-6 items-center"
>
  <input
    value={commentText}
    onChange={(e) => setCommentText(e.target.value)}
    placeholder={user ? 'Add a public comment...' : 'Sign in to comment...'}
    className="flex-1 min-w-0 bg-[#121212] border border-gray-800 rounded-full px-4 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/20 transition"
    disabled={!user || commentBusy}
  />

  <button
    type="submit"
    disabled={!user || commentBusy || !commentText.trim()}
    className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white px-5 py-2.5 rounded-full flex items-center gap-1.5 text-sm font-semibold transition shadow-lg shadow-red-900/30"
  >
    <Send className="w-4 h-4" />
    Post
  </button>
</form>
        <div className="space-y-5 max-h-[420px] overflow-y-auto pr-2 custom-scroll category-scroll">
          {sortedComments(selectedVideo.comments).map((c) => (
            <CommentThread
              key={c.id}
              comment={c}
              depth={0}
              replyTo={replyTo}
              setReplyTo={setReplyTo}
              replyText={replyText}
              setReplyText={setReplyText}
              onSubmitReply={(e, parentId) => postComment(e, parentId)}
              requireAuth={requireAuth}
              busy={commentBusy}
              user={user}
              onLike={likeComment}
              onDelete={deleteComment}
              onEdit={saveEditComment}
              editingComment={editingComment}
              setEditingComment={setEditingComment}
              onOpenProfile={fetchPublicProfile}
            />
          ))}
        </div>
      </div>
    </div>

    {/* RIGHT column (in theater mode, this goes below the video + comments) */}
    <div className={theater ? 'grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0' : 'space-y-4 min-w-0'}>
      {/* Up Next */}
      <div>
        <h3 className="font-bold text-white mb-2">Up Next on Soldout</h3>
       <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2 custom-scroll category-scroll">
  {(related.length ? related : videos.filter(v => v.id !== selectedVideo.id))
    .slice(0, relatedLimit)
    .map((v) => (
      <div
        key={v.id}
        onClick={() => fetchSingleVideo(v.id)}
        className="flex gap-3 items-start p-1.5 rounded-xl hover:bg-[#272727] cursor-pointer transition group"
      >
        <div className="w-32 shrink-0">
          <VideoCard video={v} onOpen={fetchSingleVideo} compact />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold line-clamp-2 text-gray-100 leading-snug">{v.title}</p>
          <p className="text-[11px] text-gray-500 mt-1">{formatViews(v.views)} views</p>
        </div>
      </div>
    ))}
</div>

        {(related.length || videos.length) > relatedLimit && (
          <button
            onClick={() => setRelatedLimit(l => l + 6)}
            className="mt-2 w-full text-xs text-gray-400 hover:text-gray-200 py-1 rounded-lg bg-[#181818] hover:bg-[#272727] border border-gray-800"
          >
            Show more
          </button>
        )}
      </div>

      {/* Tabs */}
      <VideoInfoTabs
  selectedVideo={selectedVideo}
  user={user}
  triviaResult={triviaResult}
  voteTrivia={voteTrivia}
  removeSoundtrack={removeSoundtrack}
/>
    </div>
  </div>
)}{page === 'search' && searchResults && (
  <div className="animate-fadein">
    <div className="flex items-center gap-2 mb-4 flex-wrap">
      <h1 className="text-xl font-bold text-white">
        Search results for "{searchQuery}"
      </h1>
      <span className="text-xs text-gray-500">
        {searchResults.videos?.length || 0} videos · {searchResults.soundtracks?.length || 0} soundtracks
      </span>
    </div>

    {/* ── Filters ─────────────────────────────────────────── */}
    <div className="flex flex-wrap items-center gap-2 mb-4">
      <select
        value={searchFilters.category}
        onChange={(e) => {
          const f = { ...searchFilters, category: e.target.value };
          setSearchFilters(f);
          runSearch(searchQuery, { filters: f });
        }}
        className="bg-[#181818] border border-gray-700 rounded-full px-3 py-1.5 text-xs text-gray-300"
      >
        <option value="">All categories</option>
        {categories.filter(c => c.slug !== 'shorts').map(c => (
          <option key={c.id} value={c.slug}>{c.name}</option>
        ))}
      </select>

      <select
        value={searchFilters.dateRange}
        onChange={(e) => {
          const f = { ...searchFilters, dateRange: e.target.value };
          setSearchFilters(f);
          runSearch(searchQuery, { filters: f });
        }}
        className="bg-[#181818] border border-gray-700 rounded-full px-3 py-1.5 text-xs text-gray-300"
      >
        <option value="all">Any time</option>
        <option value="day">Last 24 hours</option>
        <option value="week">This week</option>
        <option value="month">This month</option>
        <option value="year">This year</option>
      </select>

      <select
        value={`${searchFilters.durationMin || ''}-${searchFilters.durationMax || ''}`}
        onChange={(e) => {
          const [min, max] = e.target.value.split('-');
          const f = { ...searchFilters, durationMin: min, durationMax: max };
          setSearchFilters(f);
          runSearch(searchQuery, { filters: f });
        }}
        className="bg-[#181818] border border-gray-700 rounded-full px-3 py-1.5 text-xs text-gray-300"
      >
        <option value="-">Any duration</option>
        <option value="-60">Under 1 min</option>
        <option value="60-300">1–5 min</option>
        <option value="300-1200">5–20 min</option>
        <option value="1200-">20+ min</option>
      </select>

      <select
        value={searchFilters.minViews}
        onChange={(e) => {
          const f = { ...searchFilters, minViews: e.target.value };
          setSearchFilters(f);
          runSearch(searchQuery, { filters: f });
        }}
        className="bg-[#181818] border border-gray-700 rounded-full px-3 py-1.5 text-xs text-gray-300"
      >
        <option value="">Any views</option>
        <option value="100">100+ views</option>
        <option value="1000">1K+ views</option>
        <option value="10000">10K+ views</option>
      </select>

      <select
        value={searchFilters.sort}
        onChange={(e) => {
          const f = { ...searchFilters, sort: e.target.value };
          setSearchFilters(f);
          runSearch(searchQuery, { filters: f });
        }}
        className="bg-[#181818] border border-gray-700 rounded-full px-3 py-1.5 text-xs text-gray-300 ml-auto"
      >
        <option value="relevance">Relevance</option>
        <option value="newest">Newest</option>
        <option value="views">Most Viewed</option>
        <option value="likes">Most Liked</option>
      </select>
    </div>

    {/* ── Recent searches ─────────────────────────────────── */}
    {recentSearches.length > 0 && (
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <Clock className="w-3.5 h-3.5 text-gray-500" />
        <span className="text-xs text-gray-500">Recent:</span>
        {recentSearches.map(r => (
          <button
            key={r}
            onClick={() => runSearch(r)}
            className="text-xs px-2 py-1 rounded-full bg-[#272727] hover:bg-gray-700 text-gray-300"
          >
            {r}
          </button>
        ))}
        <button
          onClick={() => {
            setRecentSearches([]);
            localStorage.removeItem('soldout_recent_searches');
          }}
          className="text-xs text-red-400 hover:text-red-300 ml-1"
        >
          Clear
        </button>
      </div>
    )}

    {/* ── Tabs ────────────────────────────────────────────── */}
    <div className="flex gap-2 mb-5">
      <button
        onClick={() => setSearchTab('videos')}
        className={`px-4 py-1.5 rounded-full text-xs font-semibold transition ${
          searchTab === 'videos'
            ? 'bg-white text-black'
            : 'bg-[#181818] border border-gray-800 text-gray-300 hover:bg-[#272727]'
        }`}
      >
        Videos ({searchResults.videos?.length || 0})
      </button>
      <button
        onClick={() => setSearchTab('soundtracks')}
        className={`px-4 py-1.5 rounded-full text-xs font-semibold transition ${
          searchTab === 'soundtracks'
            ? 'bg-white text-black'
            : 'bg-[#181818] border border-gray-800 text-gray-300 hover:bg-[#272727]'
        }`}
      >
        Soundtracks ({searchResults.soundtracks?.length || 0})
      </button>
    </div>

    {/* ── Videos tab ──────────────────────────────────────── */}
    {searchTab === 'videos' && (
      searchResults.videos?.length === 0 ? (
        <EmptyState
          icon={<Search className="w-12 h-12" />}
          title="No videos match your search"
          subtitle="Try different keywords, or check the Soundtracks tab."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {searchResults.videos.map(v => (
            <VideoCard key={v.id} video={v} onOpen={fetchSingleVideo} />
          ))}
        </div>
      )
    )}

    {/* ── Soundtracks tab ─────────────────────────────────── */}
    {searchTab === 'soundtracks' && (
      searchResults.soundtracks?.length === 0 ? (
        <EmptyState
          icon={<Music className="w-12 h-12" />}
          title="No soundtracks match your search"
          subtitle="Try searching for a song title or an artist name."
        />
      ) : (
        <div className="space-y-2">
          {searchResults.soundtracks.map(track => (
            <div
              key={track.id}
              onClick={() => track.video?.id && fetchSingleVideo(track.video.id)}
              className="flex items-center gap-3 bg-[#181818] border border-gray-800 rounded-xl p-3 hover:border-gray-700 cursor-pointer transition"
            >
              <div className="w-12 h-12 rounded-lg bg-[#272727] flex items-center justify-center shrink-0 overflow-hidden">
                {track.video?.thumbnailUrl ? (
                  <img
                    src={track.video.thumbnailUrl}
                    alt=""
                    className="w-full h-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <Music className="w-5 h-5 text-purple-400" />
                )}
              </div>

              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {highlightText(track.title, searchQuery)}
                </p>
                <p className="text-xs text-gray-400 truncate">
                  {highlightText(track.artist, searchQuery)}
                  {track.album ? ` · ${track.album}` : ''}
                  {track.year ? ` (${track.year})` : ''}
                </p>
                {track.video?.title && (
                  <p className="text-[10px] text-gray-500 truncate mt-0.5">
                    in "{track.video.title}"
                  </p>
                )}
              </div>

              {track.video?.id && (
                <PlaySquare className="w-4 h-4 text-gray-500 shrink-0" />
              )}
            </div>
          ))}
        </div>
      )
    )}
  </div>
)}           

{page === 'my-videos' && (
  <div className="animate-fadein">
    <div className="flex items-center gap-3 mb-5">
      <Clapperboard className="w-6 h-6 text-red-500" />
      <h1 className="text-2xl font-bold text-white">My Videos</h1>
    </div>

    {!user && (
      <p className="text-gray-400">Sign in to see your uploads and moderation status.</p>
    )}

    {user && myVideosLoading && (
      <div className="flex items-center gap-2 text-gray-400 text-sm">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading your videos...
      </div>
    )}

    {user && !myVideosLoading && myVideos.length === 0 && (
      <p className="text-gray-400">
        You haven't uploaded any videos yet. Click <b>Upload</b> to submit one.
      </p>
    )}

    {user && !myVideosLoading && myVideos.length > 0 && (() => {
      // Compute summary
      const totalVideos = myVideos.length;
      const totalViews = myVideos.reduce((s, v) => s + (v.views || 0), 0);
      const totalLikes = myVideos.reduce((s, v) => s + (v._count?.likes || 0), 0);
      const totalComments = myVideos.reduce((s, v) => s + (v._count?.comments || 0), 0);
      const approvedCount = myVideos.filter(v => v.status === 'APPROVED').length;
      const pendingCount = myVideos.filter(v => v.status === 'PENDING').length;
      const rejectedCount = myVideos.filter(v => v.status === 'REJECTED').length;

      // Filter + sort
      let filtered = myVideosFilter === 'ALL' ? [...myVideos] : myVideos.filter(v => v.status === myVideosFilter);
      if (myVideosSort === 'newest') filtered.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      else if (myVideosSort === 'oldest') filtered.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      else if (myVideosSort === 'views') filtered.sort((a, b) => (b.views || 0) - (a.views || 0));
      else if (myVideosSort === 'likes') filtered.sort((a, b) => (b._count?.likes || 0) - (a._count?.likes || 0));
      else if (myVideosSort === 'title') filtered.sort((a, b) => a.title.localeCompare(b.title));

      const allIds = filtered.map(v => v.id);
      const allSelected = bulkSelected.size > 0 && bulkSelected.size === allIds.length;

      return (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
            <div className="bg-[#181818] border border-gray-800 rounded-xl p-3">
              <p className="text-[10px] text-gray-400 uppercase">Total Videos</p>
              <p className="text-xl font-bold text-white">{totalVideos}</p>
              <p className="text-[10px] text-gray-500 mt-1">
                {approvedCount} approved · {pendingCount} pending · {rejectedCount} rejected
              </p>
            </div>
            <div className="bg-[#181818] border border-gray-800 rounded-xl p-3">
              <p className="text-[10px] text-gray-400 uppercase">Total Views</p>
              <p className="text-xl font-bold text-amber-400">{formatViews(totalViews)}</p>
            </div>
            <div className="bg-[#181818] border border-gray-800 rounded-xl p-3">
              <p className="text-[10px] text-gray-400 uppercase">Total Likes</p>
              <p className="text-xl font-bold text-purple-400">{formatViews(totalLikes)}</p>
            </div>
            <div className="bg-[#181818] border border-gray-800 rounded-xl p-3">
              <p className="text-[10px] text-gray-400 uppercase">Total Comments</p>
              <p className="text-xl font-bold text-green-400">{formatViews(totalComments)}</p>
            </div>
          </div>

          {/* Filter + Sort + Bulk bar */}
          <div className="flex flex-wrap items-center gap-2 mb-4">
            {['ALL', 'PENDING', 'APPROVED', 'REJECTED'].map(f => (
              <button
                key={f}
                onClick={() => setMyVideosFilter(f)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${myVideosFilter === f ? 'bg-white text-black' : 'bg-[#272727] text-gray-300 hover:bg-gray-700'}`}
              >
                {f === 'ALL' ? `All (${totalVideos})` : `${f} (${f === 'PENDING' ? pendingCount : f === 'APPROVED' ? approvedCount : rejectedCount})`}
              </button>
            ))}

            <select
              value={myVideosSort}
              onChange={(e) => setMyVideosSort(e.target.value)}
              className="ml-auto bg-[#181818] border border-gray-700 rounded-lg px-2 py-1.5 text-xs text-gray-300"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="views">Most viewed</option>
              <option value="likes">Most liked</option>
              <option value="title">Title A–Z</option>
            </select>

            {bulkSelected.size > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-amber-400">{bulkSelected.size} selected</span>
                <button
                  onClick={deleteBulk}
                  disabled={bulkBusy}
                  className="text-xs bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white px-3 py-1.5 rounded-full"
                >
                  {bulkBusy ? 'Deleting...' : 'Delete selected'}
                </button>
                <button
                  onClick={() => setBulkSelected(new Set())}
                  className="text-xs bg-[#272727] hover:bg-gray-700 text-gray-300 px-3 py-1.5 rounded-full"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          {filtered.length === 0 ? (
            <p className="text-gray-400 text-sm">No videos in this status.</p>
          ) : (
            <>
              {/* Select all row */}
              <label className="flex items-center gap-2 text-xs text-gray-400 mb-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() => toggleBulkAll(allIds)}
                />
                Select all
              </label>

              <div className="space-y-4">
                {filtered.map(v => (
                  <div key={v.id} className="bg-[#181818] border border-gray-800 rounded-xl p-4 flex flex-col sm:flex-row gap-4">
                    <div className="flex items-start gap-3 sm:contents">
                      <input
                        type="checkbox"
                        checked={bulkSelected.has(v.id)}
                        onChange={() => toggleBulk(v.id)}
                        className="mt-2 sm:mt-0 shrink-0"
                      />

                      <div className="w-full sm:w-48 h-40 sm:h-28 bg-black rounded-lg overflow-hidden shrink-0 relative">
                        <img src={v.thumbnailUrl} alt={v.title} className="w-full h-full object-cover" />
                        <span className={`absolute top-1.5 left-1.5 text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                          v.status === 'PENDING' ? 'bg-amber-600 text-white' :
                          v.status === 'APPROVED' ? 'bg-green-600 text-white' :
                          'bg-red-600 text-white'
                        }`}>{v.status}</span>
                        <span className="absolute bottom-1.5 right-1.5 text-[10px] bg-black/80 text-white px-1.5 py-0.5 rounded">
                          {v.duration}
                        </span>
                      </div>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <Avatar name={user.name} url={user.avatarUrl} size={20} />
                        <div className="flex items-center gap-2 min-w-0">
                          <h3 className="font-bold text-white truncate">{v.title}</h3>
                        </div>
                      </div>

                      {/* Per-video stats */}
                      <div className="flex flex-wrap gap-3 text-xs text-gray-400 mt-1">
                        <span>👁 {formatViews(v.views)} views</span>
                        <span>👍 {v._count?.likes || 0} likes</span>
                        <span>💬 {v._count?.comments || 0} comments</span>
                        <span>🎵 {v._count?.soundtracks || 0} soundtracks</span>
                        {(v.views > 0) && (
                          <span className="text-amber-400">
                            ⚡ {((v._count?.likes || 0) / v.views * 100).toFixed(1)}% like rate
                          </span>
                        )}
                      </div>

                      {v.categories?.length > 0 && (
                        <div className="flex gap-1 mt-2 flex-wrap">
                          {v.categories.map(({ category }) => (
                            <span key={category.id} className="text-[10px] px-1.5 py-0.5 rounded bg-gray-800 text-gray-300">
                              {category.name}
                            </span>
                          ))}
                        </div>
                      )}

                      {v.moderationNote && v.status !== 'APPROVED' && (
                        <p className="text-xs text-amber-300 mt-2">Moderation note: {v.moderationNote}</p>
                      )}

                      <div className="flex flex-wrap gap-2 mt-3">
                        {v.status === 'APPROVED' && (
                          <button
                            onClick={() => fetchSingleVideo(v.id)}
                            className="text-xs bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 rounded-full transition flex items-center gap-1"
                          >
                            <PlaySquare className="w-3 h-3" /> Watch
                          </button>
                        )}
                        {v.status === 'REJECTED' && (
                          <button
                            onClick={() => resubmitVideo(v.id)}
                            className="text-xs bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded-full transition flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" /> Resubmit
                          </button>
                        )}
                        <button
                          onClick={() => setEditingVideo({
                            id: v.id,
                            title: v.title,
                            description: v.description || '',
                            synopsis: v.synopsis || '',
                            categoryIds: (v.categories || []).map(c => c.category.id)
                          })}
                          className="text-xs bg-[#272727] hover:bg-gray-700 text-gray-200 px-3 py-1.5 rounded-full transition flex items-center gap-1"
                        >
                          <Pencil className="w-3 h-3" /> Edit
                        </button>
                        <button
                          onClick={async () => {
                            if (!confirm(`Delete "${v.title}"? This cannot be undone.`)) return;
                            beginBar();
                            try {
                              const res = await apiFetch(`/me/videos/${v.id}`, {
                                method: 'DELETE',
                                headers: authHeaders()
                              });
                              const json = await res.json();
                              if (!res.ok) throw new Error(json.error);
                              await fetchMyVideos();
                            } catch (e) { setError('Delete failed: ' + e.message); }
                            finally { endBar(); }
                          }}
                          className="text-xs bg-red-900/60 hover:bg-red-900 text-red-200 px-3 py-1.5 rounded-full transition flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      );
    })()}
  </div>
)} 

            {page === 'upload' && (
              <div className="max-w-xl mx-auto bg-[#181818] border border-gray-800 p-6 rounded-xl shadow-sm animate-fadein">
                <h1 className="text-2xl font-bold mb-4 text-white">Upload Video to Soldout.com</h1>
                <p className="text-xs text-gray-400 mb-4">All uploads pass through moderation and start as <b>PENDING</b> until approved by an admin.</p>
                <form onSubmit={handleUpload} className="space-y-4">
                  <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Video Title (3–120 chars)" className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100" />
                  <textarea value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Description" className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100" />
                  <textarea value={synopsis} onChange={(e) => setSynopsis(e.target.value)} placeholder="Synopsis (IMDb-style plot summary)" rows={4} className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100" />
                  <input value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="Auto-detected duration (editable)" className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100" />
                  <div>
  <label className="block text-sm font-medium mb-1 text-gray-300">Categories (select one or more)</label>
  <div className="flex flex-wrap gap-2">
    {categories.map(c => {
      const active = selectedCategoryIds.includes(c.id);
      return (
        <button
          type="button"
          key={c.id}
          onClick={() => setSelectedCategoryIds(prev =>
            active ? prev.filter(x => x !== c.id) : [...prev, c.id]
          )}
          className={`px-3 py-1 rounded-full text-xs transition ${active ? 'bg-red-600 text-white' : 'bg-[#272727] text-gray-300 hover:bg-gray-700'}`}
        >
          {c.name}
        </button>
      );
    })}
  </div>
</div>

{/* ── Optional: Music in this video ─────────────────────── */}
<div className="mt-6 border-t border-gray-800 pt-4">
  <div className="flex items-center justify-between mb-2">
    <h3 className="text-sm font-semibold text-white">
      🎵 Music in this video
      <span className="text-[10px] text-gray-500 font-normal ml-2">optional</span>
    </h3>
  </div>
  <p className="text-[11px] text-gray-500 mb-3">
    Credit songs used in your video. Viewers can discover music and search by artist.
  </p>

  {uploadTracks.length > 0 && (
    <div className="space-y-2 mb-3">
      {uploadTracks.map((t, i) => (
        <div key={i} className="bg-[#121212] border border-gray-800 rounded-lg p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase font-bold text-gray-500">Song {i + 1}</span>
            <button
              type="button"
              onClick={() => removeTrackRow(i)}
              className="text-[10px] text-red-400 hover:text-red-300"
            >
              Remove
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              value={t.title}
              onChange={(e) => updateTrackRow(i, 'title', e.target.value)}
              placeholder="Song title *"
              className="bg-[#181818] border border-gray-800 rounded-md px-2.5 py-1.5 text-xs text-gray-100 focus:outline-none focus:border-purple-600"
            />
            <input
              value={t.artist}
              onChange={(e) => updateTrackRow(i, 'artist', e.target.value)}
              placeholder="Artist *"
              className="bg-[#181818] border border-gray-800 rounded-md px-2.5 py-1.5 text-xs text-gray-100 focus:outline-none focus:border-purple-600"
            />
            <input
              value={t.album}
              onChange={(e) => updateTrackRow(i, 'album', e.target.value)}
              placeholder="Album (optional)"
              className="bg-[#181818] border border-gray-800 rounded-md px-2.5 py-1.5 text-xs text-gray-100 focus:outline-none focus:border-purple-600"
            />
            <input
              value={t.year}
              onChange={(e) => updateTrackRow(i, 'year', e.target.value)}
              placeholder="Year (optional)"
              inputMode="numeric"
              className="bg-[#181818] border border-gray-800 rounded-md px-2.5 py-1.5 text-xs text-gray-100 focus:outline-none focus:border-purple-600"
            />
            <input
              value={t.spotifyUrl}
              onChange={(e) => updateTrackRow(i, 'spotifyUrl', e.target.value)}
              placeholder="Spotify URL (optional)"
              className="bg-[#181818] border border-gray-800 rounded-md px-2.5 py-1.5 text-xs text-gray-100 focus:outline-none focus:border-purple-600 sm:col-span-2"
            />
            <input
              value={t.youtubeUrl}
              onChange={(e) => updateTrackRow(i, 'youtubeUrl', e.target.value)}
              placeholder="YouTube URL (optional)"
              className="bg-[#181818] border border-gray-800 rounded-md px-2.5 py-1.5 text-xs text-gray-100 focus:outline-none focus:border-purple-600 sm:col-span-2"
            />
          </div>
        </div>
      ))}
    </div>
  )}

  {uploadTracks.length < 5 && (
    <button
      type="button"
      onClick={addTrackRow}
      className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full bg-[#272727] hover:bg-gray-700 text-gray-300 transition"
    >
      <Plus className="w-3.5 h-3.5" /> Add a song
    </button>
  )}
</div>

{/* ── Optional: Trivia quiz ──────────────────────────────── */}
<div className="mt-6 border-t border-gray-800 pt-4">
  <h3 className="text-sm font-semibold text-white">
    🧠 Trivia quiz
    <span className="text-[10px] text-gray-500 font-normal ml-2">optional</span>
  </h3>
  <p className="text-[11px] text-gray-500 mb-3">
    Add a quiz question about your video. Viewers get instant right/wrong feedback.
  </p>

  <input
    value={uploadTrivia.question}
    onChange={(e) => setUploadTrivia({ ...uploadTrivia, question: e.target.value })}
    placeholder="Question (e.g. What year was this filmed?)"
    className="w-full bg-[#121212] border border-gray-800 rounded-md px-2.5 py-1.5 text-xs text-gray-100 mb-2 focus:outline-none focus:border-red-600"
  />

  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
    {uploadTrivia.options.map((o, i) => (
      <input
        key={i}
        value={o}
        onChange={(e) => {
          const next = [...uploadTrivia.options];
          next[i] = e.target.value;
          setUploadTrivia({ ...uploadTrivia, options: next });
        }}
        placeholder={`Option ${i + 1}${i === uploadTrivia.answerIndex ? ' (correct)' : ''}`}
        className={`bg-[#121212] border rounded-md px-2.5 py-1.5 text-xs text-gray-100 focus:outline-none ${
          i === uploadTrivia.answerIndex
            ? 'border-green-600 focus:border-green-500'
            : 'border-gray-800 focus:border-red-600'
        }`}
      />
    ))}
  </div>

  <div className="flex items-center gap-2 text-xs">
    <span className="text-gray-400">Correct answer:</span>
    <select
      value={uploadTrivia.answerIndex}
      onChange={(e) => setUploadTrivia({ ...uploadTrivia, answerIndex: Number(e.target.value) })}
      className="bg-[#121212] border border-gray-800 rounded-md px-2 py-1 text-gray-100"
    >
      {[0, 1, 2, 3].map(i => (
        <option key={i} value={i}>Option {i + 1}</option>
      ))}
    </select>
  </div>
</div>
                                  <div>
                    <label className="block text-sm font-medium mb-1 text-gray-300">Video File (MP4/WebM, max 200MB)</label>
                    <input
  required
  type="file"
  accept="video/*"
  onChange={async (e) => {
    const f = e.target.files[0];
    setVideoFile(f || null);
    setAutoThumbPreview(null);
    if (!f) return;
    setProbing(true);
    try {
      const info = await probeVideoFile(f);
      setDuration(info.durationLabel || '05:00');
      if (info.thumbnailBlob) {
        // create a File from the blob so upload includes it if user didn't pick a custom thumb
        const autoFile = new File([info.thumbnailBlob], 'auto-thumb.jpg', { type: 'image/jpeg' });
        setAutoThumbPreview(URL.createObjectURL(info.thumbnailBlob));
        if (!thumbFile) setThumbFile(autoFile);
      }
    } catch (err) {
      // non-fatal: keep user's manual duration
    } finally {
      setProbing(false);
    }
  }}
  className="text-gray-300"
                                      />
                                      {probing && (
  <p className="text-xs text-amber-400 flex items-center gap-1 mt-1">
    <Loader2 className="w-3 h-3 animate-spin" /> Reading duration & generating thumbnail...
  </p>
)}
{autoThumbPreview && (
  <p className="text-xs text-green-400 mt-1">Auto thumbnail captured — upload your own to override.</p>
)}
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1 text-gray-300">Thumbnail Image (JPG/PNG/WebP, max 5MB)</label>
                    <input
  type="file"
  accept="image/*"
  onChange={(e) => {
    const f = e.target.files[0];
    setThumbFile(f || null);
    if (f) setAutoThumbPreview(null);
  }}
  className="text-gray-300"
/>
{autoThumbPreview && (
  <img
    src={autoThumbPreview}
    alt="Auto thumbnail"
    className="mt-2 w-40 h-24 object-cover rounded-lg border border-gray-700"
  />
                                      )}
                                      
                  </div>
                  {uploadProgress > 0 && (
  <div>
    <div className="flex justify-between text-xs text-gray-400 mb-1">
      <span>Uploading...</span>
      <span>{uploadProgress}%</span>
    </div>
    <div className="w-full bg-[#121212] border border-gray-700 rounded-full h-2 overflow-hidden">
      <div
        className="h-full bg-gradient-to-r from-red-500 to-amber-500 transition-all duration-200"
        style={{ width: `${uploadProgress}%` }}
      />
    </div>
  </div>
)}
                  <button type="submit" className="w-full bg-red-600 hover:bg-red-700 text-white py-2.5 rounded-full font-bold transition">Submit for Review</button>
                </form>
              </div>
            )}

            {page === 'auth' && (
  <div className="max-w-md mx-auto bg-[#181818] border border-gray-800 p-6 rounded-xl mt-10 animate-fadein">
    <h1 className="text-2xl font-bold mb-4 text-white">
      {authMode === 'login' ? 'Sign in to Soldout.com' : 'Create your Soldout account'}
    </h1>

    {authMode === 'login' && (
      <button
        type="button"
        onClick={() => goTo('forgot-password')}
        className="text-xs text-red-400 hover:text-red-300 underline"
      >
        Forgot password?
      </button>
    )}

    <form onSubmit={submitAuth} className="space-y-3">
      {authMode === 'register' && (
        <input
          required
          value={authForm.name}
          onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
          placeholder="Full name"
          className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100"
        />
      )}
      <input
        required
        type="email"
        value={authForm.email}
        onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
        placeholder="Email"
        className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100"
      />
      <input
        required
        type="password"
        value={authForm.password}
        onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
        placeholder="Password (min 6 chars)"
        className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100"
      />
      <button
        type="submit"
        className="w-full bg-red-600 hover:bg-red-700 text-white py-2.5 rounded-full font-bold transition"
      >
        {authMode === 'login' ? 'Sign in' : 'Register'}
      </button>
    </form>

    {/* OR divider */}
    <div className="relative my-4">
      <div className="absolute inset-0 flex items-center">
        <div className="w-full border-t border-gray-700"></div>
      </div>
      <div className="relative flex justify-center text-xs">
        <span className="bg-[#181818] px-2 text-gray-500">OR</span>
      </div>
    </div>

    {/* Google button — inside the card */}
    <button
      type="button"
      onClick={() => {
        window.location.href = `${API.replace('/api', '')}/api/auth/google`;
      }}
      className="w-full flex items-center justify-center gap-2 bg-white hover:bg-gray-200 text-black py-2.5 rounded-full font-semibold transition"
    >
      <svg className="w-4 h-4" viewBox="0 0 48 48">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
      </svg>
      Continue with Google
    </button>

    <p className="text-sm text-gray-400 mt-4 text-center">
      {authMode === 'login' ? "Don't have an account?" : 'Already have an account?'}{' '}
      <button
        onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
        className="text-red-400 underline"
      >
        {authMode === 'login' ? 'Register' : 'Sign in'}
      </button>
    </p>
  </div>
)}

{page === 'profile' && (
  <div className="max-w-lg mx-auto bg-[#181818] border border-gray-800 rounded-xl p-6 animate-fadein space-y-6">
    <h1 className="text-2xl font-bold text-white">My Profile</h1>

    {!user ? (
      <p className="text-gray-400">Please sign in.</p>
    ) : (
      <>
        {/* Profile header */}
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="shrink-0">
            <Avatar name={user.name} url={user.avatarUrl} size={72} />
          </div>
          <div className="min-w-0">
            <p className="text-base sm:text-lg font-bold text-white truncate">{user.name}</p>
            <p className="text-xs text-gray-400 truncate">{user.email} • {user.role}</p>
            <p className="text-xs text-gray-400">... • 🪙 {user.coins || 0}</p>
            {!user.emailVerified && !user.googleId && (
              <p className="text-[11px] text-amber-400 mt-1">Email not verified</p>
            )}
          </div>
        </div>

        {/* Avatar upload */}
        <div className="border-t border-gray-800 pt-5">
          <h2 className="text-base font-bold text-white mb-3">Profile Picture</h2>
          <form onSubmit={uploadAvatar} className="space-y-3">
            <div>
              <label className="block text-xs text-gray-400 mb-1">
                Upload profile picture (JPG/PNG/WebP)
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setAvatarFile(e.target.files[0] || null)}
                className="text-gray-300"
              />
            </div>
            <button
              type="submit"
              disabled={avatarUploading || !avatarFile}
              className="w-full bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white py-2 rounded-full font-semibold transition"
            >
              {avatarUploading ? 'Uploading...' : 'Save Picture'}
            </button>
          </form>

          {user.avatarUrl && (
            <button
              onClick={removeAvatar}
              className="w-full mt-2 bg-[#272727] hover:bg-gray-700 text-gray-200 py-2 rounded-full text-sm font-semibold transition"
            >
              Remove Picture
            </button>
          )}
        </div>

        {/* Change password */}
        <div className="border-t border-gray-800 pt-5">
          <h2 className="text-base font-bold text-white mb-3">Change Password</h2>
          <form onSubmit={changePasswordNow} className="space-y-3">
            <input
              required
              type="password"
              value={changePw.current}
              onChange={(e) => setChangePw({ ...changePw, current: e.target.value })}
              placeholder="Current password"
              className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100"
            />
            <input
              required
              type="password"
              value={changePw.next}
              onChange={(e) => setChangePw({ ...changePw, next: e.target.value })}
              placeholder="New password (min 6)"
              className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100"
            />
            <button
              type="submit"
              disabled={changePwBusy}
              className="w-full bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white py-2 rounded-full font-semibold transition"
            >
              {changePwBusy ? 'Updating...' : 'Update password'}
            </button>
          </form>
        </div>

        <div className="border-t border-gray-800 pt-5">
  <h2 className="text-base font-bold text-white mb-3">Push Notifications</h2>
  <p className="text-xs text-gray-400 mb-3">
    Get alerts for comments, likes, tips, and new videos from creators you follow — even when the site is closed.
  </p>
  {pushEnabled ? (
    <button
      onClick={unregisterPush}
      className="w-full bg-[#272727] hover:bg-gray-700 text-gray-200 py-2 rounded-full text-sm font-semibold transition"
    >
      Disable Push Notifications
    </button>
  ) : (
    <button
      onClick={registerPush}
      className="w-full bg-red-600 hover:bg-red-700 text-white py-2 rounded-full text-sm font-semibold transition"
    >
      Enable Push Notifications
    </button>
  )}
</div>

        {/* Danger zone */}
        <div className="border-t border-red-900/40 pt-5">
          <h2 className="text-base font-bold text-red-400 mb-2">Delete Account</h2>
          <p className="text-xs text-gray-400 mb-3">
            This permanently removes your account, videos, comments, and all activity. Cannot be undone.
          </p>
          <button
            onClick={async () => {
              if (!confirm('Are you absolutely sure? This cannot be undone.')) return;
              if (!confirm('Last chance — delete your account and all data?')) return;
              beginBlocking();
              try {
                const res = await apiFetch(`/me/account`, {
                  method: 'DELETE',
                  headers: authHeaders()
                });
                const json = await res.json();
                if (!res.ok) throw new Error(json.error);
                localStorage.removeItem('soldout_token');
                localStorage.removeItem('soldout_refresh');
                localStorage.removeItem('soldout_user');
                setUser(null);
                setInfo('Account deleted. Goodbye!');
                goTo('home');
              } catch (e) { setError('Delete failed: ' + e.message); }
              finally { endBlocking(); }
            }}
            className="w-full bg-red-900/60 hover:bg-red-900 text-red-200 py-2 rounded-full text-sm font-semibold transition"
          >
            Delete My Account
          </button>
        </div>
      </>
    )}
  </div>
)}

            {page === 'verify-email' && (
  <div className="max-w-md mx-auto bg-[#181818] border border-gray-800 rounded-xl p-6 mt-10 animate-fadein text-center">
    <h1 className="text-xl font-bold text-white mb-3">Verify your email</h1>
    <p className="text-sm text-gray-400 mb-5">Click below to confirm your email address.</p>
    <button
      onClick={verifyEmailNow}
      className="w-full bg-red-600 hover:bg-red-700 text-white py-2.5 rounded-full font-semibold transition"
    >
      Verify Now
    </button>
  </div>
)}

{page === 'forgot-password' && (
  <div className="max-w-md mx-auto bg-[#181818] border border-gray-800 rounded-xl p-6 mt-10 animate-fadein">
    <h1 className="text-xl font-bold text-white mb-3">Forgot password</h1>
    <p className="text-sm text-gray-400 mb-4">Enter your email — we'll send a reset link.</p>
    <form onSubmit={sendForgot} className="space-y-3">
      <input
        required
        type="email"
        value={forgotEmail}
        onChange={(e) => setForgotEmail(e.target.value)}
        placeholder="Your email"
        className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100"
      />
      <button
        type="submit"
        className="w-full bg-red-600 hover:bg-red-700 text-white py-2.5 rounded-full font-semibold transition"
      >
        Send reset link
      </button>
    </form>
    <p className="text-sm text-gray-400 mt-4 text-center">
      <button onClick={() => goTo('auth')} className="text-red-400 underline">Back to sign in</button>
    </p>
  </div>
)}

{page === 'reset-password' && (
  <div className="max-w-md mx-auto bg-[#181818] border border-gray-800 rounded-xl p-6 mt-10 animate-fadein">
    <h1 className="text-xl font-bold text-white mb-3">Reset password</h1>
    <form onSubmit={resetPasswordNow} className="space-y-3">
      <input
        required
        type="password"
        value={newPassword}
        onChange={(e) => setNewPassword(e.target.value)}
        placeholder="New password (min 6)"
        className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100"
      />
      <button
        type="submit"
        className="w-full bg-red-600 hover:bg-red-700 text-white py-2.5 rounded-full font-semibold transition"
      >
        Set new password
      </button>
    </form>
  </div>
)}

{page === 'public-profile' && (
  <div className="max-w-3xl mx-auto animate-fadein">
    {publicProfileLoading && <p className="text-gray-400">Loading profile...</p>}
    {!publicProfileLoading && !publicProfile && <p className="text-gray-400">User not found.</p>}
    {publicProfile && (
      <>
        <div className="bg-[#181818] border border-gray-800 rounded-xl p-6 mb-6 flex flex-col sm:flex-row sm:items-center gap-4">
  <Avatar name={publicProfile.user.name} url={publicProfile.user.avatarUrl} size={80} />
  <div className="min-w-0 flex-1">
    <h1 className="text-2xl font-bold text-white truncate">{publicProfile.user.name}</h1>
    <p className="text-xs text-gray-400">
      Joined {new Date(publicProfile.user.createdAt).toLocaleDateString()} • {publicProfile.user._count.videos} videos • {publicProfile.user._count.comments} comments
    </p>
    {followStatus[publicProfile.user.name] && (
      <p className="text-xs text-gray-400 mt-1">
        <span className="text-purple-400 font-semibold">{formatViews(followStatus[publicProfile.user.name].followersCount)}</span> followers •{' '}
        <span className="text-amber-400 font-semibold">{formatViews(followStatus[publicProfile.user.name].followingCount)}</span> following
      </p>
    )}
  </div>
  {user?.id !== publicProfile.user.id && (
  <div className="flex gap-2">
    {(() => {
      const st = followStatus[publicProfile.user.name] || {};
      return (
        <button
          onClick={() => toggleFollow(publicProfile.user.name)}
          className={`text-sm px-4 py-2 rounded-full font-semibold transition ${st.isFollowing ? 'bg-[#272727] text-gray-200 hover:bg-gray-700' : 'bg-red-600 text-white hover:bg-red-700'}`}
        >
          {st.isFollowing ? 'Following ✓' : 'Follow'}
        </button>
      );
    })()}
    {user && user.id !== publicProfile.user.id && (
      <button
        onClick={() => startDmWith(publicProfile.user.name)}
        className="text-sm px-4 py-2 rounded-full bg-[#272727] hover:bg-gray-700 text-gray-200 font-semibold transition"
      >
        Message
      </button>
    )}
  </div>
)}
</div>

        <h2 className="text-lg font-bold text-white mb-3">Videos</h2>
        {publicProfile.videos.length === 0 ? (
          <p className="text-gray-400">No videos uploaded yet.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {publicProfile.videos.map(v => (
              <VideoCard
  key={v.id}
  video={v}
  onOpen={isShortVideo(v) ? openShort : fetchSingleVideo}
/>
            ))}
          </div>
        )}

                    {/* Public playlists */}
{profilePlaylists.length > 0 && (
  <div className="mt-10">
    <h2 className="text-lg font-bold text-white mb-3">Public Playlists</h2>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {profilePlaylists.map(pl => (
        <div
          key={pl.id}
          onClick={() => fetchPublicPlaylist(pl.id)}
          className="bg-[#181818] border border-gray-800 rounded-xl p-4 cursor-pointer hover:border-gray-700 transition"
        >
          <div className="grid grid-cols-2 gap-1 mb-3">
            {(pl.items || []).slice(0, 4).map(it => (
              <img
                key={it.id}
                src={it.video?.thumbnailUrl || it.video?.thumbnailUrl}
                alt=""
                className="rounded aspect-video object-cover"
              />
            ))}
          </div>
          <h3 className="font-bold text-white">{pl.name}</h3>
          <p className="text-xs text-gray-400">{pl._count?.items || 0} videos</p>
        </div>
      ))}
    </div>
  </div>
)}
      </>
    )}
  </div>
)}

   {page === 'analytics' && (
  <div className="animate-fadein max-w-4xl mx-auto space-y-6">
    <div className="flex items-center gap-3">
      <BarChart3 className="w-6 h-6 text-amber-500" />
      <h1 className="text-2xl font-bold text-white">Creator Analytics</h1>
    </div>

    {!user ? (
      <p className="text-gray-400">Sign in to see analytics.</p>
    ) : creatorAnalyticsLoading ? (
      <div className="flex items-center gap-2 text-gray-400 text-sm">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading analytics...
      </div>
    ) : !creatorAnalytics ? (
      <p className="text-gray-400">No data yet.</p>
    ) : (
      <>
        {/* Stat cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            ['Total Views', formatViews(creatorAnalytics.totals.views), 'text-amber-400'],
            ['Total Likes', formatViews(creatorAnalytics.totals.likes), 'text-purple-400'],
            ['Total Comments', formatViews(creatorAnalytics.totals.comments), 'text-green-400'],
            ['Followers', formatViews(creatorAnalytics.totals.followers), 'text-blue-400'],
            ['Videos', creatorAnalytics.totals.videos, 'text-white'],
            ['Approved', creatorAnalytics.totals.approved, 'text-green-400'],
            ['Pending', creatorAnalytics.totals.pending, 'text-amber-400'],
            ['Engagement', `${creatorAnalytics.engagementRate}%`, 'text-red-400'],
          ].map(([label, val, color]) => (
            <div key={label} className="bg-[#181818] border border-gray-800 rounded-xl p-4">
              <p className="text-[10px] text-gray-400 uppercase">{label}</p>
              <p className={`text-2xl font-bold ${color}`}>{val}</p>
            </div>
          ))}
        </div>

        {/* Tips received (money) */}
        <div className="bg-[#181818] border border-gray-800 rounded-xl p-4">
          <p className="text-[10px] text-gray-400 uppercase">Tips Received</p>
          <p className="text-3xl font-bold text-amber-400">₦{(creatorAnalytics.totals.tipsReceivedKobo / 100).toFixed(2)}</p>
        </div>

        {/* Views trend chart — simple CSS bars */}
        <div className="bg-[#181818] border border-gray-800 rounded-xl p-4">
          <h3 className="font-bold text-white mb-3">Views — last 30 days</h3>
          {(() => {
            const max = Math.max(...creatorAnalytics.viewsTrend.map(d => d.views), 1);
            return (
              <div className="flex items-end gap-1 h-40">
                {creatorAnalytics.viewsTrend.map((d, i) => (
                  <div
                    key={d.date}
                    className="flex-1 bg-gradient-to-t from-red-600 to-amber-500 rounded-t"
                    style={{ height: `${(d.views / max) * 100}%`, minHeight: d.views > 0 ? '4px' : '1px' }}
                    title={`${d.date}: ${d.views} views`}
                  />
                ))}
              </div>
            );
          })()}
          <div className="flex justify-between text-[10px] text-gray-500 mt-2">
            <span>{creatorAnalytics.viewsTrend[0]?.date}</span>
            <span>{creatorAnalytics.viewsTrend[creatorAnalytics.viewsTrend.length - 1]?.date}</span>
          </div>
        </div>

        {/* Top videos */}
        <div className="bg-[#181818] border border-gray-800 rounded-xl p-4">
          <h3 className="font-bold text-white mb-3">Top Videos</h3>
          {creatorAnalytics.topVideos.length === 0 ? (
            <p className="text-gray-400 text-sm">No approved videos yet.</p>
          ) : (
            <div className="space-y-2">
              {creatorAnalytics.topVideos.map(v => (
                <div key={v.id} onClick={() => fetchSingleVideo(v.id)} className="flex items-center gap-3 cursor-pointer hover:bg-[#272727] p-2 rounded-lg">
                  <img src={v.thumbnailUrl} alt={v.title} className="w-16 h-10 rounded object-cover" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{v.title}</p>
                    <p className="text-xs text-gray-400">
                      👁 {formatViews(v.views)} • 👍 {v.likes} • 💬 {v.comments}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </>
    )}
  </div>
)}    

{page === 'messages' && (
  <div className="animate-fadein">
    <div className="flex items-center gap-3 mb-5">
      <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-red-600 to-amber-500 flex items-center justify-center shadow-lg shadow-red-900/40">
        <MessageSquare className="w-4 h-4 text-white" />
      </div>
      <h1 className="text-2xl font-bold text-white">Messages</h1>
    </div>

    {!user ? (
      <p className="text-gray-400">Sign in to see messages.</p>
    ) : (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 h-[72vh]">

        {/* LEFT: conversation list */}
        <div className="bg-[#181818] border border-gray-800 rounded-2xl overflow-hidden flex flex-col">
          <div className="p-3 border-b border-gray-800">
            <input
              placeholder="Search conversations..."
              className="w-full bg-[#121212] border border-gray-800 rounded-full px-4 py-2 text-xs text-gray-200 placeholder-gray-500 focus:outline-none focus:border-red-600"
            />
          </div>
          <div className="flex-1 overflow-y-auto custom-scroll category-scroll">
            {dmList.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center p-6">
                <MessageSquare className="w-10 h-10 text-gray-700 mb-2" />
                <p className="text-gray-400 text-sm">No messages yet</p>
                <p className="text-gray-500 text-xs mt-1">Open a creator's profile and tap Message to start.</p>
              </div>
            ) : dmList.map(c => (
              <button
                key={c.id}
                onClick={() => openConversation(c.id)}
                className={`w-full p-3 flex items-center gap-3 text-left hover:bg-[#272727] transition border-b border-gray-800/60 ${
                  activeConv?.id === c.id ? 'bg-[#272727] border-l-2 border-l-red-500' : ''
                }`}
              >
                <div className="relative">
                  <Avatar name={c.other.name} url={c.other.avatarUrl} size={44} />
                  {c.unread > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 w-3 h-3 bg-red-500 rounded-full ring-2 ring-[#181818]" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className={`text-sm truncate ${c.unread > 0 ? 'font-bold text-white' : 'font-semibold text-gray-200'}`}>
                    {c.other.name}
                  </p>
                  <p className={`text-xs truncate mt-0.5 ${c.unread > 0 ? 'text-gray-300' : 'text-gray-500'}`}>
                    {c.lastMessage?.senderName === user.name ? 'You: ' : ''}{c.lastMessage?.text || 'Start the conversation'}
                  </p>
                </div>
                {c.lastMessageAt && (
                  <span className="text-[10px] text-gray-500 shrink-0">
                    {new Date(c.lastMessageAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* RIGHT: active conversation */}
        <div className="md:col-span-2 bg-[#181818] border border-gray-800 rounded-2xl flex flex-col overflow-hidden">
          {!activeConv ? (
            <div className="flex flex-col items-center justify-center h-full text-center p-6">
              <div className="w-16 h-16 rounded-2xl bg-[#272727] flex items-center justify-center mb-4">
                <MessageSquare className="w-8 h-8 text-gray-600" />
              </div>
              <p className="text-gray-400 text-sm">Select a conversation to start chatting</p>
              <p className="text-gray-500 text-xs mt-1">Your messages are private between you and the recipient.</p>
            </div>
          ) : (
            <>
              {/* Header */}
              <div className="p-3 border-b border-gray-800 flex items-center gap-3 bg-[#141414]">
                <Avatar name={activeConv.other.name} url={activeConv.other.avatarUrl} size={40} />
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-white truncate">{activeConv.other.name}</p>
                  <p className="text-[11px] text-gray-500">Tap name to view profile</p>
                </div>
              </div>

              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scroll category-scroll" id="dm-messages">
                {activeConv.messages.length === 0 && (
                  <p className="text-center text-gray-500 text-xs py-8">No messages yet — say hi 👋</p>
                )}
                {activeConv.messages.map((m, i) => {
                  const mine = m.sender.id === user.id;
                  const prev = activeConv.messages[i - 1];
                  const showAvatar = !mine && (!prev || prev.sender.id !== m.sender.id);
                  return (
                    <div key={m.id} className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}>
                      {!mine && (
                        <div className={`w-7 shrink-0 ${showAvatar ? 'opacity-100' : 'opacity-0'}`}>
                          <Avatar name={m.sender.name} url={m.sender.avatarUrl} size={28} />
                        </div>
                      )}
                      <div className={`max-w-[70%] px-4 py-2 rounded-2xl text-sm ${
                        mine
                          ? 'bg-gradient-to-tr from-red-600 to-red-500 text-white rounded-br-md shadow-lg shadow-red-900/30'
                          : 'bg-[#272727] text-gray-100 rounded-bl-md'
                      }`}>
                        <p className="break-words">{m.text}</p>
                        <p className={`text-[10px] mt-1 ${mine ? 'text-red-100/70' : 'text-gray-500'}`}>
                          {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Input */}
              <form onSubmit={sendDm} className="p-3 border-t border-gray-800 bg-[#141414] flex gap-2">
                <input
                  value={dmText}
                  onChange={(e) => setDmText(e.target.value)}
                  placeholder="Type a message..."
                  className="flex-1 bg-[#121212] border border-gray-800 rounded-full px-4 py-2.5 text-sm text-gray-100 focus:outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/20"
                />
                <button
                  type="submit"
                  disabled={!dmText.trim()}
                  className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white px-5 rounded-full text-sm font-semibold transition flex items-center gap-1.5"
                >
                  <Send className="w-4 h-4" /> Send
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    )}
  </div>
)}

            {page === 'live' && (
  <div className="animate-fadein max-w-3xl mx-auto">
    <div className="flex items-center gap-3 mb-5">
      <PlaySquare className="w-6 h-6 text-red-500" />
      <h1 className="text-2xl font-bold text-white">Live Streaming</h1>
    </div>

    {/* Live now */}
    {liveStreams.length > 0 && (
      <div className="mb-8">
        <h2 className="font-bold text-white mb-2 flex items-center gap-2">
          <span className="w-2 h-2 bg-red-500 rounded-full animate-pulse" /> Live Now
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {liveStreams.map(l => (
            <div key={l.id} className="bg-[#181818] border border-red-900/60 rounded-xl overflow-hidden cursor-pointer" onClick={() => goTo('live-watch') /* or set active */}>
              {l.muxPlaybackId && (
                <video
                  src={`https://stream.mux.com/${l.muxPlaybackId}.m3u8`}
                  controls
                  autoPlay
                  muted
                  className="w-full aspect-video bg-black"
                />
              )}
              <div className="p-3">
                <p className="font-bold text-white">{l.title}</p>
                <p className="text-xs text-gray-400">by {l.user.name}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    )}

    {/* Creator: start a live stream */}
    {!user ? (
      <p className="text-gray-400">Sign in to go live.</p>
    ) : myLive ? (
      <div className="bg-[#181818] border border-gray-800 rounded-xl p-5 space-y-3">
        <h2 className="font-bold text-white">Your stream is ready</h2>
        <div className="bg-[#121212] p-3 rounded-lg text-xs font-mono break-all">
          <p><b>RTMP URL:</b> {myLive.rtmpUrl}</p>
          <p className="mt-1"><b>Stream Key:</b> {myLive.streamKey}</p>
        </div>
        <p className="text-xs text-gray-400">Paste these into OBS (Settings → Stream → Custom).</p>
        <div className="flex gap-2">
          <button onClick={goLive} className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-full text-sm font-semibold">I'm Live Now</button>
          <button onClick={endLive} className="bg-[#272727] hover:bg-gray-700 text-gray-200 px-4 py-2 rounded-full text-sm">End Stream</button>
        </div>
      </div>
    ) : (
      <form onSubmit={startLive} className="bg-[#181818] border border-gray-800 rounded-xl p-5 space-y-3">
        <h2 className="font-bold text-white">Go Live</h2>
        <input
          required
          value={liveForm.title}
          onChange={(e) => setLiveForm({ title: e.target.value })}
          placeholder="Stream title (e.g. 'Sunday Worship')"
          className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-gray-100"
        />
        <button type="submit" className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-full text-sm font-semibold">
          Create Live Stream
        </button>
      </form>
    )}
  </div>
)}

            {page === 'admin' && (
              user?.role === 'ADMIN' ? <AdminPanel /> : <p className="text-red-400">Admin access required.</p>
            )}

 {page === 'socials' && (
  <div className="animate-fadein grid grid-cols-1 lg:grid-cols-3 gap-5">

    {/* ═══ FEED — LEFT 2/3 ═══════════════════════════════ */}
    <div className="lg:col-span-2 space-y-4">

      {/* Header */}
      <div className="flex items-center gap-3 mb-2">
        <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-red-600 to-amber-500 flex items-center justify-center shadow-lg shadow-red-900/40">
          <MessageSquare className="w-4 h-4 text-white" />
        </div>
        <h1 className="text-2xl font-bold text-white">Socials</h1>
      </div>

      {/* Create post card */}
      {user ? (
        <form onSubmit={createPost} className="bg-[#181818] border border-gray-800 rounded-2xl p-4 space-y-3">
          <div className="flex gap-3">
            <Avatar name={user.name} url={user.avatarUrl} size={40} />
            <textarea
              value={postText}
              onChange={(e) => setPostText(e.target.value)}
              placeholder="What's on your mind?"
              rows={3}
              className="flex-1 bg-transparent border border-gray-800 rounded-xl px-3 py-2 text-sm text-gray-100 focus:outline-none focus:border-red-600"
            />
          </div>

          {postFiles.length > 0 && (
            <div className="flex flex-wrap gap-2 pl-12">
              {postFiles.map((f, i) => (
                <div key={i} className="relative bg-[#121212] border border-gray-800 rounded-lg px-3 py-1.5 text-xs text-gray-300 flex items-center gap-2">
                  {f.type.startsWith('image/') && '🖼️'}
                  {f.type.startsWith('video/') && '🎬'}
                  {f.type.startsWith('audio/') && '🎵'}
                  {!f.type.startsWith('image/') && !f.type.startsWith('video/') && !f.type.startsWith('audio/') && '📎'}
                  <span className="max-w-[140px] truncate">{f.name}</span>
                  <button
                    type="button"
                    onClick={() => setPostFiles(prev => prev.filter((_, idx) => idx !== i))}
                    className="text-red-400"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-between items-center">
            <label className="cursor-pointer text-xs text-gray-400 hover:text-white flex items-center gap-1 bg-[#121212] border border-gray-800 rounded-full px-3 py-1.5">
              📎 Attach files
              <input
                type="file"
                multiple
                accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.txt"
                onChange={(e) => setPostFiles(Array.from(e.target.files || []))}
                className="hidden"
              />
            </label>
            <button
              type="submit"
              disabled={postBusy}
              className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white px-5 py-2 rounded-full text-sm font-semibold"
            >
              {postBusy ? 'Posting...' : 'Post'}
            </button>
          </div>
        </form>
      ) : (
        <div className="bg-[#181818] border border-gray-800 rounded-2xl p-4 text-center text-sm text-gray-400">
          <button onClick={() => goTo('auth')} className="text-red-400 underline">Sign in</button> to post
        </div>
      )}

      {/* Loading */}
      {postsLoading && posts.length === 0 && (
        <div className="flex justify-center py-10">
          <Loader2 className="w-6 h-6 text-red-500 animate-spin" />
        </div>
      )}

      {/* Posts */}
      {posts.map(post => (
        <PostCard
          key={post.id}
          post={post}
          user={user}
          onReact={(emoji) => reactToPost(post.id, emoji)}
          onOpenComments={() => fetchPostComments(post.id)}
          reactionPickerOpen={reactionPickerPost === post.id}
          setReactionPickerOpen={(v) => setReactionPickerPost(v ? post.id : null)}
          onDelete={async () => {
            if (!confirm('Delete this post?')) return;
            await apiFetch(`/posts/${post.id}`, { method: 'DELETE', headers: authHeaders() });
            fetchPosts();
          }}
        />
      ))}

      {!postsLoading && posts.length === 0 && (
        <p className="text-gray-500 text-sm text-center py-8">
          No posts yet. Be the first to share something.
        </p>
      )}
    </div>

    {/* ═══ SUGGESTIONS — RIGHT 1/3 ═══════════════════════ */}
    <aside className="lg:col-span-1">
      <div className="bg-[#181818] border border-gray-800 rounded-2xl p-4 lg:sticky lg:top-20">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-white">Who to follow</h3>
          <button
            onClick={fetchSuggestedUsers}
            className="text-[11px] text-gray-400 hover:text-gray-200"
            title="Refresh suggestions"
          >
            Refresh
          </button>
        </div>

        {suggestedLoading ? (
          <div className="flex items-center gap-2 text-gray-500 text-xs py-3">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…
          </div>
        ) : suggestedUsers.length === 0 ? (
          <p className="text-xs text-gray-500">No suggestions right now.</p>
        ) : (
          <div className="space-y-3">
            {suggestedUsers.map(u => {
              const st = followStatus[u.name] || {};
              return (
                <div key={u.id} className="flex items-center gap-2.5">
                  <button
                    onClick={() => fetchPublicProfile(u.name)}
                    className="flex items-center gap-2.5 flex-1 min-w-0 hover:opacity-80 transition text-left"
                  >
                    <Avatar name={u.name} url={u.avatarUrl} size={36} />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">@{u.name}</p>
                      <p className="text-[10px] text-gray-500 truncate">
                        {u._count?.followers || 0} followers
                        {u._count?.videos ? ` · ${u._count.videos} videos` : ''}
                      </p>
                    </div>
                  </button>

                  <button
                    onClick={() => toggleFollow(u.name)}
                    className={`text-[11px] px-3 py-1 rounded-full font-semibold transition shrink-0 ${
                      st.isFollowing
                        ? 'bg-[#272727] text-gray-300 hover:bg-gray-700'
                        : 'bg-red-600 text-white hover:bg-red-700'
                    }`}
                  >
                    {st.isFollowing ? 'Following' : 'Follow'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  </div>
)}

{/* ─── Post comments modal — OUTSIDE the socials grid ─── */}
{page === 'socials' && activePostComments && (
  <div
    className="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
    onClick={() => setActivePostComments(null)}
  >
    <div
      className="bg-[#181818] border border-gray-800 rounded-2xl max-w-lg w-full max-h-[80vh] flex flex-col"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex justify-between items-center p-4 border-b border-gray-800">
        <h3 className="font-bold text-white">Comments</h3>
        <button
          onClick={() => setActivePostComments(null)}
          className="text-gray-400 hover:text-white text-xl"
        >
          ✕
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scroll">
        {postComments.filter(c => !c.parentId).map(c => (
          <PostCommentThread
            key={c.id}
            comment={c}
            allComments={postComments}
            depth={0}
            replyTo={postReplyTo}
            setReplyTo={setPostReplyTo}
            replyText={postReplyText}
            setReplyText={setPostReplyText}
            onSubmitReply={(e, pid) => addPostComment(e, pid)}
            onDelete={async (id) => {
              if (!confirm('Delete comment?')) return;
              await apiFetch(`/posts/comments/${id}`, { method: 'DELETE', headers: authHeaders() });
              fetchPostComments(activePostComments);
            }}
            user={user}
          />
        ))}
        {postComments.length === 0 && (
          <p className="text-gray-400 text-sm">No comments yet.</p>
        )}
      </div>

      {/* Post-comment composer — uses postCommentText (NOT the video commentText) */}
      <form
        onSubmit={(e) => addPostComment(e, null)}
        className="border-t border-gray-800 px-4 py-3 flex gap-2 items-center"
      >
        <div className="relative flex-1 min-w-0">
          <input
            value={postCommentText}
            onChange={(e) => setPostCommentText(e.target.value)}
            placeholder={user ? 'Add a comment...' : 'Sign in to comment...'}
            disabled={!user}
            className="w-full bg-[#121212] border border-gray-800 rounded-full px-4 py-2 pr-10 text-sm text-gray-100 focus:outline-none focus:border-red-600"
          />
          <button
            type="button"
            onClick={() => setShowPostEmoji(s => !s)}
            disabled={!user}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-lg disabled:opacity-40"
            title="Add emoji"
          >
            😊
          </button>
          {showPostEmoji && (
            <EmojiPicker
              onPick={(emoji) => setPostCommentText(t => t + emoji)}
              onClose={() => setShowPostEmoji(false)}
            />
          )}
        </div>
        <button
          type="submit"
          disabled={!user || !postCommentText.trim()}
          className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white px-4 py-2 rounded-full text-sm font-semibold flex items-center gap-1"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  </div>
)}

{showTipModal && selectedVideo?.user && (
  <div
    className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
    onClick={() => setShowTipModal(false)}
  >
    <div
      className="bg-[#181818] border border-gray-800 rounded-xl p-5 max-w-sm w-full space-y-3"
      onClick={(e) => e.stopPropagation()}
    >
      <h3 className="font-bold text-white flex items-center gap-2">
        🪙 Tip @{selectedVideo.user.name}
      </h3>
      <p className="text-xs text-gray-400">You have <b className="text-amber-400">{coins} coins</b></p>
      <div className="flex gap-2">
        {[1, 5, 10, 25, 50].map(a => (
          <button
            key={a}
            onClick={() => setTipAmount(a)}
            className={`flex-1 py-2 rounded-lg text-sm font-semibold transition ${tipAmount === a ? 'bg-amber-600 text-white' : 'bg-[#272727] text-gray-300 hover:bg-gray-700'}`}
          >
            {a}
          </button>
        ))}
      </div>
      <input
        type="number"
        min="1"
        value={tipAmount}
        onChange={(e) => setTipAmount(Number(e.target.value) || 1)}
        className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-sm text-gray-100"
      />
      <textarea
        value={tipMessage}
        onChange={(e) => setTipMessage(e.target.value)}
        placeholder="Optional message..."
        rows={2}
        className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-sm text-gray-100"
      />
      <div className="flex gap-2 justify-end pt-2">
        <button onClick={() => setShowTipModal(false)} className="px-4 py-1.5 rounded-full text-sm bg-[#272727] text-gray-200">Cancel</button>
        <button onClick={sendTip} className="px-4 py-1.5 rounded-full text-sm bg-amber-600 hover:bg-amber-700 text-white font-semibold">Send {tipAmount} coins</button>
      </div>
    </div>
  </div>
)}
{showEmbedModal && selectedVideo && (
  <div className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowEmbedModal(false)}>
    <div className="bg-[#181818] border border-gray-800 rounded-xl p-5 max-w-lg w-full space-y-3" onClick={(e) => e.stopPropagation()}>
      <h3 className="font-bold text-white">Embed this video</h3>
      <p className="text-xs text-gray-400">Copy this iframe and paste it into any HTML page.</p>
      <textarea
        readOnly
        value={`<iframe src="${window.location.origin}/embed/${selectedVideo.id}" width="560" height="315" frameborder="0" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe>`}
        rows={5}
        className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-xs text-gray-300 font-mono"
      />
      <div className="flex justify-end gap-2">
        <button onClick={() => setShowEmbedModal(false)} className="px-4 py-1.5 rounded-full text-sm bg-[#272727] text-gray-200">Close</button>
        <button
          onClick={() => {
            const code = `<iframe src="${window.location.origin}/embed/${selectedVideo.id}" width="560" height="315" frameborder="0" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
            navigator.clipboard?.writeText(code);
            setInfo('Embed code copied');
          }}
          className="px-4 py-1.5 rounded-full text-sm bg-red-600 text-white font-semibold"
        >
          Copy code
        </button>
      </div>
    </div>
  </div>
)}

      <style>{`
        @keyframes progress { 0% { width: 0%; } 50% { width: 75%; } 100% { width: 100%; } }
        .animate-progress { animation: progress 0.8s ease-in-out infinite; }
        @keyframes fadein { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
        .animate-fadein { animation: fadein 0.3s ease-out; }
        @keyframes cardin { from { opacity: 0; transform: scale(0.97); } to { opacity: 1; transform: scale(1); } }
        .animate-cardin { animation: cardin 0.25s ease-out; }
        @keyframes pop { from { opacity: 0; transform: scale(0.9); } to { opacity: 1; transform: scale(1); } }
        .animate-pop { animation: pop 0.2s ease-out; }
        @keyframes shimmer { 0% { background-position: -400px 0; } 100% { background-position: 400px 0; } }
        .animate-shimmer { background-size: 800px 100%; animation: shimmer 1.2s linear infinite; }
        .custom-scroll::-webkit-scrollbar { width: 6px; }
        .custom-scroll::-webkit-scrollbar-track { background: #121212; border-radius: 4px; }
        .custom-scroll::-webkit-scrollbar-thumb { background: #3a3a3a; border-radius: 4px; }
        .custom-scroll::-webkit-scrollbar-thumb:hover { background: #555; }


        /* Stylish subtle category scrollbar */
.category-scroll {
  scrollbar-width: thin;                 /* Firefox */
  scrollbar-color: rgba(255,255,255,0.12) transparent;
  -webkit-overflow-scrolling: touch;
}
.category-scroll::-webkit-scrollbar {
  height: 6px;
  background: transparent;
}
.category-scroll::-webkit-scrollbar-track {
  background: transparent;
}
.category-scroll::-webkit-scrollbar-thumb {
  background: rgba(255,255,255,0.10);
  border-radius: 999px;
  transition: background 0.2s ease;
}
.category-scroll:hover::-webkit-scrollbar-thumb {
  background: rgba(255,255,255,0.25);
}
.category-scroll::-webkit-scrollbar-thumb:hover {
  background: rgba(255,255,255,0.40);
}
/* Hide the track's corners (Firefox & Chromium) */
.category-scroll::-webkit-scrollbar-corner {
  background: transparent;
}

img, video { max-width: 100%; height: auto; }
@keyframes likePop {
  0% { transform: scale(1); }
  40% { transform: scale(1.35); }
  100% { transform: scale(1); }
}
.like-pop { animation: likePop 0.4s ease; }
@keyframes likeHeart {
  0% { transform: scale(1); }
  50% { transform: scale(1.4) rotate(-12deg); }
  100% { transform: scale(1); }
}
.like-heart { animation: likeHeart 0.4s ease; }


/* Card hover lift */
.card-lift {
  transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 0.25s ease;
}
.card-lift:hover {
  transform: translateY(-4px);
  box-shadow: 0 12px 30px -8px rgba(220, 38, 38, 0.35), 0 0 0 1px rgba(255,255,255,0.04);
}

/* Soft glowing aura for Shorts card */
.shorts-glow {
  transition: transform 0.25s ease, box-shadow 0.25s ease;
}
.shorts-glow:hover {
  transform: translateY(-4px) scale(1.02);
  box-shadow: 0 20px 40px -12px rgba(220, 38, 38, 0.55);
}

/* Category pill hover */
.cat-pill {
  transition: background-color 0.2s, color 0.2s, transform 0.15s;
}
.cat-pill:hover {
  transform: translateY(-1px);
}

/* Subtle inner ring for premium surfaces */
.surface {
  background: linear-gradient(180deg, #1a1a1a 0%, #141414 100%);
  border: 1px solid #262626;
}

/* Hover overlay fade */
.hover-overlay {
  opacity: 0;
  transition: opacity 0.25s ease;
}
.group:hover .hover-overlay {
  opacity: 1;
}

/* Smooth image zoom */
.thumb-zoom {
  transition: transform 0.4s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.group:hover .thumb-zoom {
  transform: scale(1.06);
}

/* Continue Watching progress glow */
.progress-glow {
  box-shadow: 0 0 12px rgba(220, 38, 38, 0.6);
}

/* Sidebar active item indicator */
.sidebar-active {
  position: relative;
  background: linear-gradient(90deg, rgba(220, 38, 38, 0.15) 0%, rgba(220, 38, 38, 0.05) 100%);
  color: #fff;
}
.sidebar-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 6px;
  width: 3px;
  background: #dc2626;
  border-radius: 0 3px 3px 0;
}

.sidebar-active {
  position: relative;
  background: linear-gradient(90deg, rgba(220, 38, 38, 0.15) 0%, rgba(220, 38, 38, 0.05) 100%);
  color: #fff;
}
.sidebar-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 6px;
  width: 3px;
  background: #dc2626;
  border-radius: 0 3px 3px 0;
}
  kbd { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }

  /* Category pill hover */
.cat-pill { transition: background-color 0.2s, color 0.2s, transform 0.15s, box-shadow 0.2s; }
.cat-pill:hover { transform: translateY(-1px); }

/* Card lift */
.card-lift { transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 0.25s ease; }
.card-lift:hover {
  transform: translateY(-4px);
  box-shadow: 0 12px 30px -8px rgba(220, 38, 38, 0.35), 0 0 0 1px rgba(255,255,255,0.04);
}

/* Image zoom on hover */
.thumb-zoom { transition: transform 0.4s cubic-bezier(0.2, 0.8, 0.2, 1); }
.group:hover .thumb-zoom { transform: scale(1.06); }

/* Progress glow */
.progress-glow { box-shadow: 0 0 12px rgba(220, 38, 38, 0.6); }
      `}</style>
          </FadeIn>
        </main>
      </div>
    </div>
  );
}



function SidebarBtn({ icon, label, active, onClick }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
        active
          ? 'sidebar-active font-bold'
          : 'text-gray-300 hover:bg-[#272727] hover:text-white'
      }`}
    >
      {React.cloneElement(icon, { className: 'w-5 h-5' })}{label}
    </button>
  );
}

// ============ COMMENT THREAD (recursive, unlimited depth) ============
function CommentThread({
  comment, depth, replyTo, setReplyTo, replyText, setReplyText,
  onSubmitReply, requireAuth, busy, user,
  onLike, onDelete, onEdit, editingComment, setEditingComment,
  onOpenProfile
}) {
  const c = comment;
  const [collapsed, setCollapsed] = useState(false);
  const indent = Math.min(depth, 4) * (typeof window !== 'undefined' && window.innerWidth < 640 ? 8 : 16);
  const isOwner = user && c.userId === user.id;
  const isAdmin = user && user.role === 'ADMIN';
  const editing = editingComment && editingComment.id === c.id;
  const [editText, setEditText] = useState(c.text);

  return (
    <div className="space-y-2" style={{ marginLeft: indent }}>
      <div className="flex items-start gap-3">
        <Avatar name={c.user?.name || c.author} url={c.user?.avatarUrl} size={32} />
        <div className="flex-1 min-w-0">
          <button
  onClick={() => {
    if (c.user?.name && onOpenProfile) {
      window.history.pushState({}, '', `/u/${encodeURIComponent(c.user.name)}`);
      onOpenProfile(c.user.name);
    }
  }}
  className="text-sm font-semibold text-gray-200 hover:text-red-400 text-left"
>
  {c.user?.name || c.author}
</button>
          {editing ? (
            <div className="mt-1 flex gap-2">
              <input
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                className="flex-1 bg-transparent border-b border-gray-700 text-sm px-1 py-0.5 outline-none text-gray-100"
              />
              <button onClick={() => onEdit(c.id, editText)} className="text-xs bg-red-600 text-white px-2 py-0.5 rounded-full">Save</button>
              <button onClick={() => setEditingComment(null)} className="text-xs bg-[#272727] text-gray-300 px-2 py-0.5 rounded-full">Cancel</button>
            </div>
          ) : (
            <p className="text-sm text-gray-300 break-words">{c.text}</p>
          )}

          <div className="flex items-center gap-3 mt-1">
            <button
              onClick={() => onLike(c.id)}
              className={`text-xs flex items-center gap-1 ${c.likedByMe ? 'text-red-400' : 'text-gray-400 hover:text-red-400'}`}
            >
              <ThumbsUp className="w-3 h-3" /> {c._count?.likes || 0}
            </button>
            <button
              onClick={() => { if (!requireAuth('reply to comments')) return; setReplyTo(replyTo === c.id ? null : c.id); }}
              className="text-xs text-gray-400 hover:text-red-400 flex items-center gap-1"
            >
              <Reply className="w-3 h-3" /> Reply
            </button>
            <button
  onClick={async () => {
    const reason = prompt('Why are you reporting this comment?');
    if (!reason) return;
    await fetch(`${API}/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(user ? authHeaders() : {}) },
      body: JSON.stringify({ targetType: 'COMMENT', targetId: c.id, reason })
    });
    alert('Report submitted');
  }}
  className="text-xs text-gray-400 hover:text-amber-400 flex items-center gap-1"
>
  <Flag className="w-3 h-3" /> Report
</button>
            {(isOwner || isAdmin) && !editing && (
              <>
                <button
                  onClick={() => { setEditingComment({ id: c.id }); setEditText(c.text); }}
                  className="text-xs text-gray-400 hover:text-gray-200 flex items-center gap-1"
                >
                  <Pencil className="w-3 h-3" /> Edit
                </button>
                <button
                  onClick={() => onDelete(c.id)}
                  className="text-xs text-gray-400 hover:text-red-400 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" /> Delete
                </button>
              </>
            )}
            {c.replies?.length > 0 && (
              <button onClick={() => setCollapsed(v => !v)} className="text-xs text-gray-500 hover:text-gray-300">
                {collapsed ? `Show ${c.replies.length} repl${c.replies.length > 1 ? 'ies' : 'y'}` : 'Collapse'}
              </button>
            )}
          </div>
        </div>
      </div>

      {replyTo === c.id && (
  <ReplyForm
    onSubmit={(e) => onSubmitReply(e, c.id)}
    value={replyText}
    onChange={setReplyText}
    placeholder={`Reply to ${c.user?.name || c.author}...`}
    busy={busy}
  />
)}
      {!collapsed && c.replies?.length > 0 && (
        <div className="border-l-2 border-gray-800 pl-3 space-y-3">
          {c.replies.map((r) => (
            <CommentThread
              key={r.id}
              comment={r}
              depth={depth + 1}
              replyTo={replyTo}
              setReplyTo={setReplyTo}
              replyText={replyText}
              setReplyText={setReplyText}
              onSubmitReply={onSubmitReply}
              requireAuth={requireAuth}
              busy={busy}
              user={user}
              onLike={onLike}
              onDelete={onDelete}
              onEdit={onEdit}
              editingComment={editingComment}
              setEditingComment={setEditingComment}
              onOpenProfile={onOpenProfile}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function VideoInfoTabs({
  selectedVideo,
  user,
  triviaResult,          // NEW prop (from App)
  voteTrivia,
  removeSoundtrack
}) {
  const hasSoundtracks = (selectedVideo.soundtracks?.length || 0) > 0;
  const hasTrivia = (selectedVideo.trivia?.length || 0) > 0;

  // Build the tab list dynamically — only include tabs that have content
  const tabs = [
    { id: 'synopsis', label: 'Synopsis', icon: <Film className="w-4 h-4" /> },
    ...(hasSoundtracks
      ? [{
          id: 'soundtracks',
          label: `Audio (${selectedVideo.soundtracks.length})`,
          icon: <Music className="w-4 h-4" />
        }]
      : []),
    ...(hasTrivia
      ? [{
          id: 'trivia',
          label: `Trivia (${selectedVideo.trivia.length})`,
          icon: <HelpCircle className="w-4 h-4" />
        }]
      : []),
  ];

  // If the currently selected tab disappears (e.g. after the last soundtrack is deleted),
  // fall back to synopsis.
  const [tab, setTab] = useState('synopsis');
  const activeTab = tabs.some(t => t.id === tab) ? tab : 'synopsis';

  return (
    <div className="bg-[#181818] border border-gray-800 rounded-xl overflow-hidden">
      {/* Tabs header */}
      <div className="flex border-b border-gray-800 bg-[#141414]">
        {tabs.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-3 text-xs font-semibold transition ${
              activeTab === t.id
                ? 'bg-[#272727] text-white border-b-2 border-red-500'
                : 'text-gray-400 hover:text-gray-200 hover:bg-[#202020]'
            }`}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      <div className="p-4">
        {/* SYNOPSIS TAB */}
        {activeTab === 'synopsis' && (
          selectedVideo.synopsis ? (
            <p className="text-xs text-gray-300 leading-relaxed whitespace-pre-wrap">{selectedVideo.synopsis}</p>
          ) : (
            <p className="text-xs text-gray-500 italic">No synopsis provided for this video.</p>
          )
        )}

        {/* SOUNDTRACKS TAB (read-only — add form moved to upload/edit) */}
        {activeTab === 'soundtracks' && (
          <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1 custom-scroll category-scroll">
            {selectedVideo.soundtracks.map((t) => (
              <div key={t.id} className="flex gap-2 bg-[#121212] border border-gray-800 rounded-lg p-2">
                {t.coverUrl ? (
                  <img src={t.coverUrl} alt={t.title} className="w-11 h-11 rounded object-cover shrink-0" />
                ) : (
                  <div className="w-11 h-11 rounded bg-purple-900/50 flex items-center justify-center shrink-0">
                    <Music className="w-4 h-4 text-purple-300" />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-gray-100 truncate">{t.title}</p>
                  <p className="text-[11px] text-gray-400 truncate">
                    {t.artist}{t.album ? ` • ${t.album}` : ''}{t.year ? ` (${t.year})` : ''}
                  </p>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {t.spotifyUrl && (
                      <a href={t.spotifyUrl} target="_blank" rel="noreferrer" className="text-[10px] px-2 py-0.5 rounded-full bg-green-900/60 text-green-300 hover:bg-green-800/60">Spotify</a>
                    )}
                    {t.youtubeUrl && (
                      <a href={t.youtubeUrl} target="_blank" rel="noreferrer" className="text-[10px] px-2 py-0.5 rounded-full bg-red-900/60 text-red-300 hover:bg-red-800/60">YouTube</a>
                    )}
                    {(t.addedById === user?.id || user?.role === 'ADMIN') && (
                      <button onClick={() => removeSoundtrack(t.id)} className="text-[10px] px-2 py-0.5 rounded-full bg-gray-800 text-gray-300 hover:bg-gray-700">Remove</button>
                    )}
                  </div>
                  {t.audioUrl && (
                    <audio controls src={t.audioUrl} className="w-full mt-1 h-7" />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* TRIVIA TAB (instant feedback — add form moved to upload/edit) */}
        {activeTab === 'trivia' && (
          <div className="space-y-3 max-h-[280px] overflow-y-auto pr-1 custom-scroll category-scroll">
            {selectedVideo.trivia.map((t) => {
              const result = triviaResult?.[t.id];
              const voted = !!result;
              return (
                <div key={t.id} className="border-b border-gray-800 pb-3 last:border-0">
                  <p className="font-medium mb-2 text-xs text-gray-100">🧠 {t.question}</p>
                  <div className="grid grid-cols-1 gap-1.5">
                    {t.options.map((opt, idx) => {
                      const isCorrect = idx === t.answerIndex;
                      const isMine = voted && result.choice === idx;
                      let cls = 'border-gray-700 hover:bg-gray-800 text-gray-200';
                      if (voted && isCorrect) cls = 'bg-green-900/50 border-green-600 text-green-300';
                      else if (voted && isMine && !isCorrect) cls = 'bg-red-900/50 border-red-600 text-red-300';
                      return (
                        <button
                          key={idx}
                          disabled={voted}
                          onClick={() => voteTrivia(t.id, idx)}
                          className={`text-left px-2 py-1.5 rounded-md border text-xs transition ${cls}`}
                        >
                          <span className="font-mono mr-1.5">{String.fromCharCode(65 + idx)}.</span>
                          {opt}
                          {voted && isCorrect && <CheckCircle2 className="inline w-3.5 h-3.5 ml-1.5 text-green-400" />}
                          {voted && isMine && !isCorrect && <XCircle className="inline w-3.5 h-3.5 ml-1.5 text-red-400" />}
                        </button>
                      );
                    })}
                  </div>
                  {voted && (
                    <p className={`text-[11px] mt-1.5 font-semibold ${result.correct ? 'text-green-400' : 'text-red-400'}`}>
                      {result.correct
                        ? '✓ Correct!'
                        : `✗ The answer is "${t.options[t.answerIndex]}"`}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ============ ADMIN PANEL ============
function AdminPanel() {
  const [tab, setTab] = useState('videos');
  return (
    <div>
      <div className="flex items-center gap-3 mb-6">
        <ShieldCheck className="w-6 h-6 text-amber-500" />
        <h1 className="text-2xl font-bold text-white">Admin Dashboard</h1>
      </div>
     <div className="flex gap-2 mb-6 flex-wrap">
  <button onClick={() => setTab('videos')} className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition ${tab === 'videos' ? 'bg-white text-black' : 'bg-[#272727] text-gray-300 hover:bg-gray-700'}`}>
    <Film className="w-4 h-4" /> Video Review
  </button>
  <button onClick={() => setTab('users')} className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition ${tab === 'users' ? 'bg-white text-black' : 'bg-[#272727] text-gray-300 hover:bg-gray-700'}`}>
    <Users className="w-4 h-4" /> User Management
  </button>
  <button onClick={() => setTab('analytics')} className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition ${tab === 'analytics' ? 'bg-white text-black' : 'bg-[#272727] text-gray-300 hover:bg-gray-700'}`}>
    <BarChart3 className="w-4 h-4" /> Analytics
  </button>
  <button onClick={() => setTab('reports')} className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition ${tab === 'reports' ? 'bg-white text-black' : 'bg-[#272727] text-gray-300 hover:bg-gray-700'}`}>
    <Flag className="w-4 h-4" /> Reports
  </button>
</div>
      {tab === 'videos' && <AdminReview />}
      {tab === 'users' && <AdminUsers />}
      {tab === 'analytics' && <AdminAnalytics />}
      {tab === 'reports' && <AdminReports />}
    </div>
  );
}



function AdminReview() {
  const [status, setStatus] = useState('PENDING');
  const [data, setData] = useState({ videos: [], counts: [] });
  const [note, setNote] = useState({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = async (s = status) => {
    setLoading(true);
    try {
      const res = await apiFetch(`/admin/videos?status=${s}`, { headers: authHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed');
      setData(json); setErr('');
    } catch (e) { setErr(e.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(status); }, [status]);

  const act = async (id, action) => {
    try {
      const res = await apiFetch(`/admin/videos/${id}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ note: note[id] || '' })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      await load(status);
    } catch (e) { setErr(e.message); }
  };

  const pendingCount = data.counts.find(c => c.status === 'PENDING')?._count?._all ?? 0;
  const approvedCount = data.counts.find(c => c.status === 'APPROVED')?._count?._all ?? 0;
  const rejectedCount = data.counts.find(c => c.status === 'REJECTED')?._count?._all ?? 0;

  return (
    <div>
      <div className="flex gap-2 mb-5 flex-wrap">
        {[['PENDING', `Pending (${pendingCount})`], ['APPROVED', `Approved (${approvedCount})`], ['REJECTED', `Rejected (${rejectedCount})`], ['ALL', 'All']].map(([val, label]) => (
          <button
            key={val}
            onClick={() => setStatus(val)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${status === val ? 'bg-white text-black' : 'bg-[#272727] text-gray-300 hover:bg-gray-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {err && <div className="text-red-400 text-sm mb-3">{err}</div>}
      {loading && <div className="flex items-center gap-2 text-gray-400 text-sm"><Loader2 className="w-4 h-4 animate-spin" /> Loading...</div>}
      {!loading && data.videos.length === 0 && <p className="text-gray-400">No videos in this queue.</p>}

      <div className="space-y-4">
        {data.videos.map((v) => (
          <div key={v.id} className="bg-[#181818] border border-gray-800 rounded-xl p-4 flex flex-col sm:flex-row gap-4 animate-fadein">
            <div className="w-full sm:w-56 h-40 sm:h-32 bg-black rounded-lg overflow-hidden shrink-0">
              <video src={v.videoUrl} poster={v.thumbnailUrl} controls className="w-full h-full object-cover" />
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-bold text-white break-words">{v.title}</h3>
                  <p className="text-xs text-gray-400 break-words">
                    by {v.user?.name || 'Unknown'} ({v.user?.email || 'n/a'}) • {v.duration} • {new Date(v.createdAt).toLocaleString()}
                  </p>
                </div>
                <span className={`text-xs px-2 py-1 rounded-full font-semibold shrink-0 ${
                  v.status === 'PENDING' ? 'bg-amber-900/60 text-amber-300' :
                  v.status === 'APPROVED' ? 'bg-green-900/60 text-green-300' :
                  'bg-red-900/60 text-red-300'
                }`}>{v.status}</span>
              </div>

              <p className="text-sm text-gray-300 mt-2 line-clamp-2">{v.description}</p>
              {v.synopsis && (
                <p className="text-xs text-gray-400 mt-1 line-clamp-3">
                  <span className="text-gray-300 font-semibold">Synopsis: </span>{v.synopsis}
                </p>
              )}

              {v.status === 'PENDING' && (
                <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-2">
                  <input
                    value={note[v.id] || ''}
                    onChange={(e) => setNote({ ...note, [v.id]: e.target.value })}
                    placeholder="Optional note to uploader..."
                    className="flex-1 bg-[#121212] border border-gray-700 p-1.5 rounded text-sm text-gray-100"
                  />
                  <div className="flex gap-2 sm:contents">
                    <button
                      onClick={() => act(v.id, 'approve')}
                      className="flex-1 sm:flex-none bg-green-600 hover:bg-green-700 text-white px-3 py-2 sm:py-1.5 rounded-full text-sm font-semibold transition flex items-center justify-center gap-1"
                    >
                      <CheckCircle2 className="w-4 h-4" /> Approve
                    </button>
                    <button
                      onClick={() => act(v.id, 'reject')}
                      className="flex-1 sm:flex-none bg-red-600 hover:bg-red-700 text-white px-3 py-2 sm:py-1.5 rounded-full text-sm font-semibold transition flex items-center justify-center gap-1"
                    >
                      <XCircle className="w-4 h-4" /> Reject
                    </button>
                  </div>
                </div>
              )}

              {v.moderationNote && v.status !== 'PENDING' && (
                <p className="text-xs text-gray-400 mt-2">
                  Note: <span className="text-gray-300">{v.moderationNote}</span>
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function AdminUsers() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'USER' });
  const [editingUser, setEditingUser] = useState(null);
  const [editForm, setEditForm] = useState({ name: '', email: '', role: 'USER', emailVerified: false });
  const [editBusy, setEditBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/admin/users`, { headers: authHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed');
      setUsers(json.users); setErr('');
    } catch (e) { setErr(e.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const createUser = async (e) => {
    e.preventDefault(); setErr(''); setMsg('');
    try {
      const res = await apiFetch(`/admin/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(form)
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setMsg(`Created ${json.name} (${json.role})`);
      setForm({ name: '', email: '', password: '', role: 'USER' });
      await load();
    } catch (e) { setErr(e.message); }
  };

  const action = async (id, path, method = 'POST', body = {}) => {
    setErr(''); setMsg('');
    try {
      const res = await apiFetch(`/admin/users/${id}/${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: method === 'DELETE' ? undefined : JSON.stringify(body)
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      await load();
    } catch (e) { setErr(e.message); }
  };

  const saveEditUser = async (e) => {
    e.preventDefault();
    setEditBusy(true);
    try {
      const res = await apiFetch(`/admin/users/${editingUser.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(editForm)
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setEditingUser(null);
      await load();
    } catch (e) { setErr(e.message); }
    finally { setEditBusy(false); }
  };

  return (
    <div>
      {err && <div className="text-red-400 text-sm mb-3">{err}</div>}
      {msg && <div className="text-green-400 text-sm mb-3">{msg}</div>}

      <div className="bg-[#181818] border border-gray-800 rounded-xl p-4 mb-6">
        <h3 className="font-bold text-white mb-3 flex items-center gap-2">
          <UserPlus className="w-4 h-4" /> Create User / Admin
        </h3>
        <form onSubmit={createUser} className="grid grid-cols-1 md:grid-cols-5 gap-2">
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Name" className="bg-[#121212] border border-gray-700 p-2 rounded text-sm text-gray-100" />
          <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="Email" className="bg-[#121212] border border-gray-700 p-2 rounded text-sm text-gray-100" />
          <input required type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Password (min 6)" className="bg-[#121212] border border-gray-700 p-2 rounded text-sm text-gray-100" />
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className="bg-[#121212] border border-gray-700 p-2 rounded text-sm text-gray-100">
            <option value="USER">USER</option>
            <option value="ADMIN">ADMIN</option>
          </select>
          <button type="submit" className="bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded-full text-sm font-semibold transition">Create</button>
        </form>
      </div>

      {loading && <div className="flex items-center gap-2 text-gray-400 text-sm"><Loader2 className="w-4 h-4 animate-spin" /> Loading users...</div>}

      {!loading && (
        <div className="space-y-2">
          {users.map((u) => (
            <div key={u.id} className="bg-[#181818] border border-gray-800 rounded-xl p-4 flex items-center gap-3 flex-wrap">
              <Avatar name={u.name} url={u.avatarUrl} size={36} />
              <div className="flex-1 min-w-[180px]">
                <p className="text-sm font-semibold text-white">{u.name} {u.isBlocked && <span className="text-red-400 text-xs">(BLOCKED)</span>}</p>
                <p className="text-xs text-gray-400">
                  {u.email} • {u._count?.videos || 0} videos • {u._count?.comments || 0} comments
                  {u.emailVerified && <span className="text-green-400 ml-1">• ✓ verified</span>}
                </p>
              </div>

              <select value={u.role} onChange={(e) => action(u.id, 'role', 'POST', { role: e.target.value })} className="bg-[#121212] border border-gray-700 rounded p-1.5 text-xs text-gray-100">
                <option value="USER">USER</option>
                <option value="ADMIN">ADMIN</option>
              </select>

              <button
                onClick={() => {
                  setEditingUser(u);
                  setEditForm({
                    name: u.name,
                    email: u.email,
                    role: u.role,
                    emailVerified: !!u.emailVerified
                  });
                }}
                className="flex items-center gap-1 bg-[#272727] hover:bg-gray-700 text-gray-200 px-3 py-1.5 rounded-full text-xs font-semibold transition"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit
              </button>

              {u.isBlocked ? (
                <button onClick={() => action(u.id, 'unblock')} className="flex items-center gap-1 bg-green-600 hover:bg-green-700 text-white px-3 py-1.5 rounded-full text-xs font-semibold transition">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Unblock
                </button>
              ) : (
                <button onClick={() => action(u.id, 'block')} className="flex items-center gap-1 bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded-full text-xs font-semibold transition">
                  <Ban className="w-3.5 h-3.5" /> Block
                </button>
              )}

              <button
  onClick={async () => {
    const amount = prompt('Grant how many coins?');
    if (!amount) return;
    const reason = prompt('Reason (optional)?') || '';
    const res = await apiFetch(`/admin/users/${u.id}/coins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ amount: Number(amount), reason })
    });
    const json = await res.json();
    if (!res.ok) { alert(json.error); return; }
    alert(`Granted ${amount} coins to ${json.name}`);
    await load();
  }}
  className="flex items-center gap-1 bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 rounded-full text-xs font-semibold transition"
>
  🪙 Grant coins
</button>

              <button onClick={() => action(u.id, '', 'DELETE')} className="flex items-center gap-1 bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 rounded-full text-xs font-semibold transition">
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            </div>
          ))}
        </div>
      )}

      {editingUser && (
        <div className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={saveEditUser} className="bg-[#181818] border border-gray-800 rounded-xl p-6 max-w-md w-full space-y-3 animate-pop">
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Pencil className="w-5 h-5 text-red-500" /> Edit User
            </h2>

            <input
              required
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              placeholder="Name"
              className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-sm text-gray-100"
            />
            <input
              required
              type="email"
              value={editForm.email}
              onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
              placeholder="Email"
              className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-sm text-gray-100"
            />
            <select
              value={editForm.role}
              onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
              className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-sm text-gray-100"
            >
              <option value="USER">USER</option>
              <option value="ADMIN">ADMIN</option>
            </select>

            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input
                type="checkbox"
                checked={editForm.emailVerified}
                onChange={(e) => setEditForm({ ...editForm, emailVerified: e.target.checked })}
              />
              Email verified
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="px-4 py-1.5 rounded-full text-sm bg-[#272727] text-gray-200 hover:bg-gray-700 transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editBusy}
                className="px-4 py-1.5 rounded-full text-sm bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition"
              >
                {editBusy ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}


function AdminAnalytics() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch(`/admin/analytics`, { headers: authHeaders() });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error);
        setData(json);
      } catch (e) { setErr(e.message); }
    })();

  }, []);



  if (err) return <p className="text-red-400 text-sm">{err}</p>;
  if (!data) return <div className="flex items-center gap-2 text-gray-400 text-sm"><Loader2 className="w-4 h-4 animate-spin" /> Loading analytics...</div>;

  const t = data.totals;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          ['Users', t.users, 'text-blue-400'],
          ['Videos', t.videos, 'text-red-400'],
          ['Views', formatViews(t.views), 'text-amber-400'],
          ['Likes', formatViews(t.likes), 'text-purple-400'],
          ['Comments', formatViews(t.comments), 'text-green-400'],
          ['Soundtracks', t.soundtracks, 'text-pink-400'],
          ['Pending', t.pending, 'text-amber-500'],
          ['Reports Open', t.reportsOpen, 'text-red-500'],
        ].map(([label, val, color]) => (
          <div key={label} className="bg-[#181818] border border-gray-800 rounded-xl p-4">
            <p className="text-xs text-gray-400">{label}</p>
            <p className={`text-2xl font-bold ${color}`}>{val}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-[#181818] border border-gray-800 rounded-xl p-4">
          <h3 className="font-bold text-white mb-3">Top Viewed Videos</h3>
          <div className="space-y-2">
            {data.topViewed.map(v => (
              <div key={v.id} className="flex gap-3 items-center">
                <img src={v.thumbnailUrl} className="w-16 h-10 rounded object-cover" />
                <p className="flex-1 text-xs text-gray-200 truncate">{v.title}</p>
                <span className="text-xs text-amber-400 font-semibold">{formatViews(v.views)} views</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#181818] border border-gray-800 rounded-xl p-4">
          <h3 className="font-bold text-white mb-3">Top Uploaders</h3>
          <div className="space-y-2">
            {data.topUploaders.map(u => (
              <div key={u.id} className="flex gap-3 items-center">
                <div className="w-8 h-8 rounded-full bg-red-600 flex items-center justify-center text-xs font-bold text-white">{u.name[0]}</div>
                <p className="flex-1 text-xs text-gray-200 truncate">{u.name} <span className="text-gray-500">({u.email})</span></p>
                <span className="text-xs text-purple-400 font-semibold">{u._count.videos} videos</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}



function AdminReports() {
  const [reports, setReports] = useState([]);
  const [status, setStatus] = useState('OPEN');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = async (s = status) => {
    setLoading(true);
    try {
      const res = await apiFetch(`/admin/reports?status=${s}`, { headers: authHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setReports(json.reports);
    } catch (e) { setErr(e.message); }
    finally { setLoading(false); }
  };


  useEffect(() => { load(status); }, [status]);

  const act = async (id, action) => {
   await apiFetch(`/admin/reports/${id}/${action}`, { method: 'POST', headers: authHeaders() });
    load(status);
  };

  return (
    <div>
      <div className="flex gap-2 mb-4">
        {['OPEN', 'RESOLVED', 'DISMISSED', 'ALL'].map(s => (
          <button key={s} onClick={() => setStatus(s)} className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${status === s ? 'bg-white text-black' : 'bg-[#272727] text-gray-300 hover:bg-gray-700'}`}>{s}</button>
        ))}
      </div>

      {err && <p className="text-red-400 text-sm mb-3">{err}</p>}
      {loading && <div className="flex items-center gap-2 text-gray-400 text-sm"><Loader2 className="w-4 h-4 animate-spin" /> Loading reports...</div>}
      {!loading && reports.length === 0 && <p className="text-gray-400 text-sm">No reports in this queue.</p>}

      <div className="space-y-3">
        {reports.map(r => (
          <div key={r.id} className="bg-[#181818] border border-gray-800 rounded-xl p-4">
            <div className="flex justify-between">
              <span className="text-xs px-2 py-1 rounded-full bg-amber-900/60 text-amber-300 font-semibold">{r.targetType}</span>
              <span className="text-xs text-gray-500">{new Date(r.createdAt).toLocaleString()}</span>
            </div>
            <p className="text-sm text-gray-200 mt-2">Reason: <span className="text-gray-300">{r.reason}</span></p>
            {r.reportedBy && <p className="text-xs text-gray-400 mt-1">By: {r.reportedBy.name} ({r.reportedBy.email})</p>}
            {r.reportedBy && (
  <div className="flex items-center gap-2 mt-1">
    <Avatar name={r.reportedBy.name} url={r.reportedBy.avatarUrl} size={20} />
    <span className="text-xs text-gray-400">By: {r.reportedBy.name} ({r.reportedBy.email})</span>
  </div>
)}
            {r.video && (
              <div className="mt-2 flex gap-2 items-center">
                <img src={r.video.thumbnailUrl} className="w-16 h-10 rounded object-cover" />
                <span className="text-xs text-gray-200">{r.video.title}</span>
              </div>
            )}
            {r.comment && (
              <div className="mt-2 bg-[#121212] p-2 rounded text-xs text-gray-300 italic">"{r.comment.text}"</div>
            )}

            {r.status === 'OPEN' && (
              <div className="flex gap-2 mt-3">
                <button onClick={() => act(r.id, 'resolve')} className="bg-green-600 hover:bg-green-700 text-white px-3 py-1.5 rounded-full text-xs font-semibold">Resolve</button>
                <button onClick={() => act(r.id, 'dismiss')} className="bg-[#272727] hover:bg-gray-700 text-gray-200 px-3 py-1.5 rounded-full text-xs font-semibold">Dismiss</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}


function EditVideoModal({ editingVideo, setEditingVideo, categories, onSave }) {
  const [form, setForm] = useState(() => ({
    ...editingVideo,
    title: editingVideo?.title || '',
    description: editingVideo?.description || '',
    synopsis: editingVideo?.synopsis || '',
    categoryIds: editingVideo?.categoryIds || []
  }));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!editingVideo) return;
    setForm({
      ...editingVideo,
      title: editingVideo.title || '',
      description: editingVideo.description || '',
      synopsis: editingVideo.synopsis || '',
      categoryIds: editingVideo.categoryIds || []
    });
    setErr('');
  }, [editingVideo]);

  if (!editingVideo) return null;

  const toggleCat = (id) => {
    setForm(prev => {
      const ids = prev.categoryIds || [];
      const has = ids.includes(id);
      return {
        ...prev,
        categoryIds: has ? ids.filter(x => x !== id) : [...ids, id]
      };
    });
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErr('');
    try {
      const res = await fetch(`${API}/me/videos/${form.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(form)
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not update video');
      await onSave();
      setEditingVideo(null);
    } catch (e) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[95] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <form onSubmit={save} className="bg-[#181818] border border-gray-800 rounded-xl p-6 max-w-lg w-full space-y-3 animate-pop max-h-[90vh] overflow-y-auto">
        <h2 className="text-lg font-bold text-white flex items-center gap-2">
          <Pencil className="w-5 h-5 text-red-500" /> Edit Video
        </h2>

        <div>
          <input
            required
            maxLength={120}
            value={form.title}
            onChange={(e) => setForm(prev => ({ ...prev, title: e.target.value }))}
            placeholder="Title"
            className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-sm text-gray-100"
          />
          <p className="text-[10px] text-gray-500 mt-1 text-right">{form.title.length} / 120</p>
        </div>

        <div>
          <textarea
            maxLength={1000}
            value={form.description}
            onChange={(e) => setForm(prev => ({ ...prev, description: e.target.value }))}
            placeholder="Description"
            rows={2}
            className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-sm text-gray-100"
          />
          <p className="text-[10px] text-gray-500 mt-1 text-right">{form.description.length} / 1000</p>
        </div>

        <div>
          <textarea
            maxLength={2000}
            value={form.synopsis}
            onChange={(e) => setForm(prev => ({ ...prev, synopsis: e.target.value }))}
            placeholder="Synopsis"
            rows={3}
            className="w-full bg-[#121212] border border-gray-700 p-2 rounded-lg text-sm text-gray-100"
          />
          <p className="text-[10px] text-gray-500 mt-1 text-right">{form.synopsis.length} / 2000</p>
        </div>

        <div>
          <label className="block text-xs text-gray-400 mb-1">Categories</label>
          <div className="flex flex-wrap gap-2">
            {(categories || []).map(c => {
              const active = (form.categoryIds || []).includes(c.id);
              return (
                <button
                  type="button"
                  key={c.id}
                  onClick={() => toggleCat(c.id)}
                  className={`px-3 py-1 rounded-full text-xs transition ${active ? 'bg-red-600 text-white' : 'bg-[#272727] text-gray-300 hover:bg-gray-700'}`}
                >
                  {c.name}
                </button>
              );
            })}
          </div>
        </div>

        {err && <p className="text-red-400 text-xs">{err}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setEditingVideo(null)}
            className="px-4 py-1.5 rounded-full text-sm bg-[#272727] text-gray-200 hover:bg-gray-700 transition"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-1.5 rounded-full text-sm bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition"
          >
            {saving ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      </form>
    </div>
  );
}

function PostCard({
  post,
  user,
  onReact,
  onOpenComments,
  reactionPickerOpen,
  setReactionPickerOpen,
  onDelete
}) {
  const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥'];
  const counts = {};

  if (Array.isArray(post.reactions)) {
    post.reactions.forEach(r => {
      const emoji = typeof r === 'string' ? r : r.emoji;
      if (emoji) counts[emoji] = (counts[emoji] || 0) + 1;
    });
  } else if (Array.isArray(post.myReactions) && post.myReactions.length) {
    post.myReactions.forEach(emoji => {
      counts[emoji] = (counts[emoji] || 0) + 1;
    });
  }

  return (
    <div className="bg-[#181818] border border-gray-800 rounded-2xl overflow-hidden">
      <div className="p-4 flex items-center gap-3">
        <Avatar name={post.user?.name || 'User'} url={post.user?.avatarUrl} size={40} />
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-white truncate">{post.user?.name || 'Unknown'}</p>
          <p className="text-[11px] text-gray-500">
            {post.createdAt ? new Date(post.createdAt).toLocaleString() : ''}
          </p>
        </div>
        {(user?.id === post.userId || user?.role === 'ADMIN') && (
          <button onClick={onDelete} className="text-xs text-gray-500 hover:text-red-400 transition">
            Delete
          </button>
        )}
      </div>

      {post.text && (
        <p className="px-4 pb-3 text-sm text-gray-200 whitespace-pre-wrap break-words">
          {post.text}
        </p>
      )}

      {post.media?.length > 0 && (
        <div className="px-4 pb-3 space-y-2">
          {post.media.map((m, index) => (
            <div key={m.id || `${m.url}-${index}`}>
              {m.type === 'IMAGE' && (
                <img
                  src={m.url}
                  alt={m.filename || ''}
                  className="rounded-xl max-h-[420px] w-full object-cover"
                />
              )}
              {m.type === 'VIDEO' && (
                <video
                  src={m.url}
                  controls
                  playsInline
                  className="rounded-xl w-full max-h-[420px] bg-black"
                />
              )}
              {m.type === 'AUDIO' && (
                <div className="bg-[#121212] border border-gray-800 rounded-xl p-3">
                  <p className="text-xs text-gray-400 mb-2">🎵 {m.filename || 'Audio'}</p>
                  <audio controls src={m.url} className="w-full" />
                </div>
              )}
              {m.type === 'DOCUMENT' && (
                <a
                  href={m.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 bg-[#121212] border border-gray-800 rounded-xl p-3 hover:border-gray-700 transition"
                >
                  <span className="text-xl">📎</span>
                  <span className="text-sm text-gray-200 truncate flex-1">{m.filename || 'Document'}</span>
                  <span className="text-xs text-gray-500">Download</span>
                </a>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="px-4 pb-4 flex items-center gap-2 flex-wrap">
        {Object.entries(counts).map(([emoji, count]) => (
          <button
            key={emoji}
            onClick={() => onReact(emoji)}
            className="text-xs px-2 py-1 rounded-full bg-[#121212] border border-gray-800 hover:border-gray-600 flex items-center gap-1"
          >
            {emoji} <span className="text-gray-400">{count}</span>
          </button>
        ))}

        <div className="relative ml-auto">
          <button
            onClick={() => setReactionPickerOpen(!reactionPickerOpen)}
            className="text-xs px-3 py-1.5 rounded-full bg-[#121212] border border-gray-800 hover:border-red-600 text-gray-300 transition"
          >
            😊 React
          </button>
          {reactionPickerOpen && (
            <div className="absolute bottom-full mb-2 right-0 bg-[#181818] border border-gray-700 rounded-xl shadow-2xl p-2 z-20 flex gap-1">
              {REACTIONS.map(emoji => (
                <button
                  key={emoji}
                  onClick={() => {
                    onReact(emoji);
                    setReactionPickerOpen(false);
                  }}
                  className="text-xl hover:scale-125 transition p-1"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          onClick={onOpenComments}
          className="text-xs px-3 py-1.5 rounded-full bg-[#121212] border border-gray-800 hover:border-gray-600 text-gray-300 transition"
        >
          💬 {post._count?.comments || 0} Comments
        </button>
      </div>
    </div>
  );
}

function PostCommentThread({
  comment,
  allComments,
  depth,
  replyTo,
  setReplyTo,
  replyText,
  setReplyText,
  onSubmitReply,
  onDelete,
  user
}) {
  const replies = (allComments || []).filter(c => c.parentId === comment.id);
  const indent = Math.min(depth, 4) * 20;

  return (
    <div style={{ marginLeft: indent }} className="space-y-2">
      <div className="flex gap-2">
        <Avatar name={comment.user?.name || 'User'} url={comment.user?.avatarUrl} size={28} />
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-gray-200">{comment.user?.name || 'Unknown'}</p>
          <p className="text-sm text-gray-300 break-words whitespace-pre-wrap">{comment.text}</p>
          <div className="flex gap-3 mt-1">
            <button
              onClick={() => setReplyTo(replyTo === comment.id ? null : comment.id)}
              className="text-xs text-gray-400 hover:text-red-400"
            >
              Reply
            </button>
            {(user?.id === comment.userId || user?.role === 'ADMIN') && (
              <button
                onClick={() => onDelete(comment.id)}
                className="text-xs text-gray-400 hover:text-red-400"
              >
                Delete
              </button>
            )}
          </div>
        </div>
      </div>

      {replyTo === comment.id && (
        <ReplyForm
          onSubmit={(e) => onSubmitReply(e, comment.id)}
          value={replyText}
          onChange={setReplyText}
          placeholder="Reply..."
          busy={false}
        />
      )}

      {replies.map(reply => (
        <PostCommentThread
          key={reply.id}
          comment={reply}
          allComments={allComments}
          depth={depth + 1}
          replyTo={replyTo}
          setReplyTo={setReplyTo}
          replyText={replyText}
          setReplyText={setReplyText}
          onSubmitReply={onSubmitReply}
          onDelete={onDelete}
          user={user}
        />
      ))}
    </div>
  );
}

function ReplyForm({ onSubmit, value, onChange, placeholder, busy, noMargin = false }) {
  const [emojiOpen, setEmojiOpen] = useState(false);

  return (
    <form
      onSubmit={onSubmit}
      className={`${noMargin ? '' : 'ml-6 sm:ml-11'} flex gap-2 relative mb-6`}
    >
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="flex-1 bg-transparent border-b border-gray-700 text-sm px-2 py-1 outline-none text-gray-100"
      />
      <div className="relative">
        <button
          type="button"
          onClick={() => setEmojiOpen(open => !open)}
          className="text-lg hover:scale-110 transition"
          title="Add emoji"
        >
          😊
        </button>
        {emojiOpen && (
          <EmojiPicker
            onPick={(emoji) => onChange(value + emoji)}
            onClose={() => setEmojiOpen(false)}
          />
        )}
      </div>
      <button
        type="submit"
        disabled={busy}
        className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white px-4 py-1.5 rounded-full flex items-center gap-1 text-sm"
      >
        <Send className="w-4 h-4" /> Post
      </button>
    </form>
  );
}
