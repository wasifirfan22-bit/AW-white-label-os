import assert from 'node:assert';
import fs from 'node:fs';
const ids=['first-agent','send-demo','connect-widget','phone-numbers','payments','landing-page'];
for(const id of ids){const p=`src/assets/videos/${id}.ts`;assert.ok(fs.existsSync(p),p);const t=fs.readFileSync(p,'utf8');assert.ok(t.includes('data:video/mp4;base64,'),p);assert.ok(t.length>100000&&t.length<1_500_000,`${p} size ${t.length}`);}
const dash=fs.readFileSync('src/views/Dashboard.tsx','utf8');
assert.ok(dash.includes('TUTORIAL_VIDEOS.map'));
assert.ok(!dash.includes('Videos are Setup pending'));
assert.ok(dash.includes('id="phone-numbers"')&&dash.includes('id="payments"')&&dash.includes('id="landing-page"'));
assert.ok(!fs.readFileSync('src/views/AIHome.tsx','utf8').includes('id="first-agent"'), 'tutorial block off first screen');
assert.ok(!fs.readFileSync('src/components/AgentStudio.tsx','utf8').includes('id="connect-widget"'), 'tutorial off Connect');
console.log('tutorial-videos ok');
