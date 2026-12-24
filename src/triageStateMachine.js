const crypto = require('crypto');
const { RuleBasedResponder } = require('./pipelineSeams');

const STATES = {
  INIT: 'INIT',
  AWAITING_CONSCIOUS: 'AWAITING_CONSCIOUS',
  AWAITING_BREATHING: 'AWAITING_BREATHING',
  AWAITING_BLEEDING: 'AWAITING_BLEEDING',
  GUIDANCE_ACTIVE: 'GUIDANCE_ACTIVE',
  CALL_ENDED: 'CALL_ENDED',
};

const TRIAGE_OUTCOMES = {
  NOT_BREATHING: 'not_breathing',
  BLEEDING: 'bleeding',
  CONSCIOUS_AND_FINE: 'conscious_and_fine',
  UNCONSCIOUS_BREATHING: 'unconscious_breathing',
};

const GOOD_SAMARITAN_ASSURANCE = {
  lawReference: 'Section 134A, Motor Vehicles (Amendment) Act, 2019 (India)',
  spokenSummary:
    'You are 100% legally protected under India’s Good Samaritan Law. You cannot be held liable, detained by police, or forced to pay hospital bills. Stay calm—I am alerting 112 ambulance now while I guide you.',
  rights: [
    'No civil or criminal liability for helping an accident victim in good faith.',
    'Police cannot detain you or force you to disclose personal details.',
    'Hospitals must provide immediate emergency care without demanding payment or registration from you.',
    'You will receive a timestamped digital confirmation after this call.',
  ],
};

const GUIDANCE_PLAYBOOK = {
  [TRIAGE_OUTCOMES.NOT_BREATHING]: {
    branch: TRIAGE_OUTCOMES.NOT_BREATHING,
    priority: 'CRITICAL_CARDIAC_RESPIRATORY',
    headline: 'CRITICAL: Start Hands-Only CPR Immediately',
    spokenPrompt:
      'Listen carefully—because they are not breathing, start Hands-Only CPR right now. Lay them flat on their back on a firm surface. Place the heel of one hand in the center of their chest, put your other hand on top, lock your elbows, and push hard and fast—about 2 compressions every second. Do not stop until the 112 ambulance crew takes over. Keep me on speaker.',
    steps: [
      'Lay the injured person flat on their back on a firm surface.',
      'Place the heel of one hand in the center of the chest (between the nipples) and lock your other hand on top.',
      'Push hard and fast—about 5 cm deep at 100 to 120 compressions per minute (2 pushes per second).',
      'Let the chest rise completely between pushes. Do NOT stop until 112 paramedics arrive.',
      'If another bystander is nearby, ask them to wave down the ambulance at the roadside.',
    ],
  },
  [TRIAGE_OUTCOMES.BLEEDING]: {
    branch: TRIAGE_OUTCOMES.BLEEDING,
    priority: 'URGENT_HEMORRHAGE',
    headline: 'URGENT: Control Heavy Bleeding',
    spokenPrompt:
      'Take a clean cloth, dupatta, or shirt and press firmly directly onto the bleeding wound. Keep pressing steadily without lifting the cloth. If blood soaks through, place another cloth on top—do not remove the first one. Do not pull out anything stuck in the wound, and keep the person lying still until the 112 ambulance arrives.',
    steps: [
      'Expose the wound area carefully without twisting the victim’s neck or back.',
      'Press firmly and directly on the wound using a clean cloth, dupatta, handkerchief, or shirt.',
      'Maintain continuous firm pressure. If the cloth soaks through, add another layer on top—never remove the bottom cloth.',
      'Do NOT pull out any embedded glass, metal, or object; apply gentle pressure around it instead.',
      'Keep the victim lying flat and warm (cover with a jacket if shivering) until 112 arrives.',
    ],
  },
  [TRIAGE_OUTCOMES.CONSCIOUS_AND_FINE]: {
    branch: TRIAGE_OUTCOMES.CONSCIOUS_AND_FINE,
    priority: 'STABLE_MONITOR',
    headline: 'STABLE: Stabilize, Do Not Move, and Monitor',
    spokenPrompt:
      'Good—they are conscious, breathing, and have no heavy bleeding. Do NOT move them or remove a helmet unless there is immediate danger like fire or oncoming traffic, because hidden neck or internal injuries are common. Keep them calm and still, do not give water or food, and watch for dizziness until 112 arrives.',
    steps: [
      'Keep them still—do NOT lift them into a private vehicle or move them unless threatened by fire, fuel leak, or traffic.',
      'Do NOT remove a motorcycle helmet if they are breathing normally.',
      'Do NOT give water, tea, or food in case surgery or anesthesia is needed.',
      'Reassure them calmly and watch for warning signs of shock: dizziness, pale skin, confusion, or worsening pain.',
      'Place hazard triangles or ask another bystander to slow down approaching traffic.',
    ],
  },
  [TRIAGE_OUTCOMES.UNCONSCIOUS_BREATHING]: {
    branch: TRIAGE_OUTCOMES.UNCONSCIOUS_BREATHING,
    priority: 'HIGH_AIRWAY_MONITOR',
    headline: 'HIGH PRIORITY: Protect Airway & Monitor Breathing',
    spokenPrompt:
      'They are unconscious but breathing, with no major bleeding. Do NOT give water or food and do not move their neck. Watch their chest continuously to make sure breathing stays steady. Only if they start vomiting or gurgling, gently roll them onto their side while keeping their head and body aligned together.',
    steps: [
      'Do NOT move their head or neck unnecessarily in case of spinal injury.',
      'Do NOT pour water on their face or give anything to drink.',
      'Stay right beside them and count breaths continuously—if breathing stops, tell me immediately to start CPR.',
      'If they begin vomiting, gently roll their whole body together onto one side (log-roll) to keep the airway clear.',
    ],
  },
};

const QUESTIONS = {
  [STATES.AWAITING_CONSCIOUS]:
    'First check: Is the injured person conscious—are their eyes open, or do they respond when you speak or tap their shoulder?',
  [STATES.AWAITING_BREATHING]:
    'Next check: Put your ear near their mouth and watch their chest for 5 seconds. Are they breathing normally?',
  [STATES.AWAITING_BLEEDING]:
    'Final check: Do you see any heavy, continuous, or spurting bleeding on their body?',
};

class TriageSessionManager {
  /**
   * @param {object} [options]
   * @param {object} [options.responder] - Pluggable LLM/NLU responder matching RuleBasedResponder interface
   */
  constructor({ responder } = {}) {
    this.responder = responder || new RuleBasedResponder();
    this.sessions = new Map();
  }

  createSession({ callId, location, callerPhone } = {}) {
    const id = callId || `RS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const now = new Date().toISOString();
    const session = {
      callId: id,
      state: STATES.INIT,
      startedAt: now,
      updatedAt: now,
      endedAt: null,
      location: normalizeLocation(location),
      callerPhone: callerPhone || 'Anonymous-Bystander',
      triage: {
        conscious: null,
        breathing: null,
        bleeding: null,
        outcome: null,
        priority: null,
      },
      dispatch: null,
      confirmation: null,
      transcriptHistory: [],
    };
    this.sessions.set(id, session);
    return session;
  }

  getSession(callId) {
    return this.sessions.get(callId) || null;
  }

  attachDispatch(callId, dispatchRecord) {
    const session = this.sessions.get(callId);
    if (session) {
      session.dispatch = dispatchRecord;
    }
  }

  /**
   * Advances the triage state machine by one voice/text turn.
   *
   * @param {object} params
   * @param {string} [params.callId]
   * @param {string} [params.transcript]
   * @param {object|string} [params.location]
   * @param {string} [params.action] - Optional explicit action ('start' | 'end')
   */
  async processTurn({ callId, transcript = '', location = null, action = null } = {}) {
    let session = callId ? this.getSession(callId) : null;
    const isNewCall = !session || action === 'start';

    if (!session) {
      session = this.createSession({ callId, location });
    } else if (location) {
      session.location = normalizeLocation(location);
    }

    const cleanTranscript = String(transcript || '').trim();
    const now = new Date().toISOString();
    session.updatedAt = now;

    if (cleanTranscript) {
      session.transcriptHistory.push({
        role: 'bystander',
        text: cleanTranscript,
        timestamp: now,
      });
    }

    // Handle explicit call end or already-ended session
    if (session.state === STATES.CALL_ENDED && action !== 'start') {
      return this._finalizeCall(
        session,
        'This call has already ended. Press "Start New Call" if you need live guidance again, or show your Good Samaritan confirmation below.'
      );
    }
    if (action === 'end') {
      return this._finalizeCall(session, 'Thank you for stepping up as a Rahveer. Your digital Good Samaritan confirmation is ready below.');
    }

    // Initial turn: Good Samaritan Law assurance + Question 1 (Conscious?)
    if (session.state === STATES.INIT) {
      session.state = STATES.AWAITING_CONSCIOUS;
      const prompt = `${GOOD_SAMARITAN_ASSURANCE.spokenSummary} ${QUESTIONS[STATES.AWAITING_CONSCIOUS]}`;
      const formattedPrompt = await this.responder.formatPrompt({ spokenPrompt: prompt, state: session.state });

      session.transcriptHistory.push({
        role: 'assistant',
        text: formattedPrompt,
        timestamp: now,
      });

      return this._buildResponse(session, {
        isNewCall,
        prompt: formattedPrompt,
        firstAidGuidance: null,
        expectedInput: 'conscious_status',
        quickReplies: ['Yes, they are conscious and talking', 'No, they are unconscious'],
      });
    }

    // Classify the caller's response using the pluggable responder seam
    const classification = this.responder.classifyTurn(cleanTranscript, session.state);

    // Allow ending the call from any active state
    if (classification.followUpTopic === 'END_CALL') {
      return this._finalizeCall(
        session,
        'Glad help has arrived. You are protected under Section 134A of the Motor Vehicles Act. Here is your timestamped Good Samaritan confirmation.'
      );
    }

    let prompt = '';
    let firstAidGuidance = null;
    let expectedInput = null;
    let quickReplies = [];

    if (session.state === STATES.AWAITING_CONSCIOUS) {
      if (classification.polarity === 'yes') {
        session.triage.conscious = true;
        session.state = STATES.AWAITING_BREATHING;
        prompt = `Okay, they are conscious. ${QUESTIONS[STATES.AWAITING_BREATHING]}`;
        expectedInput = 'breathing_status';
        quickReplies = ['Yes, breathing normally', 'No, struggling or not breathing'];
      } else if (classification.polarity === 'no') {
        session.triage.conscious = false;
        session.state = STATES.AWAITING_BREATHING;
        prompt = `Understood—they are unconscious. Do not shake their neck. ${QUESTIONS[STATES.AWAITING_BREATHING]}`;
        expectedInput = 'breathing_status';
        quickReplies = ['Yes, chest is rising', 'No, they are not breathing'];
      } else {
        prompt =
          'I want to be sure so I give the right guidance: tap their shoulder gently and ask "Can you hear me?" Do they open their eyes or move?';
        expectedInput = 'conscious_status';
        quickReplies = ['Yes, responding', 'No, unconscious'];
      }
    } else if (session.state === STATES.AWAITING_BREATHING) {
      if (classification.polarity === 'no') {
        session.triage.breathing = false;
        session.triage.outcome = TRIAGE_OUTCOMES.NOT_BREATHING;
        session.triage.priority = GUIDANCE_PLAYBOOK[TRIAGE_OUTCOMES.NOT_BREATHING].priority;
        session.state = STATES.GUIDANCE_ACTIVE;
        firstAidGuidance = GUIDANCE_PLAYBOOK[TRIAGE_OUTCOMES.NOT_BREATHING];
        prompt = firstAidGuidance.spokenPrompt;
        expectedInput = 'follow_up_or_end';
        quickReplies = ['Ambulance has arrived (End Call)', 'Should I remove helmet?', 'Where is the ambulance?'];
      } else if (classification.polarity === 'yes') {
        session.triage.breathing = true;
        session.state = STATES.AWAITING_BLEEDING;
        prompt = `Good, they are breathing. ${QUESTIONS[STATES.AWAITING_BLEEDING]}`;
        expectedInput = 'bleeding_status';
        quickReplies = ['Yes, heavy bleeding', 'No heavy bleeding'];
      } else {
        prompt =
          'Please look closely at their chest and stomach for 5 seconds—is the chest rising up and down, or can you feel breath on your cheek?';
        expectedInput = 'breathing_status';
        quickReplies = ['Yes, breathing', 'No, not breathing'];
      }
    } else if (session.state === STATES.AWAITING_BLEEDING) {
      if (classification.polarity === 'yes') {
        session.triage.bleeding = true;
        session.triage.outcome = TRIAGE_OUTCOMES.BLEEDING;
        session.triage.priority = GUIDANCE_PLAYBOOK[TRIAGE_OUTCOMES.BLEEDING].priority;
        session.state = STATES.GUIDANCE_ACTIVE;
        firstAidGuidance = GUIDANCE_PLAYBOOK[TRIAGE_OUTCOMES.BLEEDING];
        prompt = firstAidGuidance.spokenPrompt;
        expectedInput = 'follow_up_or_end';
        quickReplies = ['Ambulance has arrived (End Call)', 'Cloth is soaked with blood', 'Can I give water?'];
      } else if (classification.polarity === 'no') {
        session.triage.bleeding = false;
        const outcome = session.triage.conscious
          ? TRIAGE_OUTCOMES.CONSCIOUS_AND_FINE
          : TRIAGE_OUTCOMES.UNCONSCIOUS_BREATHING;
        session.triage.outcome = outcome;
        session.triage.priority = GUIDANCE_PLAYBOOK[outcome].priority;
        session.state = STATES.GUIDANCE_ACTIVE;
        firstAidGuidance = GUIDANCE_PLAYBOOK[outcome];
        prompt = firstAidGuidance.spokenPrompt;
        expectedInput = 'follow_up_or_end';
        quickReplies = ['Ambulance has arrived (End Call)', 'Can I give water?', 'Where is the ambulance?'];
      } else {
        prompt =
          'Take a quick look from head to legs—is blood pooling on the road or soaking rapidly through their clothes?';
        expectedInput = 'bleeding_status';
        quickReplies = ['Yes, heavy bleeding', 'No bleeding'];
      }
    } else if (session.state === STATES.GUIDANCE_ACTIVE) {
      const followUp = this._handleActiveGuidanceTurn(session, classification, cleanTranscript);
      prompt = followUp.prompt;
      firstAidGuidance = followUp.firstAidGuidance;
      expectedInput = 'follow_up_or_end';
      quickReplies = ['Ambulance has arrived (End Call)', 'Where is the ambulance?', 'Police/legal question'];
    }

    const formattedPrompt = await this.responder.formatPrompt({ spokenPrompt: prompt, state: session.state });
    session.transcriptHistory.push({
      role: 'assistant',
      text: formattedPrompt,
      timestamp: now,
    });

    return this._buildResponse(session, {
      isNewCall: false,
      prompt: formattedPrompt,
      firstAidGuidance,
      expectedInput,
      quickReplies,
    });
  }

  _handleActiveGuidanceTurn(session, classification, cleanTranscript) {
    // Emergency deterioration handling during active call
    if (classification.emergencyChange === 'NOT_BREATHING') {
      session.triage.breathing = false;
      session.triage.outcome = TRIAGE_OUTCOMES.NOT_BREATHING;
      session.triage.priority = GUIDANCE_PLAYBOOK[TRIAGE_OUTCOMES.NOT_BREATHING].priority;
      const guidance = GUIDANCE_PLAYBOOK[TRIAGE_OUTCOMES.NOT_BREATHING];
      return { prompt: guidance.spokenPrompt, firstAidGuidance: guidance };
    }

    if (classification.emergencyChange === 'BLEEDING') {
      session.triage.bleeding = true;
      session.triage.outcome = TRIAGE_OUTCOMES.BLEEDING;
      session.triage.priority = GUIDANCE_PLAYBOOK[TRIAGE_OUTCOMES.BLEEDING].priority;
      const guidance = GUIDANCE_PLAYBOOK[TRIAGE_OUTCOMES.BLEEDING];
      return { prompt: guidance.spokenPrompt, firstAidGuidance: guidance };
    }

    const currentGuidance = session.triage.outcome ? GUIDANCE_PLAYBOOK[session.triage.outcome] : null;

    switch (classification.followUpTopic) {
      case 'WATER_FOOD':
        return {
          prompt:
            'Do NOT give water, tea, or food right now. If they are unconscious or need emergency surgery, liquid can cause choking. Just moisten their lips if they are fully awake and asking.',
          firstAidGuidance: currentGuidance,
        };
      case 'HELMET':
        return {
          prompt:
            'Do NOT remove a motorcycle helmet if they are breathing normally—removing it can worsen a neck injury. Only unbuckle the chin strap gently if it is blocking breathing or they are vomiting.',
          firstAidGuidance: currentGuidance,
        };
      case 'MOVE_VICTIM':
        return {
          prompt:
            'Do NOT move the victim or lift them into a car unless there is immediate danger like fire, leaking fuel, or oncoming vehicles. Wait for the 112 ambulance stretcher team.',
          firstAidGuidance: currentGuidance,
        };
      case 'LEGAL_PROTECTION':
        return {
          prompt:
            'Do not worry about police questioning or hospital payments. Under Section 134A of India’s Motor Vehicles Act, Good Samaritans cannot be detained or forced to pay. When you end this call, you will get an official timestamped confirmation.',
          firstAidGuidance: currentGuidance,
        };
      case 'AMBULANCE_ETA': {
        const eta = session.dispatch?.etaMinutes ? `${session.dispatch.etaMinutes} minutes` : 'a few minutes';
        const hospital = session.dispatch?.nearestHospital?.name || 'the nearest trauma hospital';
        return {
          prompt: `Your 112 ambulance is already dispatched (Ticket ${session.dispatch?.dispatchId || '112-ACTIVE'}) with an estimated arrival of ${eta}, and ${hospital} has been alerted. Stay on the line with me.`,
          firstAidGuidance: currentGuidance,
        };
      }
      default: {
        if (/soaked|soaking|another cloth/i.test(cleanTranscript)) {
          return {
            prompt:
              'Do NOT lift or peel off the soaked cloth—that breaks clots. Keep pressing firmly and layer a second clean cloth directly on top.',
            firstAidGuidance: currentGuidance,
          };
        }
        if (/\b(help|what do i do|what should i do|repeat|confused|panic)\b/i.test(cleanTranscript) && currentGuidance) {
          return {
            prompt: `Stay calm, I am with you. ${currentGuidance.spokenPrompt}`,
            firstAidGuidance: currentGuidance,
          };
        }
        return {
          prompt:
            'I am right here on the line with you. Continue the current steps and let me know immediately if their breathing changes or when the 112 ambulance arrives.',
          firstAidGuidance: currentGuidance,
        };
      }
    }
  }

  _finalizeCall(session, closingPrompt) {
    const endedAt = new Date().toISOString();
    session.state = STATES.CALL_ENDED;
    session.endedAt = endedAt;

    if (!session.confirmation) {
      session.confirmation = generateGoodSamaritanConfirmation(session);
    }

    session.transcriptHistory.push({
      role: 'assistant',
      text: closingPrompt,
      timestamp: endedAt,
    });

    return this._buildResponse(session, {
      isNewCall: false,
      prompt: closingPrompt,
      firstAidGuidance: session.triage.outcome ? GUIDANCE_PLAYBOOK[session.triage.outcome] : null,
      expectedInput: 'call_ended',
      quickReplies: [],
    });
  }

  _buildResponse(session, { isNewCall, prompt, firstAidGuidance, expectedInput, quickReplies }) {
    return {
      callId: session.callId,
      state: session.state,
      isNewCall,
      prompt,
      expectedInput,
      quickReplies,
      legalAssurance: GOOD_SAMARITAN_ASSURANCE,
      triage: { ...session.triage },
      firstAidGuidance,
      dispatch: session.dispatch,
      confirmation: session.confirmation,
      pipelineMeta: {
        nluProvider: this.responder.providerName,
      },
    };
  }
}

function generateGoodSamaritanConfirmation(session) {
  const confirmationId = `GS-${session.callId}-${crypto
    .createHash('sha256')
    .update(`${session.callId}:${session.endedAt}`)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase()}`;

  return {
    confirmationId,
    title: 'Rahveer Sahayak — Good Samaritan Digital Confirmation',
    issuedAt: session.endedAt || new Date().toISOString(),
    callStartedAt: session.startedAt,
    callId: session.callId,
    dispatchId: session.dispatch?.dispatchId || null,
    locationLabel: session.location?.label || 'Reported Crash Location',
    coordinates: session.location
      ? { lat: session.location.lat, lng: session.location.lng }
      : null,
    triageOutcome: session.triage.outcome || 'emergency_reported',
    legalBasis: GOOD_SAMARITAN_ASSURANCE.lawReference,
    verificationNote:
      'The holder of this digital confirmation contacted emergency services (112 / Rahveer Sahayak) in good faith at a road crash site and is entitled to full Good Samaritan legal protection against detention, harassment, civil/criminal liability, and compulsory payment.',
  };
}

function normalizeLocation(location) {
  if (!location) {
    return {
      lat: 12.9716,
      lng: 77.5946,
      label: 'Outer Ring Road Junction (Simulated Default GPS)',
      source: 'default-simulated',
    };
  }
  if (typeof location === 'string') {
    return {
      lat: 12.9716,
      lng: 77.5946,
      label: location,
      source: 'caller-text',
    };
  }
  return {
    lat: typeof location.lat === 'number' ? location.lat : 12.9716,
    lng: typeof location.lng === 'number' ? location.lng : 77.5946,
    label: location.label || `GPS (${Number(location.lat || 12.9716).toFixed(4)}, ${Number(location.lng || 77.5946).toFixed(4)})`,
    source: location.source || 'caller-gps',
  };
}

module.exports = {
  STATES,
  TRIAGE_OUTCOMES,
  GOOD_SAMARITAN_ASSURANCE,
  GUIDANCE_PLAYBOOK,
  TriageSessionManager,
  generateGoodSamaritanConfirmation,
};
