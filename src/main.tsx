import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { isGeminiConfigured, isGeminiProxyConfigured } from './lib/gemini';
import './styles.css';

// App-load status line (visible in the AI Studio debug panel): tells the
// next test at a glance how AI answers are wired in this build — server
// proxy only — there is no browser-key path. Never logs any key.
console.info(
  `[Gemini] server proxy configured: ${isGeminiProxyConfigured()} — ${isGeminiConfigured() ? 'AI answers enabled via server proxy' : 'keyword answers will be used'}`,
);

createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
