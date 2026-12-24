const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { createApp } = require('../src/server');
const { STATES, TRIAGE_OUTCOMES } = require('../src/triageStateMachine');

async function startTestServer() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rahveer-test-'));
  const dispatchLogPath = path.join(tmpDir, 'dispatches.json');
  const { app } = createApp({ dispatchLogPath });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function postCall(body) {
    const res = await fetch(`${baseUrl}/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200);
    return res.json();
  }

  async function cleanup() {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  return { baseUrl, postCall, dispatchLogPath, cleanup };
}

test('Branch 1: Bleeding victim receives hemorrhage control guidance, Good Samaritan assurance, dispatch, and digital confirmation', async () => {
  const ctx = await startTestServer();
  try {
    // Turn 1: Start call -> legal assurance + conscious question + parallel dispatch
    const turn1 = await ctx.postCall({
      action: 'start',
      location: { lat: 12.9172, lng: 77.6229, label: 'Silk Board Junction' },
    });
    assert.equal(turn1.state, STATES.AWAITING_CONSCIOUS);
    assert.match(turn1.prompt, /Good Samaritan Law/i);
    assert.match(turn1.prompt, /conscious/i);
    assert.ok(turn1.dispatch, 'Expected parallel ambulance dispatch on call start');
    assert.match(turn1.dispatch.dispatchId, /^ERSS-112-/);

    // Turn 2: Conscious = yes -> asks breathing
    const turn2 = await ctx.postCall({ callId: turn1.callId, transcript: 'Yes, he is awake and groaning' });
    assert.equal(turn2.state, STATES.AWAITING_BREATHING);
    assert.match(turn2.prompt, /breathing/i);

    // Turn 3: Breathing = yes -> asks bleeding
    const turn3 = await ctx.postCall({ callId: turn1.callId, transcript: 'Yes he is breathing normally' });
    assert.equal(turn3.state, STATES.AWAITING_BLEEDING);
    assert.match(turn3.prompt, /bleeding/i);

    // Turn 4: Bleeding = yes -> bleeding guidance
    const turn4 = await ctx.postCall({ callId: turn1.callId, transcript: 'Yes, heavy bleeding from his leg' });
    assert.equal(turn4.state, STATES.GUIDANCE_ACTIVE);
    assert.equal(turn4.triage.outcome, TRIAGE_OUTCOMES.BLEEDING);
    assert.equal(turn4.firstAidGuidance.priority, 'URGENT_HEMORRHAGE');
    assert.match(turn4.prompt, /press firmly/i);
    assert.ok(turn4.firstAidGuidance.steps.some((s) => /clean cloth|dupatta/i.test(s)));

    // Verify dispatch was persisted to local JSON log and updated with triage priority
    const logged = JSON.parse(await fs.readFile(ctx.dispatchLogPath, 'utf8'));
    assert.equal(logged.length, 1);
    assert.equal(logged[0].callId, turn1.callId);
    assert.equal(logged[0].priority, 'URGENT_HEMORRHAGE');

    // Turn 5: End call -> timestamped Good Samaritan digital confirmation & preserved dispatch priority
    const endTurn = await ctx.postCall({ callId: turn1.callId, action: 'end' });
    assert.equal(endTurn.state, STATES.CALL_ENDED);
    assert.equal(endTurn.dispatch.priority, 'URGENT_HEMORRHAGE');
    assert.ok(endTurn.confirmation);
    assert.match(endTurn.confirmation.confirmationId, /^GS-/);
    assert.ok(Date.parse(endTurn.confirmation.issuedAt) > 0);
    assert.match(endTurn.confirmation.legalBasis, /Section 134A/i);
  } finally {
    await ctx.cleanup();
  }
});

test('Branch 2: Not breathing victim immediately triggers Hands-Only CPR guidance', async () => {
  const ctx = await startTestServer();
  try {
    const turn1 = await ctx.postCall({ action: 'start' });
    assert.equal(turn1.state, STATES.AWAITING_CONSCIOUS);

    const turn2 = await ctx.postCall({ callId: turn1.callId, transcript: 'No, she is unconscious and not responding' });
    assert.equal(turn2.state, STATES.AWAITING_BREATHING);

    const turn3 = await ctx.postCall({ callId: turn1.callId, transcript: 'No, she is not breathing at all' });
    assert.equal(turn3.state, STATES.GUIDANCE_ACTIVE);
    assert.equal(turn3.triage.outcome, TRIAGE_OUTCOMES.NOT_BREATHING);
    assert.equal(turn3.firstAidGuidance.priority, 'CRITICAL_CARDIAC_RESPIRATORY');
    assert.match(turn3.prompt, /Hands-Only CPR/i);
    assert.match(turn3.prompt, /center of their chest/i);
    assert.ok(turn3.firstAidGuidance.steps.some((s) => /100 to 120/i.test(s)));
  } finally {
    await ctx.cleanup();
  }
});

test('Branch 3: Conscious-and-fine victim receives stabilization and do-not-move guidance', async () => {
  const ctx = await startTestServer();
  try {
    const turn1 = await ctx.postCall({ action: 'start' });
    const turn2 = await ctx.postCall({ callId: turn1.callId, transcript: 'Yes, conscious and talking' });
    assert.equal(turn2.state, STATES.AWAITING_BREATHING);

    const turn3 = await ctx.postCall({ callId: turn1.callId, transcript: 'Yes, breathing fine' });
    assert.equal(turn3.state, STATES.AWAITING_BLEEDING);

    const turn4 = await ctx.postCall({ callId: turn1.callId, transcript: 'No bleeding anywhere' });
    assert.equal(turn4.state, STATES.GUIDANCE_ACTIVE);
    assert.equal(turn4.triage.outcome, TRIAGE_OUTCOMES.CONSCIOUS_AND_FINE);
    assert.equal(turn4.firstAidGuidance.priority, 'STABLE_MONITOR');
    assert.match(turn4.prompt, /Do NOT move them/i);
    assert.ok(turn4.firstAidGuidance.steps.some((s) => /helmet/i.test(s)));
    assert.ok(turn4.firstAidGuidance.steps.some((s) => /do NOT give water/i.test(s)));
  } finally {
    await ctx.cleanup();
  }
});

test('Unclear input re-prompts gracefully without advancing state prematurely', async () => {
  const ctx = await startTestServer();
  try {
    const turn1 = await ctx.postCall({ action: 'start' });
    const unclear = await ctx.postCall({ callId: turn1.callId, transcript: 'uh I am scared there is traffic everywhere' });
    assert.equal(unclear.state, STATES.AWAITING_CONSCIOUS);
    assert.match(unclear.prompt, /tap their shoulder/i);
  } finally {
    await ctx.cleanup();
  }
});
