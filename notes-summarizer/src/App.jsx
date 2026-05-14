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
  { id: "bullets",   icon: "≡",  label: "Bullet Points", desc: "Quick scanning"     },
  { id: "actions",   icon: "✔",  label: "Action Items",  desc: "Extract To-Dos"     },
  { id: "eli5",      icon: "🎈", label: "ELI5",          desc: "Simple explanation" },
  { id: "executive", icon: "📋", label: "Executive",     desc: "Formal overview"    },
];

// ── Summarizers ───────────────────────────────────────────────────────────
function extractTopSentences(text, ratio = 0.4) {
  const sentences = text.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(s => s.length > 0);
  if (!sentences.length) return [];
  const freq = {};
  sentences.forEach(s => s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).forEach(w => { if (w.length > 3) freq[w] = (freq[w] || 0) + 1; }));
  const scored = sentences.map(s => ({ sentence: s, score: s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).reduce((n, w) => n + (freq[w] || 0), 0) }));
  const topSet = new Set([...scored].sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.ceil(sentences.length * ratio))).map(s => s.sentence));
  return sentences.filter(s => topSet.has(s));
}

function summarizeBullets(t)   { return extractTopSentences(t, 0.35).map(s => `• ${s}`).join("\n"); }
function summarizeActions(t) {
  const kw = /\b(need to|must|should|will|todo|to-do|action|follow up|follow-up|assign|complete|finish|send|review|update|check|schedule|prepare|create|fix|resolve|ensure|confirm|contact|submit|deliver|implement|test|deploy|discuss|decide|approve|track|monitor|report)\b/i;
  const acts = t.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean).filter(s => kw.test(s));
  return acts.length ? acts.map(s => `☑ ${s}`).join("\n") : "☑ No explicit action items detected.\n\nTip: Action items usually contain words like 'need to', 'must', 'should', 'follow up', or 'assign'.";
}
function summarizeELI5(t) {
  const core = extractTopSentences(t, 0.3).join(" ")
    .replace(/\b(utilize|leverage|facilitate|implement|methodology|paradigm|synergy|holistic|robust|scalable|optimize|streamline)\b/gi, m =>
      ({ utilize:"use",leverage:"use",facilitate:"help",implement:"do",methodology:"way",paradigm:"idea",synergy:"teamwork",holistic:"full",robust:"strong",scalable:"growable",optimize:"improve",streamline:"simplify" })[m.toLowerCase()] || m
    ).replace(/\s{2,}/g, " ").trim();
  return `🎈 Here's the simple version:\n\n${core}\n\nIn other words: think of it like explaining to a curious 5-year-old — the main idea is what matters most, not the details.`;
}
function summarizeExecutive(t) {
  return `Executive Summary\n\n${extractTopSentences(t, 0.4).join(" ").replace(/\s{2,}/g, " ").trim()}`;
}
function summarize(text, mode) {
  if (mode === "bullets")   return summarizeBullets(text);
  if (mode === "actions")   return summarizeActions(text);
  if (mode === "eli5")      return summarizeELI5(text);
  if (mode === "executive") return summarizeExecutive(text);
  return summarizeBullets(text);
}

// ── Entity extractor ──────────────────────────────────────────────────────
const SW = new Set(["the","a","an","and","or","but","in","on","at","to","for","of","with","by","from","is","are","was","were","be","been","being","have","has","had","do","does","did","will","would","could","should","may","might","this","that","these","those","it","its","we","our","they","their","you","your","he","she","him","her","his","i","me","my","not","also","just","so","as","if","then","than","when","where","which","who","what","how","all","any","each","more","most","other","some","such","into","about","after","before","between","through","during","over","under","again","further","once","here","there","both","few","very","can","now"]);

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
  return t.trim();
}
async function extractTextFromImage(file, onProgress) {
  const worker = await createWorker("eng", 1, { logger: m => { if (m.status === "recognizing text" && onProgress) onProgress(Math.round(m.progress * 100)); } });
  const { data: { text } } = await worker.recognize(file);
  await worker.terminate();
  return text.trim();
}

// ── App Component ─────────────────────────────────────────────────────────
export default function App() {
  const [notes,        setNotes]        = useState("");
  const [summary,      setSummary]      = useState("");
  const [loading,      setLoading]      = useState(false);
  const [wordCount,    setWordCount]    = useState(0);
  const [toneMode,     setToneMode]     = useState("bullets");
  const [copied,       setCopied]       = useState(false);
  const [entities,     setEntities]     = useState([]);
  const [flashcards,   setFlashcards]   = useState([]);
  const [showCards,    setShowCards]    = useState(false);
  const [cardIdx,      setCardIdx]      = useState(0);
  const [flipped,      setFlipped]      = useState(false);
  const [showMap,      setShowMap]      = useState(false);
  const [uploadState,  setUploadState]  = useState("idle");
  const [ocrPct,       setOcrPct]       = useState(0);
  const [uploadedFile, setUploadedFile] = useState(null);
  const [dragOver,     setDragOver]     = useState(false);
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
  const handleDrop      = (e) => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files?.[0]; if (f) processFile(f); };
  const clearUpload     = () => { setUploadState("idle"); setUploadedFile(null); setOcrPct(0); };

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
  const handleCopy  = () => { navigator.clipboard.writeText(summary); setCopied(true); setTimeout(() => setCopied(false), 1800); };

  const openCards  = () => { setShowCards(true); setCardIdx(0); setFlipped(false); };
  const closeCards = () => { setShowCards(false); setCardIdx(0); setFlipped(false); };
  const nextCard   = () => { if (cardIdx < flashcards.length - 1) { setCardIdx(i => i + 1); setFlipped(false); } };
  const prevCard   = () => { if (cardIdx > 0) { setCardIdx(i => i - 1); setFlipped(false); } };

  const activeTone = TONE_MODES.find(t => t.id === toneMode);

  // ── Summary body ──
  const renderSummaryBody = () => {
    if (toneMode === "bullets" || toneMode === "actions") {
      return (
        <ul className="summary-list">
          {summary.split("\n").filter(Boolean).map((line, i) => (
            <li key={i}>
              <span className="bullet">{toneMode === "actions" ? "☑" : "•"}</span>
              <span>{line.replace(/^[•☑]\s*/, "")}</span>
            </li>
          ))}
        </ul>
      );
    }
    if (toneMode === "eli5") {
      const [h, ...rest] = summary.split("\n\n");
      return (
        <>
          <p className="summary-eli5-heading">{h}</p>
          {rest.map((b, i) => <p key={i} className="summary-text">{b}</p>)}
        </>
      );
    }
    if (toneMode === "executive") {
      const [h, , ...rest] = summary.split("\n");
      return (
        <>
          <p className="summary-exec-heading">{h}</p>
          <p className="summary-text">{rest.join(" ")}</p>
        </>
      );
    }
    return <p className="summary-text">{summary}</p>;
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
          <div className="header-icon-wrap"><span>✦</span></div>
          <h1 className="app-title">Notes Summarizer</h1>
          <p className="app-subtitle">Paste notes, upload a file, and get a crisp summary instantly</p>
        </div>

        {/* Main card */}
        <div className="main-card">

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

          {/* Divider */}
          <div className="section-divider">
            <div className="divider-line" />
            <span className="divider-text">or type / paste below</span>
            <div className="divider-line" />
          </div>

          {/* Textarea */}
          <div>
            <textarea
              className="notes-textarea"
              placeholder="Start typing or paste your notes here…"
              value={notes}
              onChange={handleChange}
              rows={8}
            />
            <div className="textarea-footer">
              <span className="word-count">{wordCount} words</span>
              {notes && <button className="clear-btn" onClick={handleClear}>✕ Clear</button>}
            </div>
          </div>

          {/* Tone selector */}
          <div>
            <span className="tone-section-label">Output style</span>
            <div className="tone-grid">
              {TONE_MODES.map(m => (
                <button
                  key={m.id}
                  className={`tone-btn${toneMode === m.id ? " active" : ""}`}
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

          {/* Summarize button */}
          <button
            className="summarize-btn"
            onClick={handleSummarize}
            disabled={!notes.trim() || loading}
          >
            {loading
              ? <><span className="btn-spinner" />Summarizing…</>
              : <><span>⚡</span>{activeTone ? `Summarize as ${activeTone.label}` : "Summarize Notes"}</>
            }
          </button>

          {/* Summary output */}
          {summary && (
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
          )}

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

          {/* Flashcard + Mind Map buttons */}
          {hasActions && (
            <div className={`action-btns-row${flashcards.length === 0 || !summary ? " single" : ""}`}>
              {flashcards.length > 0 && (
                <button className="action-btn flashcard" onClick={openCards}>
                  🎴 Flashcards <span className="action-btn-count">({flashcards.length})</span>
                </button>
              )}
              {summary && (
                <button className="action-btn mindmap" onClick={() => setShowMap(true)}>
                  🧠 Mind Map
                </button>
              )}
            </div>
          )}

        </div>{/* end main-card */}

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
