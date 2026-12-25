import { createClient } from "npm:@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const J = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (x: unknown, n: number) => String(x ?? "").slice(0, n);
const MS = "=== MARKING SCHEME ===";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const serviceDb = serviceKey ? createClient(Deno.env.get("SUPABASE_URL")!, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } }) : null;

async function withAiUsage(
  userId: string,
  kind: "g" | "r",
  task: () => Promise<Response>,
): Promise<Response> {
  if (!serviceDb) {
    throw new Error("AI usage tracking is unavailable. Please contact support.");
  }

  const { data: reservationId, error: reserveError } = await serviceDb.rpc(
    "reserve_ai_usage_slot",
    { p_user_id: userId, p_kind: kind },
  );

  if (reserveError) {
    console.error("Could not reserve AI usage:", reserveError);
    throw new Error("Could not check your free-trial allowance. Please try again.");
  }

  if (reservationId == null) {
    return J({
      error: kind === "g"
        ? "Your free trial allows 10 successful exam generations in one month. Your allowance may be used up or your trial may have expired."
        : "Your free trial includes 20 AI quality checks in one month. Your allowance may be used up or your trial may have expired.",
    }, 429);
  }

  try {
    const response = await task();
    if (!response.ok) {
      await serviceDb.rpc("release_ai_usage_slot", {
        p_reservation_id: reservationId,
      });
      return response;
    }

    const { data: completed, error: completeError } = await serviceDb.rpc(
      "complete_ai_usage_slot",
      { p_reservation_id: reservationId },
    );

    if (completeError || completed !== true) {
      console.error("Could not complete AI usage reservation:", completeError);
      await serviceDb.rpc("release_ai_usage_slot", {
        p_reservation_id: reservationId,
      });
      throw new Error("The AI result could not be recorded. Please try again.");
    }

    return response;
  } catch (error) {
    const { error: releaseError } = await serviceDb.rpc(
      "release_ai_usage_slot",
      { p_reservation_id: reservationId },
    );
    if (releaseError) {
      console.error("Could not release failed AI usage reservation:", releaseError);
    }
    throw error;
  }
}

async function gem(prompt: string, json: boolean): Promise<string> {
  // 1. Try Groq first (generous free tier: 30 RPM, 6K RPD, 30K tokens/min)
  const groqKey = Deno.env.get("GROQ_API_KEY");
  if (groqKey) {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${groqKey}` },
      body: JSON.stringify({
        model: "llama-3.1-70b-versatile",
        messages: [{ role: "user", content: prompt }],
        temperature: json ? 0.2 : 0.7,
        max_tokens: 9000,
        ...(json ? { response_format: { type: "json_object" } } : {}),
      }),
    });
    if (r.ok) {
      const d = await r.json();
      const t = d.choices?.[0]?.message?.content ?? "";
      if (t.trim()) return t;
    }
  }

  // 2. Fallback to Gemini (tighter free tier: 15 RPM, 1.5K RPD)
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("Server is not set up yet (missing Gemini key).");
  const models = [Deno.env.get("GEMINI_MODEL") ?? "gemini-3.6-flash", "gemini-3.5-flash-lite"];
  let last = "";
  for (const m of models) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: json ? 0.2 : 0.7, maxOutputTokens: 9000, ...(json ? { responseMimeType: "application/json" } : {}) } }),
    });
    if (r.ok) {
      const d = await r.json();
      const t = (d.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
      if (t.trim()) return t;
      last = "Empty answer from the AI.";
    } else { last = `AI service busy or limit reached (${r.status}).`; }
  }
  throw new Error(last + " Please try again in a minute.");
}
const parse = (t: string) => { try { return JSON.parse(t.replace(/^```json|```$/gm, "").trim()); } catch { return null; } };
const keyOf = (s: string) => {
  const m: Record<string, string> = {};
  const one = /^\(?(\d{1,2})\s*[\.\):\-=]?\s*\(?([A-DTF]|True|False)\)?$/i;
  for (const ln of s.split("\n")) {
    const t = ln.trim(), x = t.match(one);
    if (x) { if (!m[x[1]]) m[x[1]] = x[2].charAt(0).toUpperCase(); continue; }
    const g = [...t.matchAll(/(?:^|\s)(\d{1,2})\s*[\.\):\-=]?\s*([A-DTF])(?=\s|$)/g)];
    if (g.length >= 4) for (const y of g) if (!m[y[1]]) m[y[1]] = y[2];
  }
  return m;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = req.headers.get("Authorization") ?? "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SB_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: { user } } = await sb.auth.getUser(auth.replace("Bearer ", ""));
    if (!user) return J({ error: "Please sign in again." }, 401);

    const b = await req.json();
    console.log("Server received:", JSON.stringify({mode: b.mode, cls: b.cls, term: b.term, nobj: b.nobj, topics: b.topics, extra: b.extra, kind: b.kind, level: b.level, format: b.format, rules: b.rules ? "yes" : "no"}, null, 2));
    const mode = b.mode === "review" || b.mode === "fix" || b.mode === "judge" ? b.mode : "generate";
    const cls = Number(b.cls), term = Number(b.term), nobj = Number(b.nobj);
    const F = b.format ?? {};
    if (mode !== "judge" && (!(cls >= 4 && cls <= 9) || ![1, 2, 3].includes(term) || !(nobj >= 5 && nobj <= 60))) return J({ error: "Invalid request." }, 400);
    const topics = (Array.isArray(b.topics) ? b.topics : []).slice(0, 40).map((t: unknown) => clean(t, 160)).filter(Boolean);
    const extra = clean(b.extra, 600);
    const xr = clean(b.rules, 3000);
    const ob = Number(F.marks_per_objective) || 1, A = Number(F.paper2_section_a_marks) || 0;
    const bn = Number(F.paper2_section_b_questions) || 0, bm = Number(F.paper2_section_b_marks_each) || 0;
    const ba = Number(F.paper2_section_b_answer) || bn;
    const ct = Number(F.critical_thinking_questions) || 0, ctm = Number(F.critical_thinking_marks_each) || 0;
    const title = clean(F.title, 90) || "EXAMINATION";
    const low = cls <= 6, tf = low ? Math.max(0, Math.min(Number(b.tf) || 0, nobj - 5)) : 0, mcq = nobj - tf;

    if (mode === "judge") {
      const variants = (Array.isArray(b.variants) ? b.variants : []).slice(0, 3);
      if (variants.length < 2) return J({ error: "Need at least two papers to judge." }, 400);
      const prompt = `You are a senior Ghanaian Computing examiner. Below are ${variants.length} versions of an exam paper for Basic ${cls}.
Judge which paper is the absolute best for a Ghanaian classroom based on:
1. Accuracy: No factual errors in Computing concepts.
2. NaCCA Alignment: Follows the curriculum and specified topics.
3. Clarity: Language is perfect for Basic ${cls} pupils.
4. Marking Scheme: The scheme is detailed and correctly matches the paper's marks.

Output ONLY a JSON object with this shape: {"best_index": 0, "reason": "Short one-sentence explanation"}. Do not write anything else.

${variants.map((v, i) => `--- PAPER ${i} ---\n${v}`).join("\n\n")}`;

      return await withAiUsage(user.id, "r", async () => {
        const response = await gem(prompt, true);
        const result = parse(response) ?? { best_index: 0, reason: "Judge could not decide; returning first variant." };
        return J(result);
      });
    }

    if (mode === "generate") {
      if (!topics.length && !extra) return J({ error: "Choose at least one taught week or add topics." }, 400);
      const lv = ["Easier", "Mixed", "Harder"].includes(b.level) ? b.level : "Mixed";
      const lay = `LAYOUT RULES (strict, plain text only):
- Do NOT write a cover page, school name, ministry, Ghana Education Service, any organisation name, date or the words "Basic Education Certificate". Start directly with the first heading.
- Write every heading in CAPITAL LETTERS on its own line, with marks in brackets, for example: PAPER 2 – ESSAY [60 MARKS]. Put any instruction in normal sentences on the line directly under the heading.
- One question or part per line: "1." then "(a)", "(b)"; put the marks at the end of the line like [3 marks].
- Objective options on separate lines: A. B. C. D.
- Tables: each row on its own line starting with |, cells separated by |, first row is the header.
- Programming code: put it between a line [CODE] and a line [/CODE].
- You cannot draw pictures. Prefer questions answerable from text, code or tables. If a picture is truly needed write one line such as [Insert Figure 1: describe the picture the teacher should insert] and make the question answerable from that description.
- No markdown symbols such as asterisks or hashes.`;
      let spec = "", style = "";
      const objH = bn || A ? (low ? `SECTION A – OBJECTIVE TEST [${nobj * ob} MARKS]` : `PAPER 1 – OBJECTIVE TEST [${nobj * ob} MARKS]`) : `OBJECTIVE TEST [${nobj * ob} MARKS]`;
      const objS = `${objH}: ${nobj} items, ${ob} mark(s) each. ${tf ? `Items 1 to ${mcq} are multiple-choice with options A to D and exactly one correct answer. Items ${mcq + 1} to ${nobj} are TRUE OR FALSE statements: write each as "n. statement" and tell pupils to write T or F; about half should be false; each statement must test real understanding, not trivia.` : `All are multiple-choice, options A to D, exactly one correct answer.`} Spread across the topics. Difficulty: ${lv}.\n`;
      if (low) {
        style = "You are an experienced Ghanaian primary-school Computing teacher setting a simple, clear paper for Basic " + cls + " pupils (NaCCA curriculum). Keep wording short and age-appropriate. Written questions are plain recall: define, list a stated number of items, give examples, differentiate between two things. No long scenarios and no pictures.";
        spec = objS;
        if (bn) spec += `SECTION B – ESSAY [${ba * bm} MARKS]: exactly ${bn} questions numbered 1 to ${bn}; instruction line "Answer ${ba} questions only." Each question is worth exactly ${bm} marks with parts (a) to (c) whose whole-number marks add up to ${bm}.\n`;
      } else {
        style = "You are an experienced Ghanaian Computing teacher and examiner who follows the NaCCA Computing curriculum and the BECE paper style.";
        if (bn || A) {
          spec = `The paper has two papers, written in this order: PAPER 2 first, then PAPER 1.\nPAPER 2 – ESSAY [${A + ba * bm} MARKS]\n`;
          if (A) spec += `SECTION A – PRACTICAL SKILLS [${A} MARKS]: Question 1, COMPULSORY, one scenario-based practical-skills question with parts (a) onward whose marks add up to exactly ${A}. Base it on a code listing, a spreadsheet table, a flowchart or algorithm task, or a short scenario.\n`;
          if (bn) spec += `SECTION B – GENERAL KNOWLEDGE IN COMPUTING [${ba * bm} MARKS]: instruction "Answer only ${ba} questions from this section. All questions carry equal marks." Exactly ${bn} questions numbered 2 to ${bn + 1}. Every question is worth exactly ${bm} marks with 3 or 4 parts, whole-number marks adding up to ${bm} (for example 2, 4 and 6, or 4, 4 and 4, or 3, 3, 3 and 3). Use define, state, list, differentiate, explain, steps, and short scenario questions where the candidate takes a role in a Ghanaian setting.\n`;
          spec += objS;
        } else spec = objS;
        if (ct) spec += `After the objectives, ${ct} critical-thinking scenario questions, each worth ${ctm} marks with parts (a) and (b) of ${ctm / 2} marks each.\n`;
      }
      const prompt = `${style}
Write a ${b.kind === "mock" ? "Basic 9 mock examination" : title} for Basic ${cls}, ${b.kind === "mock" ? "using Basic 7 to 9 content" : "Term " + term}, Computing. Time allowed: ${clean(F.duration, 40)}.
Cover ONLY these taught topics, nothing else:
${topics.map((t: string) => "- " + t).join("\n")}
${extra ? "Additional taught topics: " + extra : ""}

Structure:
${spec}
${lay}
Rules:
- Use local Ghanaian names and everyday Ghanaian settings; never repeat a name within the paper.
- Questions must be age-appropriate, clear, factually correct and answerable from the taught topics. Every question must have a correct answer. No trick questions, no current-affairs trivia.
- Write the question paper first. Then write one line exactly: ${MS}
- Then the marking scheme: the objective key written one per line as "1. B" (use "26. T" or "26. F" for True or False items), then clear marking points for EVERY written part of EVERY question (all ${bn || ""} questions, including those not chosen), using the style "(Any 3 for 3 marks)" or "(Any 2 x 2 = 4 marks)" where several answers are possible. Marks must add up exactly.
${xr}`;
      return await withAiUsage(user.id, "g", async () => {
        const text = await gem(prompt, false);
        return J({ text });
      });
    }

    const text = clean(b.text, 40000);
    if (text.length < 200) return J({ error: "There is no paper to check yet." }, 400);
    return await withAiUsage(user.id, "r", async () => {
    if (mode === "fix") {
      const issues = (Array.isArray(b.issues) ? b.issues : []).slice(0, 40).map((x: unknown) => "- " + clean(x, 400)).join("\n");
      const prompt = `Below is an exam paper with its marking scheme, then a list of flagged problems. Correct ONLY the flagged problems. Keep everything else, the numbering, the structure and the line "${MS}" exactly as they are. Keep all marks adding up. Output plain text only: the full corrected paper and marking scheme.

FLAGGED PROBLEMS:
${issues}

PAPER:
${text}`;
      return J({ text: await gem(prompt, false) });
    }

    // review: blind answer check and expert review run together
    const i = text.indexOf(MS);
    const paper = i > 0 ? text.slice(0, i) : "", scheme = i > 0 ? text.slice(i + MS.length) : "";
    const blindP = paper ? gem(`Answer every objective item below as a careful student would. Multiple-choice items: answer A, B, C or D. True or False items: answer T or F. Reply with JSON only: {"answers":{"1":"A","2":"C","26":"T"}} using the item numbers.\n\n${paper}`, true) : Promise.resolve("");
    const revP = gem(`You are a strict senior Ghanaian Computing examiner checking a Basic ${cls} ${title}. Taught topics allowed:
${topics.map((t: string) => "- " + t).join("\n")}${extra ? "\nAlso: " + extra : ""}
Expected structure: ${low ? "Basic 4 to 6 simple recall style (no BECE style)" : "BECE style"}; the objective part has ${nobj} items at ${ob} mark(s) each${tf ? `, of which the last ${tf} are True or False` : ""}${A ? `; Section A is one compulsory question of ${A} marks` : ""}${bn ? `; Section B has ${bn} questions of ${bm} marks each, candidates answer any ${ba}` : ""}${ct ? `; ${ct} critical-thinking questions of ${ctm} marks` : ""}.
Check: (1) marks of every question and part add up to the expected totals; (2) every objective has exactly one correct option and the key is right; (3) wording is clear and suits the class level; (4) every question is within the taught topics; (5) marking points are specific and fair; (6) no repeated names or factual errors.
Reply with JSON only, this shape: {"marks":{"ok":true,"note":"short"},"coverage":{"missing":["taught topics not examined"],"outside":["questions outside the taught topics, with number"]},"issues":[{"q":"Q7","type":"answer|wording|marks|curriculum|scheme","problem":"short","fix":"short"}],"summary":"one sentence"}. List only real problems; use empty arrays if none.

${text}`, true);
    const [bt, rt] = await Promise.all([blindP, revP]);
    const rev = parse(rt) ?? { marks: { ok: true, note: "Review could not be read; try again." }, coverage: { missing: [], outside: [] }, issues: [], summary: "" };
    let blind: Record<string, unknown> = { skipped: "No marking scheme line found." };
    if (paper) {
      const ans = (parse(bt)?.answers ?? {}) as Record<string, string>, key = keyOf(scheme), mm: { q: string; key: string; solver: string }[] = [];
      let n = 0;
      for (let q = 1; q <= nobj; q++) { const k = key[q], s = String(ans[q] ?? "").trim().toUpperCase().slice(0, 1); if (k && s) { n++; if (k !== s) mm.push({ q: "Q" + q, key: k, solver: s }); } }
      blind = n ? { checked: n, mismatches: mm } : { skipped: "Could not read the answer key. Write it as 1. B, 2. C ..." };
    }
    return J({ ...rev, blind });
    });
  } catch (e) { return J({ error: "Something went wrong: " + String(e) }, 500); }
});