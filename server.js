import express from 'express';
import helmet from 'helmet';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const MAGIC_HOUR_API_KEY = process.env.MAGIC_HOUR_API_KEY;
const APP_ACCESS_TOKEN = process.env.APP_ACCESS_TOKEN;
const MAGIC_HOUR_BASE_URL = 'https://api.magichour.ai';
const MODEL = 'ltx-2.5';
const RESOLUTION = '480p';
const CREDITS_PER_SECOND = 24; // LTX-2.5 480p, audio disabled; verify current account pricing before use.

app.disable('x-powered-by');
app.use(helmet());
app.use(express.json({ limit: '32kb' }));

// Small in-memory limiter suitable for a first test deployment. For production,
// use a shared store (for example Redis) because Render instances can restart.
const requestLog = new Map();
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 20;
app.use('/api', (req, res, next) => {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const recent = (requestLog.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    return res.status(429).json({ error: 'Too many requests. Please wait one minute.' });
  }
  recent.push(now);
  requestLog.set(key, recent);
  next();
});

function requireAppToken(req, res, next) {
  // Set APP_ACCESS_TOKEN in Render before exposing the service publicly.
  if (!APP_ACCESS_TOKEN) {
    return res.status(503).json({ error: 'Server setup incomplete: APP_ACCESS_TOKEN is not configured.' });
  }
  const supplied = req.get('authorization') || '';
  if (supplied !== `Bearer ${APP_ACCESS_TOKEN}`) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }
  next();
}

function validPrompt(prompt) {
  return typeof prompt === 'string' && prompt.trim().length >= 5 && prompt.trim().length <= 4000;
}

function normalizeAspectRatio(value) {
  return ['16:9', '9:16', '1:1'].includes(value) ? value : null;
}

function normalizeDuration(value) {
  const n = Number(value);
  // LTX-2.5 accepts integer durations from 1 to 60 seconds.
  if (!Number.isInteger(n) || n < 1 || n > 60) return null;
  return n;
}

async function magicHourRequest(path, options = {}) {
  if (!MAGIC_HOUR_API_KEY) {
    const error = new Error('MAGIC_HOUR_API_KEY is not configured on the server.');
    error.status = 503;
    throw error;
  }
  const response = await fetch(`${MAGIC_HOUR_BASE_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${MAGIC_HOUR_API_KEY}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(30_000)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; }
  catch { data = { provider_message: raw.slice(0, 1000) }; }
  if (!response.ok) {
    const error = new Error(data?.message || data?.error || `Magic Hour returned HTTP ${response.status}.`);
    error.status = response.status >= 500 ? 502 : response.status;
    error.provider = data;
    throw error;
  }
  return data;
}

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'VideoBoost AI Server', version: '1.0.0' });
});

app.post('/api/estimate', requireAppToken, (req, res) => {
  const duration = normalizeDuration(req.body?.durationSeconds);
  if (!duration) return res.status(400).json({ error: 'durationSeconds must be an integer from 1 to 60.' });
  res.json({
    model: MODEL,
    resolution: RESOLUTION,
    audio: false,
    durationSeconds: duration,
    estimatedCredits: duration * CREDITS_PER_SECOND,
    note: 'Estimate only. Confirm the current model price and your available credits in Magic Hour before generating.'
  });
});

app.post('/api/generate', requireAppToken, async (req, res) => {
  const prompt = req.body?.prompt;
  const duration = normalizeDuration(req.body?.durationSeconds);
  const aspectRatio = normalizeAspectRatio(req.body?.aspectRatio);
  const approvedCredits = Number(req.body?.approvedMaxCredits);
  const userApproved = req.body?.userApproved === true;

  if (!validPrompt(prompt)) return res.status(400).json({ error: 'Prompt must contain 5–4000 characters.' });
  if (!duration) return res.status(400).json({ error: 'durationSeconds must be an integer from 1 to 60.' });
  if (!aspectRatio) return res.status(400).json({ error: 'aspectRatio must be 16:9, 9:16, or 1:1.' });

  const estimatedCredits = duration * CREDITS_PER_SECOND;
  if (!userApproved || !Number.isInteger(approvedCredits) || approvedCredits < estimatedCredits) {
    return res.status(400).json({
      error: 'Generation not started. Explicit approval and an approvedMaxCredits value at least as high as the estimate are required.',
      estimatedCredits
    });
  }

  try {
    const created = await magicHourRequest('/v1/text-to-video', {
      method: 'POST',
      body: JSON.stringify({
        end_seconds: duration,
        style: { prompt: prompt.trim() },
        aspect_ratio: aspectRatio,
        audio: false,
        model: MODEL,
        name: 'VideoBoost AI project',
        resolution: RESOLUTION
      })
    });
    const projectId = created.id || created.project_id;
    if (!projectId || typeof projectId !== 'string') {
      return res.status(502).json({ error: 'Magic Hour response did not contain a project ID.', providerResponse: created });
    }
    res.status(202).json({
      projectId,
      status: 'queued',
      estimatedCredits,
      creditsCharged: created.credits_charged ?? null,
      message: 'Generation queued. Poll /api/status/:projectId to check progress.'
    });
  } catch (error) {
    console.error('Generation request failed:', error.message);
    res.status(error.status || 502).json({ error: error.message, provider: error.provider || undefined });
  }
});

app.get('/api/status/:projectId', requireAppToken, async (req, res) => {
  const projectId = req.params.projectId;
  if (!/^[A-Za-z0-9_-]{6,100}$/.test(projectId)) {
    return res.status(400).json({ error: 'Invalid project ID.' });
  }
  try {
    const result = await magicHourRequest(`/v1/video-projects/${encodeURIComponent(projectId)}`, { method: 'GET' });
    res.json(result);
  } catch (error) {
    console.error('Status request failed:', error.message);
    res.status(error.status || 502).json({ error: error.message, provider: error.provider || undefined });
  }
});

app.use((err, _req, res, _next) => {
  console.error('Unhandled server error:', err.message);
  if (err instanceof SyntaxError && 'body' in err) return res.status(400).json({ error: 'Invalid JSON body.' });
  res.status(500).json({ error: 'Unexpected server error.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`VideoBoost AI server listening on port ${PORT}`);
});
