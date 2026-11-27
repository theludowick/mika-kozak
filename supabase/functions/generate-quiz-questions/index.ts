// Retired (2026-11-27). The old question bank (menu_item_questions,
// sop_questions, general_questions) was cleared, and every question now comes
// from the content engine — training-content + _shared/questionRules.ts —
// which never writes open-answer or spot-the-mistake questions.
//
// Still deployed so older app builds that call it get a clear message rather
// than a 404. Safe to delete once no build calls it.

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-company-id',
};

Deno.serve((req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS });
  return new Response(
    JSON.stringify({ error: 'Retired — questions are now generated under Profile → Training content.' }),
    { status: 410, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } },
  );
});
