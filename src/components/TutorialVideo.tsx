import { useState } from 'react';

export const TUTORIAL_VIDEOS = [
  { id: 'first-agent', title: 'Create your first agent' },
  { id: 'send-demo', title: 'Send a demo and close' },
  { id: 'connect-widget', title: 'Add the chatbot to a website' },
  { id: 'phone-numbers', title: 'Phone numbers and wallet' },
  { id: 'payments', title: 'Payment links and client billing' },
  { id: 'landing-page', title: 'Your seller landing page' },
] as const;

// Videos load lazily on play so the main bundle stays light.
const LOADERS: Record<string, () => Promise<{ default: string }>> = {
  'first-agent': () => import('../assets/videos/first-agent'),
  'send-demo': () => import('../assets/videos/send-demo'),
  'connect-widget': () => import('../assets/videos/connect-widget'),
  'phone-numbers': () => import('../assets/videos/phone-numbers'),
  payments: () => import('../assets/videos/payments'),
  'landing-page': () => import('../assets/videos/landing-page'),
};

export function TutorialVideo({ id, compact }: { id: string; compact?: boolean }) {
  const v = TUTORIAL_VIDEOS.find((x) => x.id === id);
  const [src, setSrc] = useState('');
  const [loading, setLoading] = useState(false);
  if (!v) return null;
  return (
    <figure className={compact ? 'tutorial-video compact' : 'tutorial-video'}>
      {src ? (
        <video controls autoPlay playsInline src={src} aria-label={v.title} />
      ) : (
        <button
          type="button"
          className="tutorial-play"
          disabled={loading}
          onClick={async () => {
            setLoading(true);
            try {
              const m = await LOADERS[id]();
              setSrc(m.default);
            } finally {
              setLoading(false);
            }
          }}
        >
          {loading ? 'Loading video…' : `▶ Watch: ${v.title}`}
        </button>
      )}
      <figcaption>{v.title} — tutorial video</figcaption>
    </figure>
  );
}
