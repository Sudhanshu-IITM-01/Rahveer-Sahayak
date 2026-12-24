/**
 * pipelineSeams.js
 *
 * Explicit integration seams showing where real-world telephony/AI components
 * plug into the Rahveer Sahayak voice pipeline without changing core triage
 * state-machine guarantees or parallel 112 dispatch logic.
 *
 * Production Voice Pipeline:
 *   Caller Audio (SIP / Exotel / Twilio / 112)
 *     -> [SEAM 1: STT] Speech-to-Text (Bhashini ASR / Whisper / Google STT)
 *     -> [SEAM 2: LLM/NLU] Intent extraction + empathetic multilingual phrasing
 *     -> [CORE] Deterministic Triage State Machine + Parallel 112 Dispatch
 *     -> [SEAM 3: TTS] Text-to-Speech (Bhashini TTS / ElevenLabs / Google TTS)
 *     -> Caller Audio Stream
 */

/**
 * SEAM 1: Speech-to-Text (STT) Adapter
 * ---------------------------------------------------------------------------
 * Replace this mock pass-through with a real streaming ASR provider:
 *   - Bhashini ULCA ASR (supports 22 Indian languages + Indian-accented English)
 *   - OpenAI Whisper / Faster-Whisper (low-latency local/cloud transcription)
 *   - Google Cloud Speech-to-Text (telephony_model, en-IN / hi-IN)
 *
 * @param {object} input
 * @param {string} [input.transcript] - Simulated text transcript from PoC client/API
 * @param {Buffer|string} [input.audioChunk] - Raw PCM/Opus audio bytes in production
 * @param {string} [input.languageCode='en-IN'] - Detected/selected language code
 * @returns {Promise<{ text: string, languageCode: string, sttProvider: string, confidence: number }>}
 */
async function transcribeAudioSeam({ transcript = '', audioChunk = null, languageCode = 'en-IN' }) {
  // REAL STT HOOK:
  // if (audioChunk) {
  //   const asrResult = await bhashiniAsrClient.transcribe(audioChunk, { languageCode });
  //   return { text: asrResult.text, languageCode: asrResult.lang, sttProvider: 'bhashini-asr', confidence: asrResult.confidence };
  // }

  return {
    text: String(transcript || '').trim(),
    languageCode,
    sttProvider: 'mock-text-transcript-seam',
    confidence: 1.0,
  };
}

/**
 * SEAM 2: LLM / NLU Triage Decision & Phrasing Adapter
 * ---------------------------------------------------------------------------
 * Replace or augment `RuleBasedIntentClassifier` with a real LLM (e.g. Gemini,
 * Sarvam AI, OpenAI) via structured JSON output:
 *   - Input: conversation history, current triage state, expected question, caller text
 *   - Output: { answer: 'yes' | 'no' | 'unclear' | 'follow_up', followUpTopic?: string, empatheticPrefix?: string }
 *
 * IMPORTANT SAFETY DESIGN:
 *   Keep the finite state machine (`triageStateMachine.js`) as the authoritative
 *   clinical guardrail so an LLM never hallucinates unsafe medical advice or skips
 *   the Good Samaritan Law assurance / 112 dispatch.
 */
class RuleBasedResponder {
  constructor() {
    this.providerName = 'rule-based-state-machine';
  }

  /**
   * Classifies a caller's spoken turn into a structured triage polarity or follow-up topic.
   *
   * REAL LLM HOOK:
   *   Replace body with an LLM call using structured JSON schema:
   *   const llmResult = await geminiClient.generateStructured({
   *     system: "Extract triage polarity (yes/no/unclear) from panicked Indian bystander speech...",
   *     state: expectedQuestion,
   *     transcript: text
   *   });
   *
   * @param {string} text
   * @param {string} state
   * @returns {{ polarity: 'yes'|'no'|'unclear', followUpTopic: string|null, emergencyChange: string|null }}
   */
  classifyTurn(text, state) {
    const normalized = String(text || '')
      .toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!normalized) {
      return { polarity: 'unclear', followUpTopic: null, emergencyChange: null };
    }

    // Detect explicit emergency state changes during active guidance
    const emergencyChange = detectEmergencyEscalation(normalized);

    // Detect common bystander follow-up questions & call-end intents
    const followUpTopic = detectFollowUpTopic(normalized);

    // Phrase-level negation checks MUST run before positive checks
    // e.g., "not conscious", "not breathing", "no bleeding", "saans nahi"
    const negativePatterns = [
      /\b(no|nope|nah|nahi|na|not|never|none|nothing)\b/,
      /\b(unconscious|unresponsive|fainted|passed out|behosh|not waking|not moving|not responding)\b/,
      /\b(not breathing|no breath|stopped breathing|saans nahi|cant breathe|cannot breathe)\b/,
      /\b(no bleeding|not bleeding|no blood|khoon nahi)\b/,
      /\b(didnt|dont|isnt|arent|doesnt|cant|cannot|wont)\b/,
    ];

    // Special case: "no bleeding" when asked about bleeding is NO,
    // whereas "there is bleeding" / "heavy bleeding" / "bleeding a lot" is YES.
    if (state === 'AWAITING_BLEEDING') {
      if (/\b(no bleeding|not bleeding|no blood|no wound|none|nahi|no)\b/.test(normalized)) {
        return { polarity: 'no', followUpTopic, emergencyChange };
      }
      if (/\b(bleeding|blood|khoon|hemorrhage|cut|wound|spurting|oozing|soaking|yes|haan|ha|yeah|yep|badly|lot)\b/.test(normalized)) {
        return { polarity: 'yes', followUpTopic, emergencyChange };
      }
    }

    if (state === 'AWAITING_BREATHING') {
      if (/\b(not breathing|no breath|stopped breathing|isnt breathing|arent breathing|saans nahi|cant breathe|cannot breathe|no|nahi|nope|none)\b/.test(normalized)) {
        return { polarity: 'no', followUpTopic, emergencyChange };
      }
      if (/\b(breathing|breath|saans|chest rising|chest is moving|yes|haan|ha|yeah|yep|ok|fine|normal|shallow|gasping)\b/.test(normalized)) {
        // Note: "gasping" (agonal breathing) in cardiac arrest can be dangerous; flag if explicitly mentioned,
        // otherwise treat clear breathing confirmation as yes.
        if (/\b(gasping|barely|not really)\b/.test(normalized)) {
          return { polarity: 'no', followUpTopic, emergencyChange };
        }
        return { polarity: 'yes', followUpTopic, emergencyChange };
      }
    }

    if (state === 'AWAITING_CONSCIOUS') {
      if (/\b(unconscious|unresponsive|fainted|passed out|behosh|not conscious|not responding|not waking|not moving|no|nahi|nope)\b/.test(normalized)) {
        return { polarity: 'no', followUpTopic, emergencyChange };
      }
      if (/\b(conscious|awake|talking|speaking|moving|eyes open|groaning|fine|okay|ok|yes|haan|ha|yeah|yep|responding|alert)\b/.test(normalized)) {
        return { polarity: 'yes', followUpTopic, emergencyChange };
      }
    }

    for (const pattern of negativePatterns) {
      if (pattern.test(normalized)) {
        return { polarity: 'no', followUpTopic, emergencyChange };
      }
    }

    const positivePatterns = [
      /\b(yes|yeah|yep|yup|haan|ha|ji|ok|okay|fine|conscious|awake|breathing|bleeding|blood)\b/,
    ];
    for (const pattern of positivePatterns) {
      if (pattern.test(normalized)) {
        return { polarity: 'yes', followUpTopic, emergencyChange };
      }
    }

    return { polarity: 'unclear', followUpTopic, emergencyChange };
  }

  /**
   * Optional phrasing hook: in production an LLM can localize/simplify the
   * deterministic guidance into Hindi/Tamil/Kannada/etc. while preserving clinical steps.
   */
  async formatPrompt({ spokenPrompt }) {
    // REAL LLM PHRASING HOOK:
    // return await llmTranslator.localize(spokenPrompt, { tone: 'calm-reassuring', targetLang });
    return spokenPrompt;
  }
}

function detectFollowUpTopic(normalized) {
  if (/\b(end call|hang up|bye|ambulance arrived|ambulance is here|paramedics arrived|done|finish|stop call)\b/.test(normalized)) {
    return 'END_CALL';
  }
  if (/\b(water|drink|paani|pani|juice|food)\b/.test(normalized)) {
    return 'WATER_FOOD';
  }
  if (/\b(helmet|gear)\b/.test(normalized)) {
    return 'HELMET';
  }
  if (/\b(move|lift|car|auto|shift|carry|pick up)\b/.test(normalized)) {
    return 'MOVE_VICTIM';
  }
  if (/\b(police|case|court|trouble|arrest|hospital bill|money|pay|legal|protection|good samaritan)\b/.test(normalized)) {
    return 'LEGAL_PROTECTION';
  }
  if (/\b(ambulance|where|eta|how long|hospital|112|location)\b/.test(normalized)) {
    return 'AMBULANCE_ETA';
  }
  return null;
}

function detectEmergencyEscalation(normalized) {
  if (/\b(stopped breathing|not breathing|no breath|saans nahi)\b/.test(normalized)) {
    return 'NOT_BREATHING';
  }
  if (/\b(started bleeding|heavy bleeding|bleeding|lots of blood|khoon)\b/.test(normalized) &&
      !/\b(no bleeding|not bleeding|stopped bleeding)\b/.test(normalized)) {
    return 'BLEEDING';
  }
  return null;
}

/**
 * SEAM 3: Text-to-Speech (TTS) Adapter
 * ---------------------------------------------------------------------------
 * Replace with a real low-latency Indian-voice TTS provider:
 *   - Bhashini TTS / AI4Bharat Indic-TTS
 *   - Google Cloud TTS (en-IN-Wavenet / hi-IN-Neural2)
 *   - ElevenLabs Flash v2.5
 *
 * @param {string} text
 * @param {object} [options]
 * @returns {Promise<{ ttsProvider: string, audioUrl: string|null, spokenText: string }>}
 */
async function synthesizeSpeechSeam(text, options = {}) {
  // REAL TTS HOOK:
  // const audioStream = await bhashiniTtsClient.synthesize(text, { voice: options.voice || 'calm-female-en-IN' });
  // return { ttsProvider: 'bhashini-tts', audioUrl: audioStream.url, spokenText: text };

  return {
    ttsProvider: 'browser-webspeech-or-text-seam',
    audioUrl: null,
    spokenText: text,
    voiceHint: options.languageCode || 'en-IN',
  };
}

module.exports = {
  transcribeAudioSeam,
  RuleBasedResponder,
  synthesizeSpeechSeam,
};
