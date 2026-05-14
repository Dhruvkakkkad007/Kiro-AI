import { useState, useRef, useCallback } from "react";
import { createWorker } from "tesseract.js";
import * as pdfjsLib from "pdfjs-dist";
import "./App.css";

// ── PDF.js worker (bundled via pdfjs-dist) ────────────────────────────────
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.mjs",
  import.meta.url
).toString();

// ── Tone modes config ──────────────────────────────────────────────────────
const TONE_MODES = [
  { id: "bullets",   icon: "≡",  label: "Bullet Points",     desc: "Quick scanning"      },
  { id: "actions",   icon: "✔",  label: "Action Items",      desc: "Extract To-Dos"      },
  { id: "eli5",      icon: "🎈", label: "ELI5",              desc: "Simple explanation"  },
  { id: "executive", icon: "📋", label: "Executive Summary", desc: "Formal overview"     },
];

// ── Core sentence extractor ────────────────────────────────────────────────
function extractTopSentences(text, ratio = 0.4) {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (sentences.length === 0) return [];

  const wordFreq = {};
  sentences.forEach((s) =>
    s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).forEach((w) => {
      if (w.length > 3) wordFreq[w] = (wordFreq[w] || 0) + 1;
    })
  );

  const scored = sentences.map((s) => {
    const words = s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/);
    return { sentence: s, score: words.reduce((sum, w) => sum + (wordFreq[w] || 0), 0) };
  });

  const topCount = Math.max(1, Math.ceil(sentences.length * ratio));
  const topSet = new Set(
    [...scored].sort((a, b) => b.score - a.score).slice(0, topCount).map((s) => s.sentence)
  );
  return sentences.filter((s) => topSet.has(s));
}

// ── Per-mode summarizers ───────────────────────────────────────────────────
function summarizeBullets(text) {
  return extractTopSentences(text, 0.35).map((s) => `• ${s}`).join("\n");
}

function summarizeActions(text) {
  const kw = /\b(need to|must|should|will|todo|to-do|action|follow up|follow-up|assign|complete|finish|send|review|update|check|schedule|prepare|create|fix|resolve|ensure|confirm|contact|submit|deliver|implement|test|deploy|discuss|decide|approve|track|monitor|report)\b/i;
  const sentences = text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const actions = sentences.filter((s) => kw.test(s));
  if (actions.length === 0)
    return "☑ No explicit action items detected.\n\nTip: Action items usually contain words like 'need to', 'must', 'should', 'follow up', or 'assign'.";
  return actions.map((s) => `☑ ${s}`).join("\n");
}

function summarizeELI5(text) {
  const core = extractTopSentences(text, 0.3).join(" ")
    .replace(/\b(utilize|leverage|facilitate|implement|methodology|paradigm|synergy|holistic|robust|scalable|optimize|streamline)\b/gi, (m) =>
      ({ utilize:"use", leverage:"use", facilitate:"help", implement:"do", methodology:"way", paradigm:"idea", synergy:"teamwork", holistic:"full", robust:"strong", scalable:"growable", optimize:"improve", streamline:"simplify" })[m.toLowerCase()] || m
    ).replace(/\s{2,}/g, " ").trim();
  return `🎈 Here's the simple version:\n\n${core}\n\nIn other words: think of it like explaining to a curious 5-year-old — the main idea is what matters most, not the details.`;
}

function summarizeExecutive(text) {
  const para = extractTopSentences(text, 0.4).join(" ").replace(/\s{2,}/g, " ").trim();
  return `Executive Summary\n\n${para}`;
}

function summarize(text, mode) {
  switch (mode) {
    case "bullets":   return summarizeBullets(text);
    case "actions":   return summarizeActions(text);
    case "eli5":      return summarizeELI5(text);
    case "executive": return summarizeExecutive(text);
    default:          return summarizeBullets(text);
  }
}

// ── Entity extractor ──────────────────────────────────────────────────────
const STOPWORDS = new Set([
  "the","a","an","and","or","but","in","on","at","to","for","of","with",
  "by","from","is","are","was","were","be","been","being","have","has",
  "had","do","does","did","will","would","could","should","may","might",
  "this","that","these","those","it","its","we","our","they","their",
  "you","your","he","she","him","her","his","i","me","my","not","also",
  "just","so","as","if","then","than","when","where","which","who","what",
  "how","all","any","each","more","most","other","some","such","into",
  "about","after","before","between","through","during","over","under",
  "again","further","once","here","there","both","few","very","can","now",
]);

// Patterns for named entity detection
const PATTERNS = {
  // Full names: two+ capitalised words not at sentence start
  names: /(?<![.!?]\s)(?<!\n)\b([A-Z][a-z]{1,20}(?:\s[A-Z][a-z]{1,20}){1,3})\b/g,
  // Dates: many common formats
  dates: /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?\b|\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b|\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b|\bQ[1-4]\s*\d{4}\b|\b\d{4}\b/gi,
  // Deadlines / time references
  deadlines: /\b(?:by|before|due|deadline|no later than|until|end of|eod|eow|asap|urgent|immediately)\s+[\w\s,]+?(?=[.!?,]|$)/gi,
  // Capitalised key terms (single words, not stopwords, not all-caps acronyms handled separately)
  keyTerms: /\b([A-Z][a-zA-Z]{3,})\b/g,
  // Acronyms
  acronyms: /\b([A-Z]{2,6})\b/g,
};

function extractEntities(text) {
  const found = {
    names:     new Set(),
    dates:     new Set(),
    deadlines: new Set(),
    keyTerms:  new Set(),
  };

  // Names
  for (const m of text.matchAll(PATTERNS.names)) {
    const val = m[1].trim();
    // Skip if it's a common sentence-start word or stopword
    if (!STOPWORDS.has(val.toLowerCase())) found.names.add(val);
  }

  // Dates
  for (const m of text.matchAll(PATTERNS.dates)) {
    found.dates.add(m[0].trim());
  }

  // Deadlines — grab the trigger word + up to 6 words after
  for (const m of text.matchAll(PATTERNS.deadlines)) {
    const snippet = m[0].trim().replace(/\s+/g, " ").split(/\s+/).slice(0, 7).join(" ");
    if (snippet.length > 3) found.deadlines.add(snippet);
  }

  // Key terms: capitalised words not in stopwords, not already a name
  const nameWords = new Set([...found.names].flatMap((n) => n.split(" ")));
  for (const m of text.matchAll(PATTERNS.keyTerms)) {
    const w = m[1];
    if (!STOPWORDS.has(w.toLowerCase()) && !nameWords.has(w) && w.length > 3) {
      found.keyTerms.add(w);
    }
  }
  // Acronyms into keyTerms
  for (const m of text.matchAll(PATTERNS.acronyms)) {
    const w = m[1];
    if (!STOPWORDS.has(w.toLowerCase())) found.keyTerms.add(w);
  }

  // High-frequency meaningful words as fallback key terms (if < 3 keyTerms found)
  if (found.keyTerms.size < 3) {
    const freq = {};
    text.toLowerCase().replace(/[^a-z\s]/g, "").split(/\s+/).forEach((w) => {
      if (w.length > 4 && !STOPWORDS.has(w)) freq[w] = (freq[w] || 0) + 1;
    });
    Object.entries(freq)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .forEach(([w]) => found.keyTerms.add(w.charAt(0).toUpperCase() + w.slice(1)));
  }

  // Build final tag list with category labels, capped per category
  const tags = [];
  [...found.names]   .slice(0, 5).forEach((v) => tags.push({ label: v, type: "name"     }));
  [...found.dates]   .slice(0, 5).forEach((v) => tags.push({ label: v, type: "date"     }));
  [...found.deadlines].slice(0,3).forEach((v) => tags.push({ label: v, type: "deadline" }));
  [...found.keyTerms].slice(0, 8).forEach((v) => tags.push({ label: v, type: "term"     }));

  return tags;
}

// ── Flashcard generator ───────────────────────────────────────────────────
function generateFlashcards(text) {
  const cards = [];

  // Pattern 1: "X is Y" definitions
  const isPattern = /([A-Z][^.!?]{3,60})\s+(?:is|are|refers to|means|represents?|denotes?|describes?)\s+([^.!?]{10,120}[.!?])/gi;
  for (const m of text.matchAll(isPattern)) {
    const term = m[1].trim();
    const def  = m[2].trim();
    if (term.split(/\s+/).length <= 8 && def.length > 15) {
      cards.push({ q: `What is ${term}?`, a: def });
    }
  }

  // Pattern 2: "X: Y" (colon-based definitions)
  const colonPattern = /^([A-Z][^:\n]{3,50}):\s*([^.\n]{15,150}[.!?]?)/gm;
  for (const m of text.matchAll(colonPattern)) {
    const term = m[1].trim();
    const def  = m[2].trim();
    if (term.split(/\s+/).length <= 6) {
      cards.push({ q: `Define ${term}`, a: def });
    }
  }

  // Pattern 3: Bullet points or numbered lists (concept extraction)
  const listPattern = /^[\s]*(?:[-•*]|\d+\.)\s+([A-Z][^.\n]{10,100}[.!?]?)/gm;
  for (const m of text.matchAll(listPattern)) {
    const statement = m[1].trim();
    // Try to extract a subject from the statement
    const subjectMatch = statement.match(/^([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})/);
    if (subjectMatch) {
      const subject = subjectMatch[1];
      cards.push({ q: `What do you know about ${subject}?`, a: statement });
    }
  }

  // Pattern 4: Question-answer pairs already in text
  const qaPattern = /([A-Z][^?]{5,80}\?)\s*([A-Z][^.!?]{10,150}[.!?])/g;
  for (const m of text.matchAll(qaPattern)) {
    cards.push({ q: m[1].trim(), a: m[2].trim() });
  }

  // Pattern 5: Key sentences as fill-in-the-blank (extract important nouns/verbs)
  const sentences = text.split(/[.!?]+/).map((s) => s.trim()).filter((s) => s.length > 30 && s.length < 150);
  sentences.slice(0, 5).forEach((sent) => {
    // Find a capitalised term or important word to blank out
    const blankMatch = sent.match(/\b([A-Z][a-z]{3,}(?:\s+[A-Z][a-z]+)?)\b/);
    if (blankMatch) {
      const blank = blankMatch[1];
      const question = sent.replace(blank, "______");
      cards.push({ q: `Fill in the blank: ${question}`, a: blank });
    }
  });

  // Deduplicate by question text, cap at 12 cards
  const seen = new Set();
  const unique = [];
  for (const card of cards) {
    const key = card.q.toLowerCase().replace(/\s+/g, " ");
    if (!seen.has(key) && unique.length < 12) {
      seen.add(key);
      unique.push(card);
    }
  }

  return unique;
}

// ── PDF text extractor ─────────────────────────────────────────────────────
async function extractTextFromPDF(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let fullText = "";
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    fullText += content.items.map((item) => item.str).join(" ") + "\n";
  }
  return fullText.trim();
}

// ── Image OCR extractor ────────────────────────────────────────────────────
async function extractTextFromImage(file, onProgress) {
  const worker = await createWorker("eng", 1, {
    logger: (m) => {
      if (m.status === "recognizing text" && onProgress) {
        onProgress(Math.round(m.progress * 100));
      }
    },
  });
  const { data: { text } } = await worker.recognize(file);
  await worker.terminate();
  return text.trim();
}

// ── Component ─────────────────────────────────────────────────────────────
export default function App() {
  const [notes, setNotes]           = useState("");
  const [summary, setSummary]       = useState("");
  const [loading, setLoading]       = useState(false);
  const [wordCount, setWordCount]   = useState(0);
  const [toneMode, setToneMode]     = useState("bullets");
  const [copied, setCopied]         = useState(false);
  const [entities, setEntities]     = useState([]);

  // Flashcard states
  const [flashcards, setFlashcards] = useState([]);
  const [showFlashcards, setShowFlashcards] = useState(false);
  const [currentCardIndex, setCurrentCardIndex] = useState(0);
  const [flipped, setFlipped]       = useState(false);

  // Upload states
  const [uploadState, setUploadState] = useState("idle"); // idle | extracting | done | error
  const [ocrProgress, setOcrProgress] = useState(0);
  const [uploadedFile, setUploadedFile] = useState(null);
  const [dragOver, setDragOver]       = useState(false);
  const fileInputRef = useRef(null);

  // ── Text helpers ──
  const applyExtractedText = (text) => {
    setNotes(text);
    const words = text.trim().split(/\s+/).filter(Boolean);
    setWordCount(words.length);
    setSummary("");
  };

  const handleChange = (e) => {
    const val = e.target.value;
    setNotes(val);
    setWordCount(val.trim() === "" ? 0 : val.trim().split(/\s+/).filter(Boolean).length);
    if (summary) { setSummary(""); setEntities([]); setFlashcards([]); setShowFlashcards(false); }
  };

  // ── File processing ──
  const processFile = useCallback(async (file) => {
    if (!file) return;

    const isImage = file.type.startsWith("image/");
    const isPDF   = file.type === "application/pdf";

    if (!isImage && !isPDF) {
      setUploadState("error");
      setUploadedFile({ name: file.name, error: "Unsupported file type. Please upload a PDF or image (JPG, PNG, WEBP)." });
      return;
    }

    setUploadedFile({ name: file.name, type: isImage ? "image" : "pdf" });
    setUploadState("extracting");
    setOcrProgress(0);

    try {
      let text = "";
      if (isPDF) {
        text = await extractTextFromPDF(file);
      } else {
        text = await extractTextFromImage(file, setOcrProgress);
      }

      if (!text || text.length < 10) {
        setUploadState("error");
        setUploadedFile((prev) => ({ ...prev, error: "Could not extract readable text. Try a clearer image or a text-based PDF." }));
        return;
      }

      applyExtractedText(text);
      setUploadState("done");
    } catch (err) {
      console.error(err);
      setUploadState("error");
      setUploadedFile((prev) => ({ ...prev, error: "Extraction failed. Please try again." }));
    }
  }, []);

  const handleFileInput = (e) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
    e.target.value = "";
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  };

  const handleDragOver = (e) => { e.preventDefault(); setDragOver(true); };
  const handleDragLeave = ()  => setDragOver(false);

  const clearUpload = () => {
    setUploadState("idle");
    setUploadedFile(null);
    setOcrProgress(0);
  };

  // ── Summarize ──
  const handleToneChange = (id) => {
    setToneMode(id);
    if (summary) { setSummary(""); setEntities([]); setFlashcards([]); setShowFlashcards(false); }
  };

  const handleSummarize = () => {
    if (!notes.trim()) return;
    setLoading(true);
    setSummary("");
    setEntities([]);
    setFlashcards([]);
    setShowFlashcards(false);
    setTimeout(() => {
      setSummary(summarize(notes, toneMode));
      setEntities(extractEntities(notes));
      const cards = generateFlashcards(notes);
      setFlashcards(cards);
      setLoading(false);
    }, 800);
  };

  const handleClear = () => {
    setNotes("");
    setSummary("");
    setWordCount(0);
    setEntities([]);
    setFlashcards([]);
    setShowFlashcards(false);
    clearUpload();
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(summary);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  // ── Flashcard handlers ──
  const handleCreateFlashcards = () => {
    setShowFlashcards(true);
    setCurrentCardIndex(0);
    setFlipped(false);
  };

  const handleCloseFlashcards = () => {
    setShowFlashcards(false);
    setCurrentCardIndex(0);
    setFlipped(false);
  };

  const handleFlipCard = () => setFlipped((prev) => !prev);

  const handleNextCard = () => {
    if (currentCardIndex < flashcards.length - 1) {
      setCurrentCardIndex((prev) => prev + 1);
      setFlipped(false);
    }
  };

  const handlePrevCard = () => {
    if (currentCardIndex > 0) {
      setCurrentCardIndex((prev) => prev - 1);
      setFlipped(false);
    }
  };

  const activeTone = TONE_MODES.find((t) => t.id === toneMode);

  // ── Summary renderer ──
  const renderSummary = () => {
    if (toneMode === "bullets" || toneMode === "actions") {
      return (
        <ul className="summary-list">
          {summary.split("\n").filter(Boolean).map((line, i) => (
            <li key={i} className="summary-list-item">{line}</li>
          ))}
        </ul>
      );
    }
    if (toneMode === "eli5") {
      const [heading, ...rest] = summary.split("\n\n");
      return (
        <>
          <p className="summary-eli5-heading">{heading}</p>
          {rest.map((block, i) => <p key={i} className="summary-text">{block}</p>)}
        </>
      );
    }
    if (toneMode === "executive") {
      const [heading, , ...rest] = summary.split("\n");
      return (
        <>
          <p className="summary-exec-heading">{heading}</p>
          <p className="summary-text">{rest.join(" ")}</p>
        </>
      );
    }
    return <p className="summary-text">{summary}</p>;
  };

  // ── Upload zone content ──
  const renderUploadZone = () => {
    if (uploadState === "extracting") {
      return (
        <div className="upload-status extracting">
          <span className="upload-spinner" />
          <div className="upload-status-text">
            <span className="upload-status-title">
              {uploadedFile?.type === "image" ? `Running OCR… ${ocrProgress}%` : "Reading PDF…"}
            </span>
            <span className="upload-status-sub">{uploadedFile?.name}</span>
          </div>
          {uploadedFile?.type === "image" && (
            <div className="ocr-progress-bar">
              <div className="ocr-progress-fill" style={{ width: `${ocrProgress}%` }} />
            </div>
          )}
        </div>
      );
    }

    if (uploadState === "done") {
      return (
        <div className="upload-status done">
          <span className="upload-status-icon">✓</span>
          <div className="upload-status-text">
            <span className="upload-status-title">Text extracted successfully</span>
            <span className="upload-status-sub">{uploadedFile?.name}</span>
          </div>
          <button className="upload-clear-btn" onClick={clearUpload} title="Remove file">✕</button>
        </div>
      );
    }

    if (uploadState === "error") {
      return (
        <div className="upload-status error">
          <span className="upload-status-icon">⚠</span>
          <div className="upload-status-text">
            <span className="upload-status-title">Extraction failed</span>
            <span className="upload-status-sub">{uploadedFile?.error}</span>
          </div>
          <button className="upload-clear-btn" onClick={clearUpload} title="Dismiss">✕</button>
        </div>
      );
    }

    // idle
    return (
      <>
        <div className="upload-icon-wrap">
          <span className="upload-icon">⬆</span>
        </div>
        <div className="upload-text">
          <span className="upload-title">Drop a file or <span className="upload-browse">browse</span></span>
          <span className="upload-hint">PDF · JPG · PNG · WEBP — handwritten or printed</span>
        </div>
      </>
    );
  };

  return (
    <div className="app-wrapper">
      <div className="card">

        {/* Header */}
        <div className="header">
          <div className="header-icon">✦</div>
          <h1 className="title">Notes Summarizer</h1>
          <p className="subtitle">Paste your notes and get a crisp summary instantly</p>
        </div>

        {/* ── Upload Zone ── */}
        <div
          className={`upload-zone ${dragOver ? "drag-over" : ""} ${uploadState !== "idle" ? "has-file" : ""}`}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onClick={() => uploadState === "idle" && fileInputRef.current?.click()}
          role="button"
          tabIndex={uploadState === "idle" ? 0 : -1}
          aria-label="Upload PDF or image for OCR"
          onKeyDown={(e) => e.key === "Enter" && uploadState === "idle" && fileInputRef.current?.click()}
        >
          {renderUploadZone()}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.pdf"
            className="upload-input"
            onChange={handleFileInput}
          />
        </div>

        {/* Divider */}
        <div className="input-divider">
          <span className="divider-line" />
          <span className="divider-text">or type / paste below</span>
          <span className="divider-line" />
        </div>

        {/* Textarea */}
        <div className="textarea-wrapper">
          <textarea
            className="notes-input"
            placeholder="Start typing or paste your notes here..."
            value={notes}
            onChange={handleChange}
            rows={8}
          />
          <div className="textarea-footer">
            <span className="word-count">{wordCount} words</span>
            {notes && (
              <button className="clear-btn" onClick={handleClear}>✕ Clear</button>
            )}
          </div>
        </div>

        {/* Tone & Format Selector */}
        <div className="tone-bar">
          <span className="tone-bar-label">Output style</span>
          <div className="tone-options">
            {TONE_MODES.map((mode) => (
              <button
                key={mode.id}
                className={`tone-btn ${toneMode === mode.id ? "active" : ""}`}
                onClick={() => handleToneChange(mode.id)}
                title={mode.desc}
                aria-pressed={toneMode === mode.id}
              >
                <span className="tone-icon">{mode.icon}</span>
                <span className="tone-label">{mode.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Summarize Button */}
        <button
          className={`summarize-btn ${loading ? "loading" : ""} ${!notes.trim() ? "disabled" : ""}`}
          onClick={handleSummarize}
          disabled={!notes.trim() || loading}
        >
          {loading ? (
            <span className="btn-content"><span className="spinner" />Summarizing…</span>
          ) : (
            <span className="btn-content">
              <span className="btn-icon">⚡</span>
              {activeTone ? `Summarize as ${activeTone.label}` : "Summarize Notes"}
            </span>
          )}
        </button>

        {/* Summary Output */}
        {summary && (
          <div className={`summary-box tone-${toneMode}`}>
            <div className="summary-header">
              <span className="summary-label">
                <span className="summary-tone-icon">{activeTone?.icon}</span>
                {activeTone?.label}
              </span>
              <button className="copy-btn" onClick={handleCopy}>
                {copied ? "✓ Copied" : "Copy"}
              </button>
            </div>
            <div className="summary-body">{renderSummary()}</div>
          </div>
        )}

        {/* Key Entity Tags */}
        {entities.length > 0 && (
          <div className="entities-section">
            <div className="entities-header">
              <span className="entities-label">🏷 Key Entities</span>
              <span className="entities-hint">Click a tag to search</span>
            </div>
            <div className="entities-row">
              {entities.map((entity, i) => {
                const googleUrl  = `https://www.google.com/search?q=${encodeURIComponent(entity.label)}`;
                const wikiUrl    = `https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(entity.label)}`;
                return (
                  <div key={i} className={`entity-tag type-${entity.type}`}>
                    <span className="entity-type-dot" />
                    <span className="entity-label">{entity.label}</span>
                    <span className="entity-actions">
                      <a
                        href={googleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="entity-action-btn"
                        title={`Search "${entity.label}" on Google`}
                        onClick={(e) => e.stopPropagation()}
                      >G</a>
                      <a
                        href={wikiUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="entity-action-btn wiki"
                        title={`Search "${entity.label}" on Wikipedia`}
                        onClick={(e) => e.stopPropagation()}
                      >W</a>
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="entities-legend">
              {[
                { type: "name",     label: "Name"     },
                { type: "date",     label: "Date"     },
                { type: "deadline", label: "Deadline" },
                { type: "term",     label: "Key Term" },
              ].map((l) => (
                <span key={l.type} className="legend-item">
                  <span className={`legend-dot type-${l.type}`} />
                  {l.label}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Create Flashcards Button */}
        {flashcards.length > 0 && !showFlashcards && (
          <button className="flashcard-trigger-btn" onClick={handleCreateFlashcards}>
            <span className="flashcard-trigger-icon">🎴</span>
            Create Flashcards ({flashcards.length})
          </button>
        )}

        {/* Flashcard Viewer Modal */}
        {showFlashcards && flashcards.length > 0 && (
          <div className="flashcard-modal-overlay" onClick={handleCloseFlashcards}>
            <div className="flashcard-modal" onClick={(e) => e.stopPropagation()}>
              <button className="flashcard-close-btn" onClick={handleCloseFlashcards} title="Close">✕</button>

              <div className="flashcard-header">
                <span className="flashcard-title">🎴 Flashcards</span>
                <span className="flashcard-counter">
                  {currentCardIndex + 1} / {flashcards.length}
                </span>
              </div>

              <div className={`flashcard ${flipped ? "flipped" : ""}`} onClick={handleFlipCard}>
                <div className="flashcard-inner">
                  <div className="flashcard-front">
                    <span className="flashcard-label">Question</span>
                    <p className="flashcard-text">{flashcards[currentCardIndex].q}</p>
                    <span className="flashcard-hint">Click to reveal answer</span>
                  </div>
                  <div className="flashcard-back">
                    <span className="flashcard-label">Answer</span>
                    <p className="flashcard-text">{flashcards[currentCardIndex].a}</p>
                    <span className="flashcard-hint">Click to flip back</span>
                  </div>
                </div>
              </div>

              <div className="flashcard-nav">
                <button
                  className="flashcard-nav-btn"
                  onClick={handlePrevCard}
                  disabled={currentCardIndex === 0}
                  title="Previous card"
                >
                  ← Prev
                </button>
                <button
                  className="flashcard-nav-btn"
                  onClick={handleNextCard}
                  disabled={currentCardIndex === flashcards.length - 1}
                  title="Next card"
                >
                  Next →
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
