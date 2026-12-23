import { useEffect, useRef, useState } from 'react';

// Transcript = the step outline the video follows, shown under the
// player so the lesson works muted, on slow connections, and for
// screen readers. Keep in sync with the recorded walkthrough.
export const TUTORIAL_VIDEOS = [
  { id: 'first-agent', title: 'Create your first agent', transcript: 'Open AI Home, start a new agent, pick the business industry, add the business name and knowledge (services, prices, timings), choose the goal, then run a test call and adjust the greeting before publishing.' },
  { id: 'send-demo', title: 'Send a demo and close', transcript: 'Open Prospects, add the business, create its demo agent, copy the test link and send it to the prospect. When they reply, agree your price, send a payment link, then onboard them into their client portal.' },
  { id: 'connect-widget', title: 'Add the chatbot to a website', transcript: 'Open the client chatbot settings, set the greeting, colours and lead-capture fields, preview it live, copy the embed snippet and paste it into the website before the closing body tag. Send a test message and check the lead appears.' },
  { id: 'phone-numbers', title: 'Phone numbers and wallet', transcript: 'Open Phone Numbers, top up the wallet, buy a number once, then pay monthly rent plus per-minute usage from the wallet. Real numbers stay Setup pending until telephony is connected for your account.' },
  { id: 'payments', title: 'Payment links and client billing', transcript: 'Open Payments, create a payment link for the client and amount, send the link, and verify the receipt when it arrives. Card checkout is Setup pending; bank transfer and manual verification work today.' },
  { id: 'landing-page', title: 'Your seller landing page', transcript: 'Open your landing page settings, set your brand name, logo and colour, copy your seller link and share it. Visitors can try the sandbox demo builder and then create their business account.' },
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
  const [error, setError] = useState('');
  // Focus restore (gap-hunt 2026-12-23av): a load error re-enables
  // the button the click had disabled, and a play error unmounts
  // the focused <video> — both dropped keyboard focus to <body>,
  // so retrying meant tabbing from the top of the page. The nonce
  // refocuses the play button once it is back and enabled; it only
  // ever fires after the user's own Watch click.
  const playRef = useRef<HTMLButtonElement | null>(null);
  const [errorNonce, setErrorNonce] = useState(0);
  const failVideo = (message: string) => {
    setError(message);
    setErrorNonce((n) => n + 1);
  };
  useEffect(() => {
    if (errorNonce > 0 && !src && !loading) playRef.current?.focus();
  }, [errorNonce, src, loading]);
  if (!v) return null;
  return (
    <figure className={compact ? 'tutorial-video compact' : 'tutorial-video'}>
      {src ? (
        <video
          controls autoPlay autoFocus playsInline src={src} aria-label={v.title}
          onError={() => { setSrc(''); failVideo('The video could not play in this browser. Read the transcript below, or try again.'); }}
        />
      ) : (
        <button
          type="button"
          ref={playRef}
          className="tutorial-play"
          disabled={loading}
          onClick={async () => {
            setLoading(true);
            setError('');
            try {
              const m = await LOADERS[id]();
              if (!m.default) throw new Error('empty video');
              setSrc(m.default);
            } catch {
              failVideo('The video could not load. Check your connection and try again — the transcript below covers the same steps.');
            } finally {
              setLoading(false);
            }
          }}
        >
          {loading ? 'Loading video…' : `▶ Watch: ${v.title}`}
        </button>
      )}
      <figcaption>{v.title} — tutorial video</figcaption>
      {error && <p className="err" role="alert">{error}</p>}
      <details>
        <summary>Captions / transcript</summary>
        <p className="muted small">{v.transcript}</p>
      </details>
    </figure>
  );
}
