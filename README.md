# Rahveer Sahayak — AI Voice Copilot for Road Crash Bystanders (PoC)

> **Emergency Bystander Legal Assurance · Structured First-Aid Triage · Parallel 112 Dispatch · Digital Good Samaritan Confirmation**

---

## 1. Theme

**Road Safety, Emergency Medical Response & Civic Empowerment (India)**  
Aligned with India's **Good Samaritan Law** (*Section 134A, Motor Vehicles (Amendment) Act, 2019*) and **MoRTH / 112 ERSS** emergency response goals to convert hesitant bystanders into confident first responders during the Golden Hour.

---

## 2. Problem Definition

India records over **1.5 lakh road crash fatalities annually**, and a large share of preventable deaths happen during the **Golden Hour** due to delayed medical care and untrained handling. Even when bystanders witness a crash, three critical barriers stop them from helping:

1. **Fear of Police & Legal Harassment**: Many citizens do not know they are legally protected under India's Good Samaritan Law and fear police detention, court appearances, or hospital payment demands.
2. **Panic & Lack of First-Aid Knowledge**: Untrained bystanders freeze or accidentally worsen spinal/bleeding injuries (e.g., lifting victims into cars, removing helmets, giving water, or failing to apply direct pressure / CPR).
3. **Fragmented Dispatch & No Proof of Help**: Calling emergency services, explaining exact crash coordinates, and proving one's Good Samaritan status afterward is slow and stressful.

---

## 3. Solution Overview

**Rahveer Sahayak** is a voice-first AI copilot proof-of-concept that a bystander calls immediately after witnessing a road crash:

1. **Immediate Good Samaritan Legal Assurance**: On the very first second of the call, the copilot reassures the caller that they have full legal immunity under *Section 134A of the Motor Vehicles (Amendment) Act, 2019* (no liability, no forced detention, no hospital payment obligation).
2. **Structured Triage State Machine**: Walks the caller step-by-step through a calm, deterministic ABC-inspired triage sequence (**Conscious? → Breathing? → Heavy Bleeding?**) and returns plain-language, clinically safe first-aid steps tailored to the victim's condition—plus follow-up handling (water, helmet, moving victim, deterioration to CPR).
3. **Parallel 112 & Hospital Alert**: As soon as triage starts, a mock dispatch module logs a simulated **112 ERSS ambulance dispatch** (simulated GPS coordinates, unit ID, ETA, and nearest trauma hospital pre-arrival alert) to a local JSON store without delaying voice instructions.
4. **Post-Call Timestamped Digital Confirmation**: Once the call ends, the caller receives a verifiable, timestamped **Good Samaritan Digital Confirmation** (`GS-...`) referencing the call ID, 112 dispatch ID, crash coordinates, and Section 134A legal protection.

---

## 4. How It Works

### Architecture Diagram

```mermaid
flowchart LR
    Caller["Bystander Phone UI / Telephony (public/index.html)"] -->|"POST /call (transcript + location)"| Server["Express API Server (src/server.js)"]

    subgraph Pipeline["Voice & Triage Pipeline"]
        Server --> STT["Seam 1: STT Adapter\n(src/pipelineSeams.js)\nMock Text -> Bhashini / Whisper"]
        STT --> NLU["Seam 2: NLU / LLM Adapter\n(RuleBasedResponder -> Gemini / Sarvam AI)"]
        NLU --> FSM["Deterministic Triage State Machine\n(src/triageStateMachine.js)"]
        FSM --> TTS["Seam 3: TTS Adapter\n(src/pipelineSeams.js)\nBrowser Speech -> Bhashini / ElevenLabs"]
    end

    Server -->|"Parallel Async Alert"| Dispatch["Mock 112 Dispatch Service\n(src/dispatchService.js)"]
    Dispatch -->|"Persists JSON"| LocalDB[("Local Dispatch Log\ndata/dispatches.json")]
    FSM -->|"On Call End"| Cert["Timestamped Digital Confirmation\n(Section 134A Receipt)"]
    TTS -->|"JSON Response: prompt + guidance + dispatch"| Caller
```

### Triage State Machine Flow

```text
INIT
  ├── Speaks Good Samaritan Law protection + triggers parallel 112 dispatch
  └── Asks Q1: "Is the injured person conscious?" ──▶ AWAITING_CONSCIOUS
         ├── Yes / No ──▶ AWAITING_BREATHING ("Are they breathing normally?")
         │      ├── No  ──▶ GUIDANCE_ACTIVE [CRITICAL_CARDIAC_RESPIRATORY: Hands-Only CPR]
         │      └── Yes ──▶ AWAITING_BLEEDING ("Any heavy/spurting bleeding?")
         │             ├── Yes ──▶ GUIDANCE_ACTIVE [URGENT_HEMORRHAGE: Direct Pressure]
         │             └── No
         │                  ├── Conscious=Yes ──▶ GUIDANCE_ACTIVE [STABLE_MONITOR: Do Not Move]
         │                  └── Conscious=No  ──▶ GUIDANCE_ACTIVE [HIGH_AIRWAY_MONITOR]
         └── Unclear ──▶ Re-prompts gently without advancing state
CALL_ENDED
  └── Issues timestamped Good Samaritan Digital Confirmation (GS-...)
```

---

## 5. Setup and Run Instructions

### Prerequisites
- **Node.js** `v18+` (tested on `v22.23.5`) and **npm**
- No external API keys or cloud services required

### One-Command Run
```bash
npm install
npm start
```

Open your browser to **http://localhost:3000** to use the simulated phone call UI.

### API Endpoints
- `POST /call` — Turn-by-turn simulated voice endpoint (`{ callId, transcript, location, action }`)
- `GET /dispatches` — Lists all simulated 112 ambulance dispatches logged to `data/dispatches.json`
- `GET /confirmation/:callId` — Retrieves the post-call Good Samaritan digital confirmation
- `GET /health` — Service health check

---

## 6. Data & Components Used

| File | Purpose |
| :--- | :--- |
| [src/server.js](src/server.js) | Express server wiring `/call`, `/dispatches`, `/confirmation/:callId`, `/health`, and static UI |
| [src/triageStateMachine.js](src/triageStateMachine.js) | Finite state machine (`TriageSessionManager`), Good Samaritan legal text, first-aid playbook, and digital confirmation generator |
| [src/pipelineSeams.js](src/pipelineSeams.js) | Explicit plug-in seams for **STT** (Bhashini/Whisper), **LLM** (Gemini/Sarvam AI), and **TTS** (Bhashini/ElevenLabs) |
| [src/dispatchService.js](src/dispatchService.js) | Parallel mock 112 ERSS + nearest hospital dispatcher writing to `data/dispatches.json` |
| [public/index.html](public/index.html) | Minimal simulated smartphone call UI communicating strictly with `POST /call` (with optional Web Speech API voice toggle) |
| [tests/triage.test.js](tests/triage.test.js) | Automated end-to-end tests covering all three triage branches, dispatch logging, unclear input handling, and confirmation |
| `data/dispatches.json` | Runtime-generated local JSON store of simulated ambulance dispatches (git-ignored) |

---

## 7. Results / Test Cases

Run the automated test suite using Node's built-in test runner:

```bash
npm test
```

Verified test cases in `tests/triage.test.js` (`4 passed, 0 failed`):

1. **Branch 1 — Bleeding Victim (`bleeding`)**:
   - Verifies Good Samaritan assurance & parallel `ERSS-112-*` dispatch on call start, `conscious = yes` → `breathing = yes` → `bleeding = yes` progression, `URGENT_HEMORRHAGE` direct-pressure guidance, local JSON dispatch priority update, and `GS-*` timestamped digital confirmation on call end.
2. **Branch 2 — Not Breathing Victim (`not_breathing`)**:
   - Verifies `conscious = no` → `breathing = no` immediately activates `CRITICAL_CARDIAC_RESPIRATORY` Hands-Only CPR guidance (`100 to 120` compressions/min, center of chest).
3. **Branch 3 — Conscious and Fine (`conscious_and_fine`)**:
   - Verifies `conscious = yes` → `breathing = yes` → `bleeding = no` activates `STABLE_MONITOR` stabilization guidance (do not move victim, do not remove helmet, do not give water).
4. **Unclear Input Handling**:
   - Verifies panicked/ambiguous bystander speech re-prompts gently in `AWAITING_CONSCIOUS` without prematurely advancing the state machine.

---

## 8. Team

| Name | Role | Notes |
| :--- | :--- | :--- |
| **Shaurya Yadav** | Team Leader | Confirmed |
| **Samentha Massey** | Team Member | Confirmed |
| **Sudhanshu** | Team Member | Confirmed |
| *[Teammate 4]* | Team Member | *Pending confirmation / fill in if needed* |
