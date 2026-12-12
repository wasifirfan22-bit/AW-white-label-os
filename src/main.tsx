import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initGeminiStatus, isGeminiProxyConfigured } from './lib/gemini';
import './styles.css';

// App-load status check against the server endpoint without exposing any keys.
void initGeminiStatus().then((status) => {
  console.info(
    `[Gemini] status: ${status}, Supabase proxy configured: ${isGeminiProxyConfigured()}`,
  );
});

createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
