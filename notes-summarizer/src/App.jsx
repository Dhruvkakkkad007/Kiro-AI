import { useState } from "react";
import "./App.css";

function summarizeText(text) {
  // Split into sentences
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (sentences.length === 0) return "";

  // Score sentences by word frequency
  const wordFreq = {};
  sentences.forEach((sentence) => {
    sentence
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/)
      .forEach((word) => {
        if (word.length > 3) {
          wordFreq[word] = (wordFreq[word] || 0) + 1;
        }
      });
  });

  const scored = sentences.map((sentence) => {
    const words = sentence
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/);
    const score = words.reduce((sum, w) => sum + (wordFreq[w] || 0), 0);
    return { sentence, score };
  });

  // Pick top ~30% sentences, minimum 1
  const topCount = Math.max(1, Math.ceil(sentences.length * 0.3));
  const topSentences = [...scored]
    .sort((a, b) => b.score - a.score)
    .slice(0, topCount)
    .map((s) => s.sentence);

  // Return in original order
  return sentences
    .filter((s) => topSentences.includes(s))
    .join(" ");
}

export default function App() {
  const [notes, setNotes] = useState("");
  const [summary, setSummary] = useState("");
  const [loading, setLoading] = useState(false);
  const [wordCount, setWordCount] = useState(0);

  const handleChange = (e) => {
    const val = e.target.value;
    setNotes(val);
    const words = val.trim().split(/\s+/).filter((w) => w.length > 0);
    setWordCount(val.trim() === "" ? 0 : words.length);
    if (summary) setSummary("");
  };

  const handleSummarize = () => {
    if (!notes.trim()) return;
    setLoading(true);
    setSummary("");
    setTimeout(() => {
      const result = summarizeText(notes);
      setSummary(result);
      setLoading(false);
    }, 800);
  };

  const handleClear = () => {
    setNotes("");
    setSummary("");
    setWordCount(0);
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

        {/* Textarea */}
        <div className="textarea-wrapper">
          <textarea
            className="notes-input"
            placeholder="Start typing or paste your notes here..."
            value={notes}
            onChange={handleChange}
            rows={10}
          />
          <div className="textarea-footer">
            <span className="word-count">{wordCount} words</span>
            {notes && (
              <button className="clear-btn" onClick={handleClear}>
                ✕ Clear
              </button>
            )}
          </div>
        </div>

        {/* Summarize Button */}
        <button
          className={`summarize-btn ${loading ? "loading" : ""} ${!notes.trim() ? "disabled" : ""}`}
          onClick={handleSummarize}
          disabled={!notes.trim() || loading}
        >
          {loading ? (
            <span className="btn-content">
              <span className="spinner" />
              Summarizing...
            </span>
          ) : (
            <span className="btn-content">
              <span className="btn-icon">⚡</span>
              Summarize Notes
            </span>
          )}
        </button>

        {/* Summary Output */}
        {summary && (
          <div className="summary-box">
            <div className="summary-header">
              <span className="summary-label">✦ Summary</span>
              <button
                className="copy-btn"
                onClick={() => navigator.clipboard.writeText(summary)}
              >
                Copy
              </button>
            </div>
            <p className="summary-text">{summary}</p>
          </div>
        )}
      </div>
    </div>
  );
}
