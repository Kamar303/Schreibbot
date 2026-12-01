// Schreibbot – optionale KI-Korrektur erkannter Arbeitsblatt-Zeilen
// Datei im Repository ablegen als:
// supabase/functions/worksheet-ai-correct/index.ts
//
// Benötigte Supabase Function Secrets:
// OPENAI_API_KEY
// Optional: OPENAI_MODEL (Standard: gpt-4o-mini)
// SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY werden von Supabase bereitgestellt.

const corsHeaders = {
  'Access-Control-Allow-Origin': 'https://kamar303.github.io',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
};

const MAX_LINES = 90;
const MAX_LINE_CHARS = 600;
const MAX_TOTAL_CHARS = 14000;

function jsonResponse(body: unknown, status = 200, origin = 'https://kamar303.github.io') {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Access-Control-Allow-Origin': origin,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function allowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  const configured = (Deno.env.get('WORKSHEET_AI_ALLOWED_ORIGINS') || 'https://kamar303.github.io')
    .split(',').map((x) => x.trim()).filter(Boolean);
  return configured.includes(origin);
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin') || '';
  if (req.method === 'OPTIONS') {
    if (!allowedOrigin(origin)) return new Response('Origin not allowed', { status: 403 });
    return new Response('ok', { headers: { ...corsHeaders, 'Access-Control-Allow-Origin': origin } });
  }
  if (!allowedOrigin(origin)) return jsonResponse({ error: 'ORIGIN_NOT_ALLOWED', message: 'Diese Website ist nicht freigeschaltet.' }, 403);
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405, origin);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const anonKey = req.headers.get('apikey') || '';
  const authHeader = req.headers.get('authorization') || '';
  const accessToken = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!supabaseUrl || !anonKey || !accessToken) {
    return jsonResponse({ error: 'AUTH_REQUIRED', message: 'Bitte melde dich erneut an.' }, 401, origin);
  }

  // Verify the actual Supabase Auth user. Never trust a user ID supplied by the browser.
  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` },
  });
  if (!userResponse.ok) return jsonResponse({ error: 'AUTH_REQUIRED', message: 'Deine Sitzung ist abgelaufen. Bitte lade die Seite neu.' }, 401, origin);
  const user = await userResponse.json();
  if (!user?.id) return jsonResponse({ error: 'AUTH_REQUIRED' }, 401, origin);

  let payload: any;
  try { payload = await req.json(); }
  catch { return jsonResponse({ error: 'INVALID_JSON', message: 'Die Anfrage ist ungültig.' }, 400, origin); }

  const lines = payload?.lines;
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > MAX_LINES) {
    return jsonResponse({ error: 'INVALID_LINES', message: `Bitte übermittle 1 bis ${MAX_LINES} Textzeilen.` }, 400, origin);
  }
  if (!lines.every((line: unknown) => typeof line === 'string' && line.trim().length > 0 && line.length <= MAX_LINE_CHARS)) {
    return jsonResponse({ error: 'INVALID_LINE', message: 'Eine Textzeile ist leer oder länger als 600 Zeichen.' }, 400, origin);
  }
  const totalChars = lines.reduce((sum: number, line: string) => sum + line.length, 0);
  if (totalChars > MAX_TOTAL_CHARS) {
    return jsonResponse({ error: 'TEXT_TOO_LONG', message: 'Der ausgewählte Text ist für eine einzelne KI-Prüfung zu lang.' }, 413, origin);
  }

  const openAiKey = Deno.env.get('OPENAI_API_KEY') || '';
  if (!openAiKey) return jsonResponse({ error: 'AI_NOT_CONFIGURED', message: 'Der KI-Dienst ist noch nicht eingerichtet.' }, 503, origin);

  // Persistent per-user quota. The SQL function/table must be installed first.
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!serviceKey) return jsonResponse({ error: 'SERVER_CONFIG', message: 'Der serverseitige Supabase-Schlüssel fehlt.' }, 500, origin);
  const quotaResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/consume_worksheet_ai_quota`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_user_id: user.id, p_limit: 12, p_window_seconds: 86400 }),
  });
  if (!quotaResponse.ok) {
    console.error('Worksheet AI quota check failed:', await quotaResponse.text());
    return jsonResponse({ error: 'QUOTA_CHECK_FAILED', message: 'Das KI-Tageslimit konnte nicht geprüft werden. Bitte versuche es später erneut.' }, 503, origin);
  }
  const quotaAllowed = await quotaResponse.json();
  if (quotaAllowed !== true) {
    return jsonResponse({ error: 'DAILY_LIMIT_REACHED', message: 'Das KI-Limit von 12 Prüfungen innerhalb von 24 Stunden ist erreicht. Die lokale Erkennung funktioniert weiterhin.' }, 429, origin);
  }

  const model = Deno.env.get('OPENAI_MODEL') || 'gpt-4o-mini';
  const aiResponse = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${openAiKey}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      model,
      temperature: 0,
      max_completion_tokens: Math.min(6000, Math.max(500, lines.length * 55)),
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'worksheet_ocr_correction',
          strict: true,
          schema: {
            type: 'object',
            properties: { lines: { type: 'array', items: { type: 'string' } } },
            required: ['lines'],
            additionalProperties: false,
          },
        },
      },
      messages: [
        {
          role: 'system',
          content: 'Du korrigierst ausschließlich eindeutige OCR-Erkennungsfehler in deutschen oder fremdsprachigen Arbeitsblatt-Zeilen. Löse keine Aufgaben, beantworte keine Fragen, ergänze nichts und erfinde keine Wörter. Bewahre Bedeutung, Reihenfolge, Zahlen, Formeln, Satzzeichen und Sprache. Wenn du unsicher bist, lasse die Zeile unverändert. Gib exakt dieselbe Anzahl Zeilen in derselben Reihenfolge zurück.',
        },
        { role: 'user', content: JSON.stringify({ lines }) },
      ],
    }),
  });

  if (!aiResponse.ok) {
    const detail = await aiResponse.text();
    console.error('OpenAI worksheet correction failed:', aiResponse.status, detail.slice(0, 1000));
    return jsonResponse({ error: 'AI_REQUEST_FAILED', message: 'Die KI konnte den Text gerade nicht prüfen. Die lokale Erkennung bleibt verfügbar.' }, 502, origin);
  }

  const aiData = await aiResponse.json();
  let parsed: any;
  try { parsed = JSON.parse(aiData?.choices?.[0]?.message?.content || '{}'); }
  catch { return jsonResponse({ error: 'AI_INVALID_RESPONSE', message: 'Die KI hat keine gültige Korrektur zurückgegeben.' }, 502, origin); }

  if (!Array.isArray(parsed.lines) || parsed.lines.length !== lines.length ||
      !parsed.lines.every((line: unknown) => typeof line === 'string' && line.length <= MAX_LINE_CHARS)) {
    return jsonResponse({ error: 'AI_INVALID_RESPONSE', message: 'Die KI-Antwort hatte nicht das erwartete Format.' }, 502, origin);
  }

  const corrected = parsed.lines.map((line: string, index: number) => line.trim() ? line.trim() : lines[index]);
  const correctedCount = corrected.reduce((count: number, line: string, index: number) => count + (line !== lines[index] ? 1 : 0), 0);
  return jsonResponse({ lines: corrected, checked: lines.length, corrected: correctedCount }, 200, origin);
});

