const path = require('path');
const express = require('express');
const { TriageSessionManager, STATES } = require('./triageStateMachine');
const { MockDispatchService } = require('./dispatchService');
const { transcribeAudioSeam, synthesizeSpeechSeam } = require('./pipelineSeams');

/**
 * Creates the Express application with injectable dependencies for clean testing.
 */
function createApp({ dispatchLogPath, responder } = {}) {
  const app = express();
  const sessionManager = new TriageSessionManager({ responder });
  const dispatchService = new MockDispatchService({ logFilePath: dispatchLogPath });

  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'rahveer-sahayak',
      activeCalls: sessionManager.sessions.size,
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * POST /call
   * Turn-by-turn simulated voice endpoint.
   *
   * Request JSON:
   *   {
   *     "callId": "optional-existing-call-id",
   *     "transcript": "bystander spoken text",
   *     "location": { "lat": 12.9716, "lng": 77.5946, "label": "Silk Board Flyover" },
   *     "action": "start" | "end" (optional),
   *     "languageCode": "en-IN" (optional)
   *   }
   */
  app.post('/call', async (req, res) => {
    try {
      const { callId, transcript = '', audioChunk = null, location = null, action = null, languageCode = 'en-IN' } =
        req.body || {};

      // [SEAM 1: STT] Convert incoming audio chunk or simulated transcript to clean text
      const sttResult = await transcribeAudioSeam({ transcript, audioChunk, languageCode });

      const existingSession = callId ? sessionManager.getSession(callId) : null;
      const shouldStartDispatch = !existingSession || action === 'start';

      // [CORE + SEAM 2: LLM/StateMachine] Advance triage state machine
      // Run parallel dispatch right as triage starts without delaying voice guidance logic.
      const turnPromise = sessionManager.processTurn({
        callId,
        transcript: sttResult.text,
        location,
        action,
      });

      let turnResult;
      if (shouldStartDispatch && action !== 'end') {
        const provisionalCallId = callId || undefined;
        // Process turn first to ensure session & canonical callId exist, while kicking off dispatch immediately
        turnResult = await turnPromise;
        const session = sessionManager.getSession(turnResult.callId);

        if (session && !session.dispatch) {
          const dispatchRecord = await dispatchService.triggerParallelDispatch({
            callId: session.callId,
            location: session.location,
          });
          sessionManager.attachDispatch(session.callId, dispatchRecord);
          turnResult.dispatch = dispatchRecord;
        }
      } else {
        turnResult = await turnPromise;
      }

      // If triage just completed with a priority, sync priority back to the mock 112 CAD log
      if (turnResult.state === STATES.GUIDANCE_ACTIVE && turnResult.triage?.priority) {
        const updatedDispatch = await dispatchService.updateDispatchPriority(
          turnResult.callId,
          turnResult.triage.priority,
          turnResult.triage.outcome
        );
        if (updatedDispatch) {
          sessionManager.attachDispatch(turnResult.callId, updatedDispatch);
          turnResult.dispatch = updatedDispatch;
        }
      }

      // [SEAM 3: TTS] Prepare spoken output for telephony / browser voice synthesis
      const ttsResult = await synthesizeSpeechSeam(turnResult.prompt, { languageCode });

      res.json({
        ...turnResult,
        pipelineMeta: {
          ...turnResult.pipelineMeta,
          sttProvider: sttResult.sttProvider,
          ttsProvider: ttsResult.ttsProvider,
          languageCode: sttResult.languageCode,
        },
        tts: ttsResult,
      });
    } catch (err) {
      console.error('[POST /call] Error:', err);
      res.status(500).json({
        error: 'Failed to process call turn',
        message: err.message,
      });
    }
  });

  /**
   * GET /dispatches
   * Returns all simulated 112 ambulance dispatches logged to local JSON DB.
   */
  app.get('/dispatches', async (_req, res) => {
    try {
      const records = await dispatchService.listDispatches();
      res.json({ count: records.length, dispatches: records });
    } catch (err) {
      res.status(500).json({ error: 'Failed to read dispatches', message: err.message });
    }
  });

  /**
   * GET /confirmation/:callId
   * Fetches the timestamped Good Samaritan Digital Confirmation for a completed call.
   */
  app.get('/confirmation/:callId', (req, res) => {
    const session = sessionManager.getSession(req.params.callId);
    if (!session) {
      return res.status(404).json({ error: 'Call session not found' });
    }
    if (!session.confirmation) {
      return res.status(409).json({
        error: 'Call is still active. End the call first to issue the digital confirmation.',
      });
    }
    return res.json({ confirmation: session.confirmation });
  });

  return { app, sessionManager, dispatchService };
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const { app } = createApp();
  app.listen(PORT, () => {
    console.log(`Rahveer Sahayak PoC running at http://localhost:${PORT}`);
    console.log(`API endpoint ready at POST http://localhost:${PORT}/call`);
  });
}

module.exports = { createApp };
