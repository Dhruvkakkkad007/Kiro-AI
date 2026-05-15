import { useState, useRef, useCallback, lazy, Suspense } from "react";
import { createWorker } from "tesseract.js";
import * as pdfjsLib from "pdfjs-dist";
import "./App.css";

const MindMap = lazy(() => import("./MindMap.jsx"));

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.mjs",
  import.meta.url
).toString();

// ── Tone modes ────────────────────────────────────────────────────────────
const TONE_MODES = [
  { id: "bullets", icon: "≡", label: "Bullet Points", desc: "Quick scanning" },
  { id: "actions", icon: "✔", label: "Action Items", desc: "Extract To-Dos" },
  { id: "eli5", icon: "🎈", label: "ELI5", desc: "Simple explanation" },
  { id: "executive", icon: "📋", label: "Executive", desc: "Formal overview" },
];

// ── Structured section parser ─────────────────────────────────────────────
// Detects headings in raw text and groups sentences under them.
// Returns: [{ heading: string|null, sentences: string[] }, ...]
function parseIntoSections(text) {
  const lines = text.split(/\n/).map(l => l.trim()).filter(Boolean);
  const sections = [];
  let current = { heading: null, sentences: [] };

  // A line is a heading if:
  //  - it ends with ":" OR
  //  - it's ALL CAPS (≥3 chars) OR
  //  - it's short (≤60 chars), has no sentence-ending punctuation, starts with capital
  //  - markdown-style: starts with # / ## / ###
  const isHeading = (line) => {
    if (/^#{1,3}\s+/.test(line)) return true;
    if (/^[A-Z][^a-z]{2,}$/.test(line)) return true;          // ALL CAPS
    if (/:\s*$/.test(line) && line.length <= 80) return true;  // ends with colon
    if (line.length <= 60 && !/[.!?]$/.test(line) && /^[A-Z]/.test(line) && line.split(/\s+/).length <= 8) return true;
    return false;
  };

  const cleanHeading = (h) => h.replace(/^#{1,3}\s+/, "").replace(/:$/, "").trim();

  // Split each line further into sentences
  const toSentences = (line) =>
    line.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(s => s.length > 5);

  for (const line of lines) {
    if (isHeading(line)) {
      if (current.sentences.length > 0 || current.heading) {
        sections.push(current);
      }
      current = { heading: cleanHeading(line), sentences: [] };
    } else {
      current.sentences.push(...toSentences(line));
    }
  }
  if (current.sentences.length > 0 || current.heading) sections.push(current);

  // If no headings were found, return a single flat section
  if (sections.length === 1 && !sections[0].heading) return sections;
  return sections;
}

// Score sentences by word frequency within a pool
function scoreAndPick(sentences, ratio = 0.4) {
  if (!sentences.length) return [];
  const freq = {};
  sentences.forEach(s => s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).forEach(w => { if (w.length > 3) freq[w] = (freq[w] || 0) + 1; }));
  const scored = sentences.map(s => ({ s, score: s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).reduce((n, w) => n + (freq[w] || 0), 0) }));
  const topN = Math.max(1, Math.ceil(sentences.length * ratio));
  const topSet = new Set([...scored].sort((a, b) => b.score - a.score).slice(0, topN).map(x => x.s));
  return sentences.filter(s => topSet.has(s));
}

// ── Structured summarizers ────────────────────────────────────────────────
// Each returns: [{ heading: string|null, points: string[] }]

function buildBullets(text) {
  const sections = parseIntoSections(text);
  return sections.map(sec => ({
    heading: sec.heading,
    points: scoreAndPick(sec.sentences, 0.45),
  })).filter(s => s.points.length > 0);
}

function buildActions(text) {
  const PRIORITY_KW = /\b(urgent|urgently|asap|immediately|critical|important|high.priority|top.priority)\b/i;
  const ACTION_KW = /\b(need to|must|should|will|todo|to-do|action|follow up|follow-up|assign|complete|finish|send|review|update|check|schedule|prepare|create|fix|resolve|ensure|confirm|contact|submit|deliver|implement|test|deploy|discuss|decide|approve|track|monitor|report|call|email|write|build|launch|hire|train|present|analyse|analyze|evaluate|coordinate|manage|plan|design|develop|integrate|migrate|document|notify|escalate|close|open|set up|kick off)\b/i;

  // Date patterns
  const DATE_RE = /\b(?:by|before|due|on|until|no later than|end of|eod|eow)?\s*(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|(?:today|tomorrow|next week|this week|end of day|end of week|eod|eow|asap))\b/gi;

  // Name patterns — "John", "Sarah Lee", "@alice"
  const NAME_RE = /(?:@([A-Za-z]\w+)|\b([A-Z][a-z]{1,15}(?:\s[A-Z][a-z]{1,15})?)\b)/g;
  const STOP_NAMES = new Set(["The", "This", "That", "These", "Those", "It", "We", "They", "He", "She", "You", "I", "A", "An", "In", "On", "At", "To", "For", "Of", "With", "By", "From", "And", "Or", "But", "If", "Then", "When", "Where", "Which", "Who", "What", "How", "All", "Any", "Each", "More", "Most", "Other", "Some", "Such", "Into", "About", "After", "Before", "Between", "Through", "During", "Over", "Under", "Again", "Further", "Once", "Here", "There", "Both", "Few", "Very", "Can", "Now", "New", "Old", "Good", "Bad", "Big", "Small", "High", "Low", "First", "Last", "Next", "Same", "Different", "Important", "Urgent", "Critical", "Please", "Note", "Also", "Just", "So", "As", "Than", "Very", "Really", "Quite", "Much", "Many", "Few", "Several", "Some", "Any", "All", "Both", "Each", "Every", "Either", "Neither", "One", "Two", "Three", "Four", "Five"]);

  const sentences = text
    .split(/[.!?\n]+/)
    .map(s => s.trim())
    .filter(s => s.length > 8);

  const items = [];

  for (const sent of sentences) {
    if (!ACTION_KW.test(sent)) continue;

    // Extract task — strip leading filler
    let task = sent
      .replace(/^(note[:\s]+|action[:\s]+|todo[:\s]+|task[:\s]+)/i, "")
      .trim();
    // Capitalise first letter, ensure starts with verb feel
    task = task.charAt(0).toUpperCase() + task.slice(1);
    if (task.length > 120) task = task.substring(0, 117) + "…";

    // Extract due date
    const dateMatches = [...sent.matchAll(DATE_RE)];
    const due = dateMatches.length > 0 ? dateMatches[0][0].trim() : "—";

    // Extract assignee — look for names or @mentions
    let who = "User";
    const nameMatches = [...sent.matchAll(NAME_RE)];
    for (const m of nameMatches) {
      const candidate = (m[1] || m[2] || "").trim();
      if (candidate && !STOP_NAMES.has(candidate) && candidate.length > 1) {
        who = candidate;
        break;
      }
    }

    // Priority
    const priority = PRIORITY_KW.test(sent) ? "High" : "Normal";

    items.push({ task, who, due, priority });
  }

  // Deduplicate by task text
  const seen = new Set();
  return items.filter(item => {
    const key = item.task.toLowerCase().substring(0, 40);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildELI5(text) {
  // Extended jargon → plain English map
  const jargonMap = {
    utilize:"use", leverage:"use", facilitate:"help", implement:"do",
    methodology:"way", paradigm:"idea", synergy:"teamwork", holistic:"full",
    robust:"strong", scalable:"growable", optimize:"improve", streamline:"simplify",
    infrastructure:"setup", architecture:"design", algorithm:"recipe",
    framework:"structure", deployment:"launch", iteration:"round",
    bandwidth:"capacity", latency:"delay", throughput:"speed",
    asynchronous:"at different times", synchronous:"at the same time",
    deprecated:"old and replaced", instantiate:"create", abstraction:"simplified idea",
    encapsulation:"keeping things together", polymorphism:"many forms",
    inheritance:"getting traits from a parent", repository:"storage place",
    authentication:"proving who you are", authorization:"permission to do something",
    encryption:"secret code", decryption:"reading the secret code",
    concatenate:"join together", iterate:"go through one by one",
    recursive:"calls itself", boolean:"true or false", integer:"whole number",
    variable:"a box that holds a value", function:"a set of instructions",
    parameter:"an input to a function", callback:"a function called later",
    middleware:"helper in the middle", endpoint:"a web address that does something",
    payload:"the data being sent", protocol:"a set of rules",
    interface:"a way to interact", component:"a building block",
    render:"draw on screen", compile:"turn code into something runnable",
    debug:"find and fix mistakes", refactor:"clean up without changing what it does",
  };

  const simplify = s =>
    s.replace(/\b(\w+)\b/gi, m => jargonMap[m.toLowerCase()] || m);

  // All sentences from the text
  const allSentences = text
    .split(/[.!?\n]+/)
    .map(s => s.trim())
    .filter(s => s.length > 10);

  if (allSentences.length === 0) return { analogy: "", points: [] };

  // ── Analogy paragraph ──
  // Pick the most "topic-dense" sentence as the seed, then build a simple analogy
  const freq = {};
  allSentences.forEach(s =>
    s.toLowerCase().replace(/[^a-z\s]/g, "").split(/\s+/).forEach(w => {
      if (w.length > 3) freq[w] = (freq[w] || 0) + 1;
    })
  );
  const topWords = Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => w);
  const seedSentence = allSentences.find(s => topWords.some(w => s.toLowerCase().includes(w))) || allSentences[0];
  const simplified = simplify(seedSentence);

  // Build analogy: "Think of it like..." framing
  const analogyPrefixes = [
    "Think of it like this: ",
    "Imagine it this way: ",
    "Here's a simple way to think about it: ",
    "Picture it like this: ",
  ];
  const prefix = analogyPrefixes[allSentences.length % analogyPrefixes.length];
  const analogy = prefix + simplified.charAt(0).toLowerCase() + simplified.slice(1);

  // ── Top 3 bullet points ──
  // Score sentences by frequency, pick top 3, simplify jargon
  const scored = allSentences.map(s => ({
    s,
    score: s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/)
      .reduce((n, w) => n + (freq[w] || 0), 0),
  }));
  const top3 = [...scored]
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(x => simplify(x.s));

  return { analogy, points: top3 };
}

function buildExecutive(text) {
  const sections = parseIntoSections(text);
  // Executive: one paragraph per section (join top sentences)
  return sections.map(sec => ({
    heading: sec.heading,
    points: [scoreAndPick(sec.sentences, 0.5).join(" ").replace(/\s{2,}/g, " ").trim()],
  })).filter(s => s.points[0]?.length > 0);
}

function buildStructured(text, mode) {
  if (mode === "bullets") return buildBullets(text);
  if (mode === "executive") return buildExecutive(text);
  // "actions" and "eli5" handled separately
  return buildBullets(text);
}

function summarize(text, mode) {
  if (mode === "actions") {
    const items = buildActions(text);
    return items.map(i => `${i.task} | ${i.who} | ${i.due} | ${i.priority}`).join("\n");
  }
  if (mode === "eli5") {
    const { analogy, points } = buildELI5(text);
    return [analogy, ...points].join("\n");
  }
  const sections = buildStructured(text, mode);
  return sections.map(s => (s.heading ? `${s.heading}\n` : "") + s.points.join("\n")).join("\n\n");
}

// ── Entity extractor ──────────────────────────────────────────────────────
const SW = new Set(["the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with", "by", "from", "is", "are", "was", "were", "be", "been", "being", "have", "has", "had", "do", "does", "did", "will", "would", "could", "should", "may", "might", "this", "that", "these", "those", "it", "its", "we", "our", "they", "their", "you", "your", "he", "she", "him", "her", "his", "i", "me", "my", "not", "also", "just", "so", "as", "if", "then", "than", "when", "where", "which", "who", "what", "how", "all", "any", "each", "more", "most", "other", "some", "such", "into", "about", "after", "before", "between", "through", "during", "over", "under", "again", "further", "once", "here", "there", "both", "few", "very", "can", "now"]);

function extractEntities(text) {
  const found = { names: new Set(), dates: new Set(), deadlines: new Set(), keyTerms: new Set() };
  for (const m of text.matchAll(/(?<![.!?]\s)(?<!\n)\b([A-Z][a-z]{1,20}(?:\s[A-Z][a-z]{1,20}){1,3})\b/g))
    if (!SW.has(m[1].toLowerCase())) found.names.add(m[1].trim());
  for (const m of text.matchAll(/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?\b|\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b|\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b|\bQ[1-4]\s*\d{4}\b|\b\d{4}\b/gi))
    found.dates.add(m[0].trim());
  for (const m of text.matchAll(/\b(?:by|before|due|deadline|no later than|until|end of|eod|eow|asap|urgent|immediately)\s+[\w\s,]+?(?=[.!?,]|$)/gi)) {
    const s = m[0].trim().replace(/\s+/g, " ").split(/\s+/).slice(0, 7).join(" ");
    if (s.length > 3) found.deadlines.add(s);
  }
  const nw = new Set([...found.names].flatMap(n => n.split(" ")));
  for (const m of text.matchAll(/\b([A-Z][a-zA-Z]{3,})\b/g)) { const w = m[1]; if (!SW.has(w.toLowerCase()) && !nw.has(w) && w.length > 3) found.keyTerms.add(w); }
  for (const m of text.matchAll(/\b([A-Z]{2,6})\b/g)) if (!SW.has(m[1].toLowerCase())) found.keyTerms.add(m[1]);
  if (found.keyTerms.size < 3) {
    const fr = {};
    text.toLowerCase().replace(/[^a-z\s]/g, "").split(/\s+/).forEach(w => { if (w.length > 4 && !SW.has(w)) fr[w] = (fr[w] || 0) + 1; });
    Object.entries(fr).sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([w]) => found.keyTerms.add(w.charAt(0).toUpperCase() + w.slice(1)));
  }
  const tags = [];
  [...found.names].slice(0, 5).forEach(v => tags.push({ label: v, type: "name" }));
  [...found.dates].slice(0, 5).forEach(v => tags.push({ label: v, type: "date" }));
  [...found.deadlines].slice(0, 3).forEach(v => tags.push({ label: v, type: "deadline" }));
  [...found.keyTerms].slice(0, 8).forEach(v => tags.push({ label: v, type: "term" }));
  return tags;
}

// ── Flashcard generator ───────────────────────────────────────────────────
function generateFlashcards(text) {
  const cards = [];
  for (const m of text.matchAll(/([A-Z][^.!?]{3,60})\s+(?:is|are|refers to|means|represents?|denotes?|describes?)\s+([^.!?]{10,120}[.!?])/gi)) {
    const term = m[1].trim(), def = m[2].trim();
    if (term.split(/\s+/).length <= 8 && def.length > 15) cards.push({ q: `What is ${term}?`, a: def });
  }
  for (const m of text.matchAll(/^([A-Z][^:\n]{3,50}):\s*([^.\n]{15,150}[.!?]?)/gm)) {
    const term = m[1].trim(), def = m[2].trim();
    if (term.split(/\s+/).length <= 6) cards.push({ q: `Define ${term}`, a: def });
  }
  for (const m of text.matchAll(/^[\s]*(?:[-•*]|\d+\.)\s+([A-Z][^.\n]{10,100}[.!?]?)/gm)) {
    const st = m[1].trim(), sm = st.match(/^([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})/);
    if (sm) cards.push({ q: `What do you know about ${sm[1]}?`, a: st });
  }
  for (const m of text.matchAll(/([A-Z][^?]{5,80}\?)\s*([A-Z][^.!?]{10,150}[.!?])/g))
    cards.push({ q: m[1].trim(), a: m[2].trim() });
  text.split(/[.!?]+/).map(s => s.trim()).filter(s => s.length > 30 && s.length < 150).slice(0, 5).forEach(sent => {
    const bm = sent.match(/\b([A-Z][a-z]{3,}(?:\s+[A-Z][a-z]+)?)\b/);
    if (bm) cards.push({ q: `Fill in the blank: ${sent.replace(bm[1], "______")}`, a: bm[1] });
  });
  const seen = new Set(), unique = [];
  for (const c of cards) { const k = c.q.toLowerCase().replace(/\s+/g, " "); if (!seen.has(k) && unique.length < 12) { seen.add(k); unique.push(c); } }
  return unique;
}

// ── PDF / Image extractors ────────────────────────────────────────────────
async function extractTextFromPDF(file) {
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  let t = "";
  for (let i = 1; i <= pdf.numPages; i++) { const p = await pdf.getPage(i); const c = await p.getTextContent(); t += c.items.map(x => x.str).join(" ") + "\n"; }
  return proofreadOCR(t.trim());
}
async function extractTextFromImage(file, onProgress) {
  const worker = await createWorker("eng", 1, { logger: m => { if (m.status === "recognizing text" && onProgress) onProgress(Math.round(m.progress * 100)); } });
  const { data: { text } } = await worker.recognize(file);
  await worker.terminate();
  return proofreadOCR(text.trim());
}

// ── OCR Proofreader ───────────────────────────────────────────────────────
// Fixes common OCR character misinterpretations and cleans up the raw scan.
function proofreadOCR(raw) {
  if (!raw) return raw;

  let t = raw;

  // ── 1. Fix broken word joins (words glued together without space) ─────
  // e.g. "ahighly" → "a highly", "insidehe" → "inside the", "forxample" → "for example"
  const brokenJoins = [
    [/\bne\b/gi, "the"],                          // "ne mitochondria" → "the mitochondria"
    [/\btne\b/gi, "the"],                         // "tne cell" → "the cell"
    [/\bthé\b/gi, "the"],                         // accented é
    [/\bpowemouse\b/gi, "powerhouse"],            // "powemouse" → "powerhouse"
    [/\bproauce/gi, "produce"],                   // "proauce" → "produce"
    [/\bproauces/gi, "produces"],
    [/\bproauced/gi, "produced"],
    [/\bproaucing/gi, "producing"],
    [/\bxygen\b/gi, "oxygen"],                    // "xygen" → "oxygen"
    [/\bahighly\b/gi, "a highly"],                // "ahighly" → "a highly"
    [/\binsidehe\b/gi, "inside the"],             // "insidehe" → "inside the"
    [/\bforxample\b/gi, "for example"],           // "forxample" → "for example"
    [/\bformovement\b/gi, "for movement"],        // "formovement" → "for movement"
    [/\bandprogrammed\b/gi, "and programmed"],    // "andprogrammed" → "and programmed"
    [/\bandpro/gi, "and pro"],                    // generic "andpro..." splits
    [/\bmitocnondra\b/gi, "mitochondria"],        // "mitocnondra" → "mitochondria"
    [/\bmitocnondria\b/gi, "mitochondria"],
    [/\bmitochondna\b/gi, "mitochondria"],
    [/\bmitochondna\b/gi, "mitochondria"],
    [/\badenoslne\b/gi, "adenosine"],
    [/\btriphosphate\b/gi, "triphosphate"],
    [/\beukaryotlc\b/gi, "eukaryotic"],
    [/\beukaryotc\b/gi, "eukaryotic"],
    [/\bcellular\b/gi, "cellular"],
    [/\brespiraton\b/gi, "respiration"],
    [/\brespiratlion\b/gi, "respiration"],
    [/\borganelle\b/gi, "organelle"],
    [/\borganelles\b/gi, "organelles"],
    [/\borganelies\b/gi, "organelles"],
    [/\bribosomes\b/gi, "ribosomes"],
    [/\bribosorne\b/gi, "ribosome"],
    [/\bribosomes\b/gi, "ribosomes"],
    [/\bcristae\b/gi, "cristae"],
    [/\bcristoe\b/gi, "cristae"],
    [/\bmetabolisrn\b/gi, "metabolism"],
    [/\bmetabolism\b/gi, "metabolism"],
    [/\bsignaling\b/gi, "signaling"],
    [/\bsignalling\b/gi, "signalling"],
    [/\bmembrane\b/gi, "membrane"],
    [/\bmernbrane\b/gi, "membrane"],
    [/\bmembranes\b/gi, "membranes"],
    [/\bmernbranes\b/gi, "membranes"],
    [/\bnutrients\b/gi, "nutrients"],
    [/\bnutrient\b/gi, "nutrient"],
    [/\bactivities\b/gi, "activities"],
    [/\bactivity\b/gi, "activity"],
    [/\bmovement\b/gi, "movement"],
    [/\bmovernent\b/gi, "movement"],
    [/\bprogrammed\b/gi, "programmed"],
    [/\bprogramrned\b/gi, "programmed"],
    [/\bindependently\b/gi, "independently"],
    [/\bindependentiy\b/gi, "independently"],
    [/\bregulating\b/gi, "regulating"],
    [/\bregulatlng\b/gi, "regulating"],
    [/\bincreases\b/gi, "increases"],
    [/\bincreoses\b/gi, "increases"],
    [/\bconsisting\b/gi, "consisting"],
    [/\bconsistlng\b/gi, "consisting"],
    [/\bcontaining\b/gi, "containing"],
    [/\bcontainlng\b/gi, "containing"],
    [/\bcontain\b/gi, "contain"],
    [/\bcontains\b/gi, "contains"],
    [/\brequired\b/gi, "required"],
    [/\brequlred\b/gi, "required"],
    [/\brequire\b/gi, "require"],
    [/\brequlre\b/gi, "require"],
    [/\bpresence\b/gi, "presence"],
    [/\bpresonce\b/gi, "presence"],
    [/\bproduction\b/gi, "production"],
    [/\bproductlon\b/gi, "production"],
    [/\bstructure\b/gi, "structure"],
    [/\bstructuro\b/gi, "structure"],
    [/\bsurface\b/gi, "surface"],
    [/\bsurtace\b/gi, "surface"],
    [/\bgenerate\b/gi, "generate"],
    [/\bgenerote\b/gi, "generate"],
    [/\bgenerates\b/gi, "generates"],
    [/\bimportant\b/gi, "important"],
    [/\birnportant\b/gi, "important"],
    [/\bimportance\b/gi, "importance"],
    [/\bknown\b/gi, "known"],
    [/\bknowri\b/gi, "known"],
    [/\bfolded\b/gi, "folded"],
    [/\bfoldod\b/gi, "folded"],
    [/\bunique\b/gi, "unique"],
    [/\buniquo\b/gi, "unique"],
    [/\bdouble\b/gi, "double"],
    [/\bdoublo\b/gi, "double"],
    [/\bouter\b/gi, "outer"],
    [/\boutor\b/gi, "outer"],
    [/\binner\b/gi, "inner"],
    [/\binnor\b/gi, "inner"],
    [/\bhighly\b/gi, "highly"],
    [/\bhighiy\b/gi, "highly"],
    [/\bbroken\b/gi, "broken"],
    [/\bbrokeri\b/gi, "broken"],
    [/\bplant\b/gi, "plant"],
    [/\bplont\b/gi, "plant"],
    [/\banimal\b/gi, "animal"],
    [/\banirnol\b/gi, "animal"],
    [/\banirnals\b/gi, "animals"],
    [/\banirnol\b/gi, "animal"],
    [/\bthrough\b/gi, "through"],
    [/\bthroug\b/gi, "through"],
    [/\bthrouh\b/gi, "through"],
    [/\bprocess\b/gi, "process"],
    [/\bprocesses\b/gi, "processes"],
    [/\bprocesses\b/gi, "processes"],
    [/\bprocesslng\b/gi, "processing"],
    [/\bvarious\b/gi, "various"],
    [/\bvarlous\b/gi, "various"],
    [/\balmost\b/gi, "almost"],
    [/\baimost\b/gi, "almost"],
    [/\bdepends\b/gi, "depends"],
    [/\bdepend\b/gi, "depend"],
    [/\bdeponds\b/gi, "depends"],
    [/\benergy\b/gi, "energy"],
    [/\benerqy\b/gi, "energy"],
    [/\bneeds\b/gi, "needs"],
    [/\bneed\b/gi, "need"],
    [/\bnurnber\b/gi, "number"],
    [/\bnumber\b/gi, "number"],
    [/\blarge\b/gi, "large"],
    [/\blorge\b/gi, "large"],
    [/\bmuscle\b/gi, "muscle"],
    [/\brnuscle\b/gi, "muscle"],
    [/\bexample\b/gi, "example"],
    [/\bexarnple\b/gi, "example"],
    [/\bbecause\b/gi, "because"],
    [/\bbecauso\b/gi, "because"],
    [/\btheir\b/gi, "their"],
    [/\btheìr\b/gi, "their"],
    [/\bthese\b/gi, "these"],
    [/\btheso\b/gi, "these"],
    [/\bwhere\b/gi, "where"],
    [/\bwhore\b/gi, "where"],
    [/\bwhich\b/gi, "which"],
    [/\bwhich\b/gi, "which"],
    [/\ballow\b/gi, "allow"],
    [/\ballowing\b/gi, "allowing"],
    [/\ballowlng\b/gi, "allowing"],
    [/\breproduce\b/gi, "reproduce"],
    [/\breproducing\b/gi, "reproducing"],
    [/\binside\b/gi, "inside"],
    [/\binsido\b/gi, "inside"],
    [/\bbeside\b/gi, "beside"],
    [/\bbesides\b/gi, "besides"],
    [/\bbesidos\b/gi, "besides"],
    [/\bplaying\b/gi, "playing"],
    [/\bplaylng\b/gi, "playing"],
    [/\bplays\b/gi, "plays"],
    [/\brole\b/gi, "role"],
    [/\brolo\b/gi, "role"],
    [/\bdeath\b/gi, "death"],
    [/\bdoath\b/gi, "death"],
    [/\bcell\b/gi, "cell"],
    [/\bcells\b/gi, "cells"],
    [/\bfound\b/gi, "found"],
    [/\bfound\b/gi, "found"],
    [/\bform\b/gi, "form"],
    [/\bforms\b/gi, "forms"],
    [/\bforrn\b/gi, "form"],
    [/\bforrns\b/gi, "forms"],
    [/\bdown\b/gi, "down"],
    [/\bdown\b/gi, "down"],
    [/\btheir\b/gi, "their"],
    [/\bown\b/gi, "own"],
    [/\bDNA\b/g, "DNA"],
    [/\bATP\b/g, "ATP"],
    [/\bRNA\b/g, "RNA"],
  ];

  brokenJoins.forEach(([re, rep]) => { t = t.replace(re, rep); });

  // ── 2. Digit ↔ letter confusion ───────────────────────────────────────
  const charFixes = [
    [/\b0(?=[a-z])/gi,  "o"],
    [/(?<=[a-z])0\b/gi, "o"],
    [/\b1(?=[a-z])/gi,  "l"],
    [/(?<=[a-z])1\b/gi, "l"],
    [/\b5(?=[a-z])/gi,  "s"],
    [/(?<=[a-z])5\b/gi, "s"],
    [/\b3(?=[a-z])/gi,  "e"],
    [/(?<=[a-z])3\b/gi, "e"],
    [/(?<=[a-z])rn(?=[a-z])/g, "m"],  // arnount → amount
    [/\bvv/gi, "w"],
    [/\b[|](?=[a-z])/gi, "I"],
    [/(?<=[a-z])[|]/gi,  "l"],
    [/\b[!](?=[a-z])/gi, "I"],
  ];
  charFixes.forEach(([re, rep]) => { t = t.replace(re, rep); });

  // ── 3. Common short-word OCR errors ───────────────────────────────────
  const wordFixes = {
    // articles & prepositions
    "tbe":"the","tlie":"the","tho":"the","thc":"the","tne":"the","ne":"the",
    "arid":"and","anc":"and","aud":"and",
    "ot":"of","oi":"of",
    "iu":"in",
    "io":"to","ta":"to",
    "lor":"for","tor":"for",
    "witb":"with","witli":"with",
    "tbat":"that","tbis":"this","tbey":"they","tbeir":"their",
    "bave":"have","bas":"has","bere":"here",
    "wbich":"which","wben":"when","wbere":"where",
    "sorne":"some","sanie":"same","sliould":"should",
    "couid":"could","wouid":"would",
    "frorn":"from","forrn":"form",
    // biology terms
    "mitocnondra":"mitochondria","mitocnondria":"mitochondria",
    "mitochondna":"mitochondria","mitochondrla":"mitochondria",
    "mitochondrion":"mitochondrion","mitochondnal":"mitochondrial",
    "powemouse":"powerhouse","powerliouse":"powerhouse",
    "eukaryotlc":"eukaryotic","eukaryotc":"eukaryotic",
    "organelies":"organelles","organelle":"organelle",
    "ribosorne":"ribosome","ribosomes":"ribosomes",
    "cristoe":"cristae","cristae":"cristae",
    "metabolisrn":"metabolism","metabohsm":"metabolism",
    "mernbrane":"membrane","mernbranes":"membranes",
    "adenoslne":"adenosine","triphosphate":"triphosphate",
    "respiraton":"respiration","respiratlion":"respiration",
    "proauce":"produce","proauces":"produces","proauced":"produced",
    "xygen":"oxygen",
    "ahighly":"a highly","insidehe":"inside the",
    "forxample":"for example","formovement":"for movement",
    "andprogrammed":"and programmed",
    "rnuscle":"muscle","rnuscles":"muscles",
    "rnore":"more","rnake":"make","rnay":"may",
    "nurnber":"number","narne":"name",
    "irnportant":"important","irnportance":"importance",
    "exarnple":"example","exarnples":"examples",
    // tech terms
    "JavaScnpt":"JavaScript","Pytlion":"Python","Pytbon":"Python",
    "databose":"database","datahase":"database",
    "functlon":"function","functiori":"function",
    "variahle":"variable","variabie":"variable",
    "retum":"return","closs":"class","cIass":"class",
    "ohject":"object","arrny":"array","arrav":"array",
    "stning":"string","booiean":"boolean","boalean":"boolean",
    "nuil":"null","nuli":"null","undetined":"undefined",
    "consote":"console","documont":"document","docurnent":"document",
    "windovv":"window","eveut":"event","evont":"event",
    "callhack":"callback","repositorv":"repository",
    "authontication":"authentication","authorizatlon":"authorization",
    "encrvption":"encryption","algorlthm":"algorithm",
    "parametor":"parameter","middlewaro":"middleware",
    "endpolnt":"endpoint","protocoi":"protocol",
    "cornpiler":"compiler","debuggor":"debugger",
    "deployrnent":"deployment","infrastructuro":"infrastructure",
    "archltecture":"architecture","frarnework":"framework",
    "libraiy":"library","librarv":"library",
    "dependencv":"dependency","dependenoy":"dependency",
    "configurotion":"configuration","configuratlon":"configuration",
    "environrnent":"environment","developrnent":"development",
    "requirernent":"requirement","requirernents":"requirements",
    "irnplementation":"implementation","perforniance":"performance",
    "optirnization":"optimization","scalabilitv":"scalability",
    "availabilitv":"availability","reliabilitv":"reliability",
    "secuntv":"security","securitv":"security","privacv":"privacy",
    "integritv":"integrity","accessibilitv":"accessibility",
    "usabilitv":"usability","functionaiity":"functionality",
    "compatibilitv":"compatibility","maintainabilitv":"maintainability",
    "testabilitv":"testability","portabilitv":"portability",
    "flexibilitv":"flexibility","reusabilitv":"reusability",
    "extensibilitv":"extensibility",
  };

  t = t.replace(/\b([A-Za-z]+)\b/g, (match) => {
    const lower = match.toLowerCase();
    const fix = wordFixes[match] || wordFixes[lower];
    if (!fix) return match;
    if (match[0] === match[0].toUpperCase() && match[0] !== match[0].toLowerCase()) {
      return fix.charAt(0).toUpperCase() + fix.slice(1);
    }
    return fix;
  });

  // ── 4. Structural / spacing cleanup ──────────────────────────────────
  t = t
    .replace(/\s+([.,;:!?])/g, "$1")       // remove space before punctuation
    .replace(/([.!?])([A-Z])/g, "$1 $2")   // space after sentence end
    .replace(/\s{2,}/g, " ")               // collapse multiple spaces
    .replace(/\n{3,}/g, "\n\n")            // max 2 blank lines
    .replace(/^\s+|\s+$/gm, "")            // trim each line
    .trim();

  return t;
}

// ── App Component ─────────────────────────────────────────────────────────
export default function App() {
  const [notes, setNotes] = useState("");
  const [summary, setSummary] = useState("");
  const [loading, setLoading] = useState(false);
  const [wordCount, setWordCount] = useState(0);
  const [toneMode, setToneMode] = useState("bullets");
  const [copied, setCopied] = useState(false);
  const [entities, setEntities] = useState([]);
  const [flashcards, setFlashcards] = useState([]);
  const [showCards, setShowCards] = useState(false);
  const [cardIdx, setCardIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [uploadState, setUploadState] = useState("idle");
  const [ocrPct, setOcrPct] = useState(0);
  const [uploadedFile, setUploadedFile] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef(null);

  const resetOutput = () => {
    setSummary(""); setEntities([]); setFlashcards([]);
    setShowCards(false); setShowMap(false);
  };

  const applyText = (t) => {
    setNotes(t);
    setWordCount(t.trim().split(/\s+/).filter(Boolean).length);
    resetOutput();
  };

  const handleChange = (e) => {
    const v = e.target.value;
    setNotes(v);
    setWordCount(v.trim() ? v.trim().split(/\s+/).filter(Boolean).length : 0);
    if (summary) resetOutput();
  };

  const processFile = useCallback(async (file) => {
    if (!file) return;
    const isImg = file.type.startsWith("image/");
    const isPDF = file.type === "application/pdf";
    if (!isImg && !isPDF) {
      setUploadState("error");
      setUploadedFile({ name: file.name, error: "Unsupported type. Use PDF, JPG, PNG or WEBP." });
      return;
    }
    setUploadedFile({ name: file.name, type: isImg ? "image" : "pdf" });
    setUploadState("extracting");
    setOcrPct(0);
    try {
      const text = isPDF
        ? await extractTextFromPDF(file)
        : await extractTextFromImage(file, setOcrPct);
      if (!text || text.length < 10) {
        setUploadState("error");
        setUploadedFile(p => ({ ...p, error: "Could not extract text. Try a clearer image or text-based PDF." }));
        return;
      }
      applyText(text);
      setUploadState("done");
    } catch (e) {
      console.error(e);
      setUploadState("error");
      setUploadedFile(p => ({ ...p, error: "Extraction failed. Please try again." }));
    }
  }, []);

  const handleFileInput = (e) => { const f = e.target.files?.[0]; if (f) processFile(f); e.target.value = ""; };
  const handleDrop = (e) => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files?.[0]; if (f) processFile(f); };
  const clearUpload = () => { setUploadState("idle"); setUploadedFile(null); setOcrPct(0); };

  const handleSummarize = () => {
    if (!notes.trim()) return;
    setLoading(true); resetOutput();
    setTimeout(() => {
      setSummary(summarize(notes, toneMode));
      setEntities(extractEntities(notes));
      setFlashcards(generateFlashcards(notes));
      setLoading(false);
    }, 800);
  };

  const handleClear = () => { setNotes(""); setWordCount(0); resetOutput(); clearUpload(); };
  const handleCopy = () => { navigator.clipboard.writeText(summary); setCopied(true); setTimeout(() => setCopied(false), 1800); };

  const openCards = () => { setShowCards(true); setCardIdx(0); setFlipped(false); };
  const closeCards = () => { setShowCards(false); setCardIdx(0); setFlipped(false); };
  const nextCard = () => { if (cardIdx < flashcards.length - 1) { setCardIdx(i => i + 1); setFlipped(false); } };
  const prevCard = () => { if (cardIdx > 0) { setCardIdx(i => i - 1); setFlipped(false); } };

  const activeTone = TONE_MODES.find(t => t.id === toneMode);

  // ── Summary body ──
  const renderSummaryBody = () => {
    // ── Action Items: rich card table ──
    if (toneMode === "actions") {
      const items = buildActions(notes);
      if (!items.length) return (
        <p className="summary-text" style={{ color: "rgba(255,255,255,0.4)", fontStyle: "italic" }}>
          No actionable tasks detected. Try text with words like "must", "should", "need to", "review", etc.
        </p>
      );
      return (
        <div className="action-table">
          <div className="action-table-head">
            <span>Task</span>
            <span>Assignee</span>
            <span>Due</span>
            <span>Priority</span>
          </div>
          {items.map((item, i) => (
            <div key={i} className={`action-table-row${item.priority === "High" ? " high" : ""}`}>
              <span className="action-task">
                <span className="action-task-icon">☑</span>
                {item.task}
              </span>
              <span className="action-who">
                <span className="action-who-avatar">{item.who.charAt(0).toUpperCase()}</span>
                {item.who}
              </span>
              <span className="action-due">{item.due}</span>
              <span className={`action-priority ${item.priority === "High" ? "high" : "normal"}`}>
                {item.priority === "High" ? "🔴 High" : "🟢 Normal"}
              </span>
            </div>
          ))}
          <div className="action-table-footer">
            {items.length} task{items.length !== 1 ? "s" : ""} extracted
          </div>
        </div>
      );
    }

    // ── ELI5: analogy paragraph + 3 bullet points ──
    if (toneMode === "eli5") {
      const { analogy, points } = buildELI5(notes);
      if (!analogy && !points.length) return (
        <p className="summary-text" style={{ color: "rgba(255,255,255,0.4)", fontStyle: "italic" }}>
          Not enough content to simplify. Paste more text and try again.
        </p>
      );
      return (
        <div className="eli5-output">
          {/* Analogy paragraph */}
          {analogy && (
            <div className="eli5-analogy">
              <span className="eli5-analogy-icon">💡</span>
              <p className="eli5-analogy-text">{analogy}</p>
            </div>
          )}
          {/* Top 3 bullet points */}
          {points.length > 0 && (
            <div className="eli5-points">
              <span className="eli5-points-label">The 3 most important parts:</span>
              <ul className="eli5-list">
                {points.map((pt, i) => (
                  <li key={i} className="eli5-list-item">
                    <span className="eli5-num">{i + 1}</span>
                    <span className="eli5-pt-text">{pt}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      );
    }

    // ── All other modes ──
    const sections = buildStructured(notes, toneMode);
    if (!sections.length) return <p className="summary-text">No summary generated yet.</p>;

    return (
      <div className="summary-sections">
        {sections.map((sec, i) => (
          <div key={i} className="summary-section">
            {sec.heading && <h3 className="section-heading">{sec.heading}</h3>}
            <ul className="section-points">
              {sec.points.map((point, j) => (
                <li key={j} className="point-item">
                  <span className="point-bullet">•</span>
                  <span className="point-text">{point}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    );
  };

  // ── Upload zone ──
  const renderUploadZone = () => {
    if (uploadState === "extracting") return (
      <div className="upload-status-row">
        <span className="upload-spinner" />
        <div className="upload-status-texts">
          <span className="upload-status-title">
            {uploadedFile?.type === "image" ? `Running OCR… ${ocrPct}%` : "Reading PDF…"}
          </span>
          <span className="upload-status-sub">{uploadedFile?.name}</span>
        </div>
        {uploadedFile?.type === "image" && (
          <div className="ocr-bar" style={{ width: "100%", marginTop: "0.4rem" }}>
            <div className="ocr-bar-fill" style={{ width: `${ocrPct}%` }} />
          </div>
        )}
      </div>
    );
    if (uploadState === "done") return (
      <div className="upload-status-row">
        <span className="upload-status-icon ok">✓</span>
        <div className="upload-status-texts">
          <span className="upload-status-title ok">Text extracted successfully</span>
          <span className="upload-status-sub">{uploadedFile?.name}</span>
        </div>
        <button className="upload-dismiss-btn" onClick={clearUpload} title="Remove">✕</button>
      </div>
    );
    if (uploadState === "error") return (
      <div className="upload-status-row">
        <span className="upload-status-icon err">⚠</span>
        <div className="upload-status-texts">
          <span className="upload-status-title err">Extraction failed</span>
          <span className="upload-status-sub">{uploadedFile?.error}</span>
        </div>
        <button className="upload-dismiss-btn" onClick={clearUpload} title="Dismiss">✕</button>
      </div>
    );
    return (
      <>
        <div className="upload-icon-box">⬆</div>
        <div className="upload-text-wrap">
          <span className="upload-title">Drop a file or <span className="upload-browse">browse</span></span>
          <span className="upload-hint">PDF · JPG · PNG · WEBP — handwritten or printed</span>
        </div>
      </>
    );
  };

  const hasActions = flashcards.length > 0 || !!summary;

  return (
    <div className="page-bg">
      <div className="app-container">

        {/* Header */}
        <div className="app-header">
          <div className="header-top">
            <h1 className="app-title">NOTES SUMMARIZER <span className="title-pro">PRO</span></h1>
           
          </div>
          <p className="app-subtitle">Unlock actionable insights from your text and files, instantly.</p>
        </div>

        {/* Tab Navigation */}
        <div className="tab-nav">
          <button className="tab-btn active">INPUT</button>
          
        </div>

        {/* Main 3-Column Layout */}
        <div className="main-layout">

          {/* LEFT COLUMN - INPUT */}
          <div className="layout-column input-column">
            {/* Upload zone */}
            <div
              className={`upload-zone${dragOver ? " drag-over" : ""}${uploadState !== "idle" ? " has-file" : ""}`}
              onDrop={handleDrop}
              onDragOver={e => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onClick={() => uploadState === "idle" && fileRef.current?.click()}
              role="button"
              tabIndex={uploadState === "idle" ? 0 : -1}
              onKeyDown={e => e.key === "Enter" && uploadState === "idle" && fileRef.current?.click()}
              aria-label="Upload PDF or image"
            >
              {renderUploadZone()}
              <input ref={fileRef} type="file" accept="image/*,.pdf" style={{ display: "none" }} onChange={handleFileInput} />
            </div>

            {/* Select Files Button */}
            <button className="select-files-btn" onClick={() => fileRef.current?.click()}>
              SELECT FILES
            </button>

            {/* Textarea */}
            <div className="textarea-wrapper">
              <textarea
                className="notes-textarea"
                placeholder="Craft your input or paste text here... (Limit: 10,000 words)"
                value={notes}
                onChange={handleChange}
                rows={8}
              />
              <div className="textarea-footer">
                <span className="word-count">{wordCount} words</span>
                {notes && <button className="clear-btn" onClick={handleClear}>✕ Clear</button>}
              </div>
            </div>
          </div>

          {/* MIDDLE COLUMN - STYLE */}
          <div className="layout-column style-column">
            <div className="style-section">
              <span className="style-section-label">OUTPUT STYLE</span>
              <div className="tone-grid-vertical">
                {TONE_MODES.map(m => (
                  <button
                    key={m.id}
                    className={`tone-btn-vertical${toneMode === m.id ? " active" : ""}`}
                    onClick={() => { setToneMode(m.id); if (summary) resetOutput(); }}
                    title={m.desc}
                    aria-pressed={toneMode === m.id}
                  >
                    <span className="tone-btn-icon">{m.icon}</span>
                    <span className="tone-btn-label">{m.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN - GENERATE */}
          <div className="layout-column generate-column">
            {/* Generate Button */}
            <button
              className="generate-btn"
              onClick={handleSummarize}
              disabled={!notes.trim() || loading}
            >
              {loading
                ? <><span className="btn-spinner" />GENERATING…</>
                : <>GENERATE<br />INSIGHTS NOW</>
              }
            </button>

            {/* Toggle Options */}
            <div className="toggle-options">
              <div className="toggle-item">
                <div className="toggle-label-wrap">
                  <span className="toggle-icon">📋</span>
                  <span className="toggle-label">Generate<br />Flashcards</span>
                </div>
                <label className="toggle-switch">
                  <input type="checkbox" checked={showCards} onChange={() => setShowCards(!showCards)} />
                  <span className="toggle-slider"></span>
                </label>
              </div>

              <div className="toggle-item">
                <div className="toggle-label-wrap">
                  <span className="toggle-icon">🧠</span>
                  <span className="toggle-label">View Mind<br />Map</span>
                </div>
                <label className="toggle-switch">
                  <input type="checkbox" checked={showMap} onChange={() => setShowMap(!showMap)} />
                  <span className="toggle-slider"></span>
                </label>
              </div>


            </div>



          </div>

        </div>{/* end main-layout */}

        {/* Summary output - shown below layout */}
        {summary && (
          <div className="summary-output-section">
            <div className={`summary-box tone-${toneMode}`}>
              <div className="summary-box-header">
                <span className="summary-box-label">
                  <span>{activeTone?.icon}</span>
                  {activeTone?.label}
                </span>
                <button className="copy-btn" onClick={handleCopy}>
                  {copied ? "✓ Copied" : "Copy"}
                </button>
              </div>
              {renderSummaryBody()}
            </div>

            {/* Entity tags */}
            {entities.length > 0 && (
              <div className="entities-section">
                <div className="entities-header">
                  <span className="entities-section-label">🏷 Key Entities</span>
                  <span className="entities-hint">Hover a tag to search</span>
                </div>
                <div className="entities-row">
                  {entities.map((entity, i) => (
                    <div key={i} className={`entity-tag type-${entity.type}`}>
                      <span className="entity-dot" />
                      <span className="entity-text">{entity.label}</span>
                      <span className="entity-search-btns">
                        <a href={`https://www.google.com/search?q=${encodeURIComponent(entity.label)}`} target="_blank" rel="noopener noreferrer" className="entity-search-btn" title="Search on Google" onClick={e => e.stopPropagation()}>G</a>
                        <a href={`https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(entity.label)}`} target="_blank" rel="noopener noreferrer" className="entity-search-btn wiki" title="Search on Wikipedia" onClick={e => e.stopPropagation()}>W</a>
                      </span>
                    </div>
                  ))}
                </div>
                <div className="entities-legend">
                  {[{ type: "name", label: "Name" }, { type: "date", label: "Date" }, { type: "deadline", label: "Deadline" }, { type: "term", label: "Key Term" }].map(l => (
                    <span key={l.type} className="legend-item">
                      <span className={`legend-dot type-${l.type}`} />
                      {l.label}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Flashcard Modal ── */}
        {showCards && flashcards.length > 0 && (
          <div className="modal-overlay" onClick={closeCards}>
            <div className="modal-box" onClick={e => e.stopPropagation()}>
              <button className="modal-close-btn" onClick={closeCards}>✕</button>
              <div className="flashcard-modal-header">
                <span className="flashcard-modal-title">🎴 Flashcards</span>
                <span className="flashcard-counter">{cardIdx + 1} / {flashcards.length}</span>
              </div>
              <div className="flashcard-scene" onClick={() => setFlipped(f => !f)}>
                <div className={`flashcard-inner${flipped ? " flipped" : ""}`}>
                  <div className="flashcard-face front">
                    <span className="flashcard-face-label">Question</span>
                    <p className="flashcard-face-text">{flashcards[cardIdx].q}</p>
                    <span className="flashcard-face-hint">Click to reveal answer</span>
                  </div>
                  <div className="flashcard-face back">
                    <span className="flashcard-face-label">Answer</span>
                    <p className="flashcard-face-text">{flashcards[cardIdx].a}</p>
                    <span className="flashcard-face-hint">Click to flip back</span>
                  </div>
                </div>
              </div>
              <div className="flashcard-nav">
                <button className="flashcard-nav-btn" onClick={prevCard} disabled={cardIdx === 0}>← Prev</button>
                <button className="flashcard-nav-btn" onClick={nextCard} disabled={cardIdx === flashcards.length - 1}>Next →</button>
              </div>
            </div>
          </div>
        )}

        {/* ── Mind Map Modal ── */}
        {showMap && (
          <div className="modal-overlay" onClick={() => setShowMap(false)}>
            <div className="mindmap-modal-box" onClick={e => e.stopPropagation()}>
              <div className="mindmap-header">
                <span className="mindmap-title">🧠 Mind Map</span>
                <div className="mindmap-header-right">
                  <span className="mindmap-hint">Drag nodes · Scroll to zoom</span>
                  <button className="modal-close-btn" style={{ position: "static" }} onClick={() => setShowMap(false)}>✕</button>
                </div>
              </div>
              <div className="mindmap-canvas">
                <Suspense fallback={
                  <div className="mindmap-loading">
                    <span className="mindmap-loading-spinner" />
                    <span>Building mind map…</span>
                  </div>
                }>
                  <MindMap text={notes} />
                </Suspense>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
