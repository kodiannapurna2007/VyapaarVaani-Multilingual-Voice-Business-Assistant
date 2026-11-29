/**
 * VyapaarVaani – Backend Server (Node.js 18+, zero npm dependencies)
 * Serves index.html and provides /api/understand + /api/health
 */

'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const MODEL = 'claude-3-haiku-20240307'; // fast + cheap for structured extraction

// ─── CORS helper ────────────────────────────────────────────────────────────
function setCORSHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

// ─── JSON response helper ────────────────────────────────────────────────────
function sendJSON(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

// ─── Read request body ───────────────────────────────────────────────────────
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
      catch (e) { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

// ─── Claude API call ─────────────────────────────────────────────────────────
function callClaude(systemPrompt, userMessage) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: MODEL,
      max_tokens: 300,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    });

    const options = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
    };

    const req = https.request(ANTHROPIC_API_URL, options, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          const data = JSON.parse(Buffer.concat(chunks).toString());
          if (data.error) return reject(new Error(data.error.message));
          const text = data.content?.[0]?.text || '';
          // Extract JSON from response (may be wrapped in markdown code fences)
          const jsonMatch = text.match(/\{[\s\S]*\}/);
          if (!jsonMatch) return reject(new Error('No JSON in Claude response'));
          resolve(JSON.parse(jsonMatch[0]));
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// ─── Build Claude system prompt ──────────────────────────────────────────────
function buildSystemPrompt(language, customerNames, expenseCategories) {
  const namesStr = customerNames.length ? customerNames.join(', ') : '(none yet)';
  const catsStr = expenseCategories.join(', ');

  return `You are a business-intent extractor for VyapaarVaani, a voice assistant for small Indian shopkeepers.

LANGUAGE: ${language}

TASK: Extract structured intent from the spoken text. Return ONLY valid JSON, no explanation.

SCHEMA (always return all fields):
{
  "intent": "<one of: credit | payment | expense | sale | balance | sales_today | summary | remind | unknown>",
  "name": "<customer name exactly as in known list if matched, else as spoken, or null>",
  "amount": <integer rupees, or null>,
  "category": "<one of: goods | rent | electricity | transport | salary | other, or null>"
}

RULES:
1. Convert number words to digits: Telugu వంద=100 వేయి=1000 రెండువందలు=200 ఐదువందలు=500; Hindi सौ=100 हज़ार=1000 पाँच सौ=500 दो सौ=200; English hundred=100 thousand=1000.
2. Customer names: match against known list [${namesStr}] using fuzzy/transliteration matching. E.g. "రమేష్" = "रमेश" = "Ramesh". Use the known spelling if matched.
3. Never invent amounts or names. If unclear, set to null.
4. intent=credit → someone owes the shopkeeper. intent=payment → customer paid the shopkeeper. intent=expense → shopkeeper spent money. intent=sale → cash sale. intent=balance → check how much a customer owes. intent=sales_today → total sales today. intent=summary → full daily summary. intent=remind → send reminder to customer.
5. Expense category detection: goods/stock/items → goods; rent/shop → rent; electricity/bill/current → electricity; transport/auto/delivery → transport; salary/wages/worker → salary; else → other.
6. Known expense categories: [${catsStr}]
7. Return ONLY the JSON object, no markdown, no explanation.`;
}

// ─── Rule-based fallback parser ──────────────────────────────────────────────
function ruleParse(text, language) {
  const t = text.toLowerCase();

  // Number word → digit conversion
  const NUMBER_WORDS = {
    // Telugu
    'వంద': 100, 'రెండువందలు': 200, 'మూడువందలు': 300, 'నాలుగువందలు': 400,
    'ఐదువందలు': 500, 'ఆరువందలు': 600, 'ఏడువందలు': 700, 'ఎనిమిదివందలు': 800,
    'తొమ్మిదివందలు': 900, 'వేయి': 1000, 'రెండువేలు': 2000, 'ఐదువేలు': 5000,
    'పది': 10, 'ఇరవై': 20, 'ముప్పై': 30, 'నలభై': 40, 'యాభై': 50,
    'అరవై': 60, 'డెబ్బై': 70, 'ఎనభై': 80, 'తొంభై': 90,
    // Hindi
    'सौ': 100, 'दो सौ': 200, 'तीन सौ': 300, 'चार सौ': 400, 'पाँच सौ': 500,
    'पांच सौ': 500, 'छह सौ': 600, 'सात सौ': 700, 'आठ सौ': 800, 'नौ सौ': 900,
    'हज़ार': 1000, 'हजार': 1000, 'दो हज़ार': 2000, 'पाँच हज़ार': 5000,
    'दस': 10, 'बीस': 20, 'तीस': 30, 'चालीस': 40, 'पचास': 50,
    'साठ': 60, 'सत्तर': 70, 'अस्सी': 80, 'नब्बे': 90,
    // English
    'hundred': 100, 'thousand': 1000, 'ten': 10, 'twenty': 20, 'thirty': 30,
    'forty': 40, 'fifty': 50, 'sixty': 60, 'seventy': 70, 'eighty': 80, 'ninety': 90,
  };

  let amount = null;
  // Try digit extraction first
  const digitMatch = t.match(/\d+/);
  if (digitMatch) amount = parseInt(digitMatch[0], 10);
  // Then word-based
  if (!amount) {
    for (const [word, val] of Object.entries(NUMBER_WORDS)) {
      if (t.includes(word)) { amount = val; break; }
    }
  }

  // Intent keywords
  const INTENTS = {
    credit: {
      te: ['బాకీ', 'అప్పు', 'ఉధారు', 'క్రెడిట్', 'రాయండి', 'లిఖించు'],
      hi: ['उधार', 'बाकी', 'क्रेडिट', 'लिखो', 'दर्ज'],
      en: ['credit', 'owe', 'udhar', 'khata', 'add credit'],
    },
    payment: {
      te: ['చెల్లించాడు', 'ఇచ్చాడు', 'పేమెంట్', 'తిరిగి ఇచ్చాడు', 'కట్టాడు'],
      hi: ['दिया', 'चुकाया', 'भुगतान', 'पेमेंट', 'वापस दिया'],
      en: ['paid', 'payment', 'received', 'returned'],
    },
    expense: {
      te: ['ఖర్చు', 'వ్యయం', 'కొన్నాను', 'కొన్నాం', 'చెల్లించాను'],
      hi: ['खर्च', 'खर्चा', 'खरीदा', 'भुगतान किया'],
      en: ['expense', 'spent', 'paid for', 'bought'],
    },
    sale: {
      te: ['అమ్మాను', 'అమ్మకం', 'సేల్', 'విక్రయం'],
      hi: ['बेचा', 'बिक्री', 'सेल'],
      en: ['sale', 'sold', 'cash sale'],
    },
    balance: {
      te: ['ఎంత బాకీ', 'ఎంత ఇవ్వాలి', 'బ్యాలెన్స్', 'బాకీ ఎంత'],
      hi: ['कितना बाकी', 'कितना देना है', 'बैलेंस'],
      en: ['balance', 'how much', 'owes'],
    },
    sales_today: {
      te: ['ఈరోజు అమ్మకాలు', 'మొత్తం అమ్మకాలు', 'ఈరోజు సేల్స్'],
      hi: ['आज की बिक्री', 'कुल बिक्री', 'आज का सेल'],
      en: ["today's sales", 'total sales', 'sales today'],
    },
    summary: {
      te: ['సారాంశం', 'రిపోర్ట్', 'సమరి', 'ఈరోజు లెక్క'],
      hi: ['सारांश', 'रिपोर्ट', 'आज का हिसाब'],
      en: ['summary', 'report', 'today summary'],
    },
    remind: {
      te: ['గుర్తు చేయండి', 'రిమైండర్', 'మెసేజ్ పంపండి'],
      hi: ['याद दिलाओ', 'रिमाइंडर', 'संदेश भेजो'],
      en: ['remind', 'reminder', 'send message'],
    },
  };

  let intent = 'unknown';
  const langKey = language === 'te-IN' ? 'te' : language === 'hi-IN' ? 'hi' : 'en';
  for (const [intentKey, kw] of Object.entries(INTENTS)) {
    const keywords = [...(kw.te || []), ...(kw.hi || []), ...(kw.en || [])];
    if (keywords.some((k) => t.includes(k.toLowerCase()))) {
      intent = intentKey;
      break;
    }
  }

  // Expense category
  let category = null;
  const CAT_KW = {
    goods: ['సరుకు', 'stock', 'goods', 'items', 'सामान', 'माल', 'खरीद'],
    rent: ['అద్దె', 'rent', 'किराया'],
    electricity: ['కరెంట్', 'electricity', 'bill', 'बिजली', 'current'],
    transport: ['రవాణా', 'transport', 'auto', 'delivery', 'परिवहन'],
    salary: ['జీతం', 'salary', 'wages', 'तनख्वाह', 'मजदूरी'],
  };
  for (const [cat, kws] of Object.entries(CAT_KW)) {
    if (kws.some((k) => t.includes(k.toLowerCase()))) { category = cat; break; }
  }
  if (intent === 'expense' && !category) category = 'other';

  return { intent, name: null, amount, category };
}

// ─── Validate Claude output ───────────────────────────────────────────────────
const VALID_INTENTS = new Set(['credit','payment','expense','sale','balance','sales_today','summary','remind','unknown']);
const VALID_CATEGORIES = new Set(['goods','rent','electricity','transport','salary','other',null]);

function validateResult(obj) {
  if (typeof obj !== 'object' || obj === null) return false;
  if (!VALID_INTENTS.has(obj.intent)) return false;
  if (obj.amount !== null && (typeof obj.amount !== 'number' || obj.amount < 0 || obj.amount > 10000000)) return false;
  if (!VALID_CATEGORIES.has(obj.category)) return false;
  return true;
}

// ─── Main request handler ────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  setCORSHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const reqUrl = new URL(req.url, `http://localhost`);
  const pathname = reqUrl.pathname;

  // Health check
  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJSON(res, 200, {
      status: 'ok',
      hasApiKey: !!ANTHROPIC_API_KEY,
      model: MODEL,
      timestamp: new Date().toISOString(),
    });
  }

  // Text-to-speech fallback (for PCs with no Telugu/Hindi voice installed)
  if (req.method === 'GET' && pathname === '/api/tts') {
    const q = (reqUrl.searchParams.get('q') || '').slice(0, 200);
    const tl = (reqUrl.searchParams.get('lang') || 'te').replace(/[^a-z-]/gi, '').slice(0, 5);
    if (!q) return sendJSON(res, 400, { error: 'q is required' });
    try {
      const ttsUrl = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=' +
        encodeURIComponent(tl) + '&q=' + encodeURIComponent(q);
      const r = await fetch(ttsUrl, { headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://translate.google.com/' } });
      if (!r.ok) throw new Error('TTS upstream ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=86400' });
      return res.end(buf);
    } catch (e) {
      console.error('TTS error:', e.message);
      return sendJSON(res, 502, { error: 'tts failed' });
    }
  }

  // Intent understanding endpoint
  if (req.method === 'POST' && pathname === '/api/understand') {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJSON(res, 400, { error: 'Invalid request body' });
    }

    const { text, language = 'te-IN', customerNames = [], expenseCategories = [] } = body;

    if (!text || typeof text !== 'string' || text.trim().length === 0) {
      return sendJSON(res, 400, { error: 'text is required' });
    }

    // Try Claude first
    if (ANTHROPIC_API_KEY) {
      try {
        const systemPrompt = buildSystemPrompt(language, customerNames, expenseCategories);
        const result = await callClaude(systemPrompt, text.trim());
        if (validateResult(result)) {
          result._source = 'claude';
          return sendJSON(res, 200, result);
        }
      } catch (e) {
        console.error('Claude API error:', e.message);
        // Fall through to rule-based
      }
    }

    // Fallback: rule-based parser
    const fallback = ruleParse(text, language);
    fallback._source = 'rule';
    return sendJSON(res, 200, fallback);
  }

  // Serve index.html for all other GET requests
  if (req.method === 'GET') {
    const filePath = path.join(__dirname, 'index.html');
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        return res.end('index.html not found');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
    return;
  }

  res.writeHead(405);
  res.end('Method Not Allowed');
});

server.listen(PORT, () => {
  console.log(`\n🕉  VyapaarVaani server running on http://localhost:${PORT}`);
  console.log(`   API key: ${ANTHROPIC_API_KEY ? '✅ set' : '❌ missing – rule-based fallback active'}`);
  console.log(`   Model  : ${MODEL}\n`);
});