import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const JSONBIN_BASE = process.env.JSONBIN_BASE || 'https://api.jsonbin.io/v3';
const JSONBIN_API_KEY = process.env.JSONBIN_API_KEY;
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', CORS_ORIGIN);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.static(__dirname));

app.use(cors({
  origin: '*', 
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

function requireJsonbinKey() {
  if (!JSONBIN_API_KEY) {
    const err = new Error('Server is missing JSONBIN_API_KEY.');
    err.status = 500;
    throw err;
  }
}

function publicQuiz(record) {
  const quiz = { ...record };
  delete quiz.resultsKey;
  return quiz;
}

function validateQuiz(quiz) {
  if (!quiz || !Array.isArray(quiz.questions) || quiz.questions.length === 0) {
    const err = new Error('Quiz must include at least one question.');
    err.status = 400;
    throw err;
  }
  if (quiz.questions.length > 100) {
    const err = new Error('Quiz cannot have more than 100 questions.');
    err.status = 400;
    throw err;
  }
}

async function jsonbin(pathname, options = {}) {
  requireJsonbinKey();
  const headers = {
    'X-Master-Key': JSONBIN_API_KEY,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {})
  };

  const response = await fetch(`${JSONBIN_BASE}${pathname}`, {
    ...options,
    headers
  });

  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  if (!response.ok) {
    const err = new Error(data.message || `JSONBin request failed with ${response.status}.`);
    err.status = response.status;
    throw err;
  }

  return data;
}

async function createBin(name, record) {
  const data = await jsonbin('/b', {
    method: 'POST',
    headers: {
      'X-Bin-Name': name.slice(0, 128) || 'QuizForge',
      'X-Bin-Private': 'true'
    },
    body: JSON.stringify(record)
  });
  return data.metadata.id;
}

async function readBin(binId) {
  const data = await jsonbin(`/b/${encodeURIComponent(binId)}/latest`);
  return data.record;
}

async function updateBin(binId, record) {
  await jsonbin(`/b/${encodeURIComponent(binId)}`, {
    method: 'PUT',
    body: JSON.stringify(record)
  });
}

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'QuizForge.html'));
});

app.post('/api/quizzes', async (req, res, next) => {
  try {
    validateQuiz(req.body);

    const quiz = publicQuiz({
      ...req.body,
      shareId: req.body.shareId || `QZ-${Date.now().toString(36).toUpperCase()}`
    });

    let resultsBinId = quiz.resultsBinId;
    if (!resultsBinId) {
      resultsBinId = await createBin(`${quiz.title || 'Quiz'} Results`, {
        quizTitle: quiz.title || 'Quiz',
        createdAt: new Date().toISOString(),
        attempts: []
      });
    }

    quiz.resultsBinId = resultsBinId;
    const quizBinId = await createBin(quiz.title || 'Quiz', quiz);

    res.json({ id: quizBinId, resultsBinId });
  } catch (err) {
    next(err);
  }
});

app.get('/api/quizzes/:id', async (req, res, next) => {
  try {
    const quiz = await readBin(req.params.id);
    validateQuiz(quiz);
    res.json(publicQuiz(quiz));
  } catch (err) {
    next(err);
  }
});

app.get('/api/results/:id', async (req, res, next) => {
  try {
    const results = await readBin(req.params.id);
    res.json(results || { attempts: [] });
  } catch (err) {
    next(err);
  }
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    jsonbinKeyConfigured: Boolean(JSONBIN_API_KEY)
  });
});

app.put('/api/results/:id', async (req, res, next) => {
  try {
    await updateBin(req.params.id, req.body || { attempts: [] });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.post('/api/results/:id/attempts', async (req, res, next) => {
  try {
    const results = (await readBin(req.params.id)) || { attempts: [] };
    const attempts = Array.isArray(results.attempts) ? results.attempts : [];
    attempts.push(req.body);
    results.attempts = attempts;
    await updateBin(req.params.id, results);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({
    message: err.message || 'Server error'
  });
});

app.listen(PORT, () => {
  console.log(`QuizForge running on http://localhost:${PORT}`);
});
