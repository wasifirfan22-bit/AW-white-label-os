import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { isGeminiConfigured } from './lib/gemini';
import './styles.css';

// App-load status line (visible in the AI Studio debug panel): tells the
// next test at a glance whether this build has a Gemini key. Never logs
// the key itself.
console.info(
  `[Gemini] API key configured: ${isGeminiConfigured()} — ${isGeminiConfigured() ? 'AI answers enabled' : 'keyword answers will be used'}`,
);

createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
