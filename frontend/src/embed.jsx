import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

function EmbedPlayer() {
  const [video, setVideo] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const id = window.location.pathname.split('/').pop();
    if (!id) return setError('No video id');
    fetch(`${API}/videos/${id}/embed`)
      .then(r => r.json())
      .then(data => {
        if (data.error) setError(data.error);
        else setVideo(data);
      })
      .catch(e => setError(e.message));
  }, []);

  if (error) {
    return <div style={{ color: '#999', padding: 20, fontFamily: 'sans-serif' }}>Video unavailable: {error}</div>;
  }
  if (!video) {
    return <div style={{ color: '#666', padding: 20 }}>Loading...</div>;
  }

  const watchUrl = `${window.location.origin}/?v=${video.id}`;

  return (
    <div className="embed-wrap">
      <video
        src={video.videoUrl}
        poster={video.thumbnailUrl}
        controls
        autoPlay
        playsInline
      />
      <a href={watchUrl} target="_blank" rel="noreferrer" className="embed-brand">
        ▶ Soldout.com
      </a>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(<EmbedPlayer />);