// Reference-simple pass (2026-12-24): first screen empty, slim agent
// header + one-row tabs, light 12-item sidebar, chat-first build one
// question at a time, trimmed Agent tab, two-card SMS & Transfer,
// one-card Integrations, chatbot builder on the real site (no fake
// sample), Connect four cards + one-field existing-number modal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const home = read('src/views/AIHome.tsx');
const dash = read('src/views/Dashboard.tsx');
const studio = read('src/components/AgentStudio.tsx');
const css = read('src/styles.css');

test('home: greeting + input + 3 build pills, nothing below', () => {
  for (const gone of ['AI checking', 'Talk to Ava', 'ai-orb', 'ai-status', 'first-agent']) {
    assert.ok(!home.includes(gone), `home still shows ${gone}`);
  }
  assert.ok(home.includes('ai-account-menu'), 'identity/Logout in small account menu');
  assert.ok(home.includes('Advanced Dashboard'), 'Advanced Dashboard pill kept');
});

test('chat-first build asks one question at a time, editor pre-filled', () => {
  assert.ok(home.includes("formStep === 'agent'"), 'agent-name question step');
  assert.ok(home.includes("formStep === 'website'"), 'website question step');
  assert.ok(home.includes("formStep === 'goal'"), 'goal question step');
  assert.ok(home.includes('What should we call your agent?'), 'one question wording');
});

test('sidebar: 12 items max, extras inside account menu', () => {
  const nav = dash.slice(dash.indexOf('NAV_SECTIONS'), dash.indexOf('];', dash.indexOf('NAV_SECTIONS')));
  for (const gone of ['Referrals', 'Help Videos']) {
    assert.ok(!nav.includes(gone), `${gone} still a main sidebar item`);
  }
  assert.ok(dash.includes('side-account-menu'), 'account menu exists');
  assert.ok(!dash.includes('side-advanced'), 'duplicate Advanced Dashboard row removed');
});

test('agent header slim, tabs one small row', () => {
  assert.ok(studio.includes('studio-topbar'), 'slim header row');
  for (const label of ['>Dialer<', '>Advanced<', '>Test Link<', "'Publish'"]) {
    assert.ok(studio.includes(label), `header button ${label}`);
  }
  assert.ok(css.includes('.tabs { flex-wrap: nowrap'), 'tabs nowrap one row');
});

test('agent tab trimmed, backend kept', () => {
  for (const gone of ['Voice Goal (purpose', 'Chatbot Goal (purpose', "API Keys (seller", 'aria-label="LLM Model"']) {
    assert.ok(!studio.includes(gone), `agent tab still shows ${gone}`);
  }
  assert.ok(!studio.includes('Setup pending'), 'no Setup pending in studio seller view');
  assert.ok(studio.includes('voiceGoal'), 'voice goal state kept behind the scenes');
  assert.ok(studio.includes('llmModel'), 'model state kept behind the scenes');
});

test('SMS & Transfer two cards, one add button each', () => {
  assert.ok(studio.includes('Transfer to a human'));
  assert.ok(studio.includes('Text follow-ups'));
  assert.ok(studio.includes('+ Add transfer number'));
  assert.ok(studio.includes('+ Add text follow-up'));
});

test('integrations one card browse-or-describe', () => {
  assert.ok(studio.includes('+ Browse all apps'));
  assert.ok(studio.includes('What should your agent do?'));
  assert.ok(!studio.includes('Caller details'), 'caller details card removed from integrations');
});

test('chatbot builder: real site full-width, no fake sample', () => {
  assert.ok(studio.includes('chatbot-builder'), 'builder layout');
  assert.ok(studio.includes('chatbot-left'), 'slim left panel');
  assert.ok(studio.includes('Autofill from website'));
  assert.ok(studio.includes('Chatbot enabled'), 'one enable toggle');
  for (const gone of ['Sample site', 'preview-site-hero', 'Widget demo</button>\n              <button className="btn small ghost" onClick={() => { setPreviewMessages']) {
    assert.ok(!studio.includes(gone), `fake sample still present: ${gone}`);
  }
  assert.ok(studio.includes('blocks embedding'), 'clean line when site blocks embedding');
});

test('connect four cards + one-field existing-number modal', () => {
  for (const card of ['Phone Number', 'Connect Chatbot', 'Share / Demo Link', 'Agent Access']) {
    assert.ok(studio.includes(`<h3>${card}</h3>`), `connect card ${card}`);
  }
  assert.ok(studio.includes('Connect existing number'));
  assert.ok(studio.includes('onConnectExistingNumber'), 'modal saves through real handler');
  assert.ok(dash.includes('advanced-phone-billing'), 'wallet/rates behind Advanced details');
});

test('agents list + empty states clean', () => {
  assert.ok(dash.includes('No agents yet.'));
  assert.ok(!dash.includes('Watch the video guide'), 'video guide button off agents list');
  assert.ok(studio.includes('No conversations yet.'));
});
