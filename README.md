# VyapaarVaani (వ్యాపార్ వాణి) – Multilingual Voice Business Assistant

A voice-first ledger for small Indian shopkeepers. Speak in **Telugu, Hindi or English** to record credit (udhar), payments, expenses and sales, and to ask for balances and daily summaries. The assistant answers in text and in voice.

- Single-page web app (`index.html`), mobile-first
- Zero-dependency Node.js backend (`server.js`, Node 18+)
- Data stays in your browser (`localStorage`)
- Optional Claude AI for better understanding, with an offline rule-based fallback

---

## Features

| Area | What you can do |
|------|-----------------|
| **Voice commands** | "Ramesh 500 credit", "Suresh paid 200", "Rent expense 5000", "Today's sales", "Summary" |
| **Languages** | Telugu (`te-IN`), Hindi (`hi-IN`), English (`en-IN`) |
| **Confirmation flow** | Assistant reads the action back and listens for yes / no before saving |
| **Screens** | Home, Dashboard, Customers, Transactions, History, Settings |
| **Customer matching** | Fuzzy and transliteration matching (e.g. రమేష్ = रमेश = Ramesh) |
| **Text always shown** | Every reply is also displayed on screen, so it is useful even without sound |
| **Repeat** | "Repeat" button / command replays the last reply |

### Supported intents

`credit` · `payment` · `expense` · `sale` · `balance` · `sales_today` · `summary` · `remind` · `unknown`

Expense categories: `goods`, `rent`, `electricity`, `transport`, `salary`, `other`.

---

## Project structure

```
.
├── index.html   # Full frontend (UI, speech recognition, speech output, local storage)
├── server.js    # Static server + /api/understand + /api/tts + /api/health
└── README.md
```

---

## Requirements

- **Node.js 18 or newer** (uses the built-in `fetch`)
- **Google Chrome or Microsoft Edge** (speech recognition needs the Web Speech API)
- Internet connection (speech recognition in Chrome is online; the server voice fallback and Claude also need it)
- Microphone permission for `localhost`

---

## Quick start

```bash
# 1. Go to the project folder
cd path/to/vyapaarvaani

# 2. (Optional) enable Claude AI understanding
#    Windows PowerShell:
$env:ANTHROPIC_API_KEY="your-key-here"
#    macOS / Linux:
export ANTHROPIC_API_KEY="your-key-here"

# 3. Start the server
node server.js

# 4. Open in Chrome or Edge
http://localhost:3000
```

Without an API key the app still works, using the built-in rule-based parser.

Optional: set a different port with `PORT=4000 node server.js`.

---

## API endpoints

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/` | Serves `index.html` |
| `GET` | `/api/health` | Status, whether an API key is set, model name |
| `POST` | `/api/understand` | Converts spoken text into structured intent |
| `GET` | `/api/tts?lang=te&q=...` | Speech audio fallback when no local voice exists (max 200 chars per call) |

### `POST /api/understand`

Request:

```json
{
  "text": "రమేష్ కి ఐదువందలు బాకీ రాయండి",
  "language": "te-IN",
  "customerNames": ["Ramesh", "Suresh"],
  "expenseCategories": ["goods", "rent", "electricity", "transport", "salary", "other"]
}
```

Response:

```json
{ "intent": "credit", "name": "Ramesh", "amount": 500, "category": null, "_source": "claude" }
```

`_source` is `claude` when the AI answered, or `rule` when the fallback parser was used.

---

## How voice output works

1. If your PC has a matching installed voice (for example `te-IN`), the browser's built-in speech is used.
2. If not, the app plays a voice streamed from the server through `/api/tts`, so Telugu works without installing anything.
3. If that also fails, it tries the browser's default voice as a last resort.

Open the browser console (F12) and look for `TTS:` lines to see which path was used.

> **Note:** `/api/tts` uses Google Translate's unofficial audio endpoint. It is fine for development and demos, but it can change or be rate-limited. For production, install a proper voice or use a paid text-to-speech service.

### Installing a Telugu voice on Windows (optional)

**Settings → Time & language → Speech → Add voices → Telugu (India)**, then restart Chrome. Microsoft Edge already includes online Telugu voices.

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Text shows but no sound | Hard-refresh (Ctrl+Shift+R); check tab and system volume; check console for `TTS:` messages |
| Still silent in Chrome | Open the app in Edge, or install the Telugu voice in Windows |
| `/api/tts` fails (502) | Server has no internet, or the upstream endpoint is blocked |
| Mic does not work | Allow microphone for `localhost` (lock icon in the address bar); use Chrome or Edge |
| Voice command not understood | Speak clearly and close to the mic; check the selected language in the header and Settings |
| Claude not used | Start the server with `ANTHROPIC_API_KEY` set; `/api/health` shows `hasApiKey` |
| Old page still showing | Hard-refresh to clear the cached script |

Check which voices your browser has, in the console:

```javascript
speechSynthesis.getVoices().map(v => v.name + ' | ' + v.lang)
```

---

## Data and privacy

- Customers, transactions and settings are stored in the browser's `localStorage` (`vv_customers`, `vv_lang`, `vv_shop`, `vv_speed`, `vv_fallback`). Clearing browser data erases them.
- Spoken text is sent to `/api/understand`. If an API key is set, that text is sent to Anthropic's API for intent extraction.
- Browser speech recognition is processed by the browser vendor (Google for Chrome).

---

## Changelog

### Voice fix
- Fixed silent speech: the app no longer falls back to an unrelated English voice for Telugu/Hindi text.
- Fixed the `speechBusy` deadlock: callbacks from cancelled speech are now ignored, so one cancelled utterance cannot reset the next one.
- Added a short delay between cancel and speak (Chrome drops speech started in the same tick).
- Added server-side voice fallback `/api/tts`.
- Fixed yes/no auto-listen after the confirmation question (now uses a custom `vv-speech-end` event).
- Relaxed the speech-recognition confidence check, since Chrome often reports `0` for Telugu.

---

## Tech notes

- Model used for understanding: `claude-3-haiku-20240307` (set in `server.js` as `MODEL`)
- No npm packages; no build step
- CORS is open (`*`) for local development; restrict it before deploying publicly

---

