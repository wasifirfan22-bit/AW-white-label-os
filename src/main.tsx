import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { isGeminiConfigured, isGeminiProxyConfigured } from './lib/gemini';
import './styles.css';

// App-load status line (visible in the AI Studio debug panel): tells the
// next test at a glance how AI answers are wired in this build — server
// proxy first (Phase 2), platform browser key as fallback. Never logs
// any key itself.
console.info(
  `[Gemini] server proxy configured: ${isGeminiProxyConfigured()}, platform key configured: ${isGeminiConfigured()} — ${isGeminiProxyConfigured() || isGeminiConfigured() ? 'AI answers enabled' : 'keyword answers will be used'}`,
);

createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
