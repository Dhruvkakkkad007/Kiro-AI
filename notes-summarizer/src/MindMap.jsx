import { useMemo, useState, useRef, useCallback } from "react";

// ── Build tree data from raw text ─────────────────────────────────────────
function parseTree(text) {
  if (!text || !text.trim()) {
    return { label: "No content", children: [] };
  }

  // Split into sentences
  const sentences = text
    .split(/[.!?\n]+/)
    .map(s => s.trim())
    .filter(s => s.length > 4)
    .slice(0, 30); // cap at 30 sentences

  if (sentences.length === 0) {
    return { label: text.substring(0, 60), children: [] };
  }

  // Root = first sentence
  const root = {
    label: sentences[0].length > 55 ? sentences[0].substring(0, 52) + "…" : sentences[0],
    children: [],
  };

  // Remaining sentences → group into up to 5 branches
  const rest = sentences.slice(1);
  if (rest.length === 0) return root;

  // Word frequency for clustering
  const freq = {};
  rest.forEach(s =>
    s.toLowerCase().replace(/[^a-z\s]/g, "").split(/\s+/).forEach(w => {
      if (w.length > 3) freq[w] = (freq[w] || 0) + 1;
    })
  );

  const topWords = Object.entries(freq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([w]) => w);

  if (topWords.length === 0) {
    // No keywords — just make each sentence a direct child
    rest.slice(0, 6).forEach(s => {
      root.children.push({
        label: s.length > 50 ? s.substring(0, 47) + "…" : s,
        children: [],
      });
    });
    return root;
  }

  // Bucket sentences by keyword
  const buckets = {};
  topWords.forEach(w => (buckets[w] = []));
  const used = new Set();

  rest.forEach(s => {
    const lower = s.toLowerCase();
    for (const w of topWords) {
      if (lower.includes(w) && !used.has(s)) {
        buckets[w].push(s);
        used.add(s);
        break;
      }
    }
  });

  // Leftover → first bucket
  rest.filter(s => !used.has(s)).forEach(s => {
    buckets[topWords[0]].push(s);
  });

  // Build branch nodes
  topWords.forEach(word => {
    const items = buckets[word];
    if (!items || items.length === 0) return;
    const branch = {
      label: word.charAt(0).toUpperCase() + word.slice(1),
      children: items.slice(0, 4).map(s => ({
        label: s.length > 45 ? s.substring(0, 42) + "…" : s,
        children: [],
      })),
    };
    root.children.push(branch);
  });

  return root;
}

// ── Layout: assign x/y to every node ─────────────────────────────────────
const NODE_W = 160;
const NODE_H = 44;
const H_GAP = 80;   // horizontal gap between levels
const V_GAP = 18;   // vertical gap between siblings

function layoutTree(node, depth = 0) {
  // Recursively compute subtree height
  if (!node.children || node.children.length === 0) {
    node._h = NODE_H;
    node._depth = depth;
    return node;
  }
  node.children.forEach(c => layoutTree(c, depth + 1));
  const totalH = node.children.reduce((s, c) => s + c._h, 0)
    + V_GAP * (node.children.length - 1);
  node._h = Math.max(NODE_H, totalH);
  node._depth = depth;
  return node;
}

function assignPositions(node, x, y) {
  node.x = x;
  node.y = y - NODE_H / 2;

  if (!node.children || node.children.length === 0) return;

  const totalH = node.children.reduce((s, c) => s + c._h, 0)
    + V_GAP * (node.children.length - 1);

  let cy = y - totalH / 2;
  node.children.forEach(child => {
    const childCY = cy + child._h / 2;
    assignPositions(child, x + NODE_W + H_GAP, childCY);
    cy += child._h + V_GAP;
  });
}

function collectNodes(node, arr = []) {
  arr.push(node);
  (node.children || []).forEach(c => collectNodes(c, arr));
  return arr;
}

function collectEdges(node, arr = []) {
  (node.children || []).forEach(c => {
    arr.push({
      x1: node.x + NODE_W,
      y1: node.y + NODE_H / 2,
      x2: c.x,
      y2: c.y + NODE_H / 2,
    });
    collectEdges(c, arr);
  });
  return arr;
}

// ── Depth colours ─────────────────────────────────────────────────────────
const DEPTH_COLORS = [
  { bg: "#5b21b6", border: "#a78bfa", text: "#fff" },
  { bg: "rgba(124,58,237,0.25)", border: "#a78bfa", text: "#c4b5fd" },
  { bg: "rgba(37,99,235,0.2)", border: "#60a5fa", text: "#93c5fd" },
  { bg: "rgba(5,150,105,0.18)", border: "#34d399", text: "#6ee7b7" },
];
function dc(depth) { return DEPTH_COLORS[Math.min(depth, DEPTH_COLORS.length - 1)]; }

// ── SVG Mind Map ──────────────────────────────────────────────────────────
export default function MindMap({ text }) {
  const svgRef = useRef(null);
  const [pan, setPan] = useState({ x: 40, y: 0 });
  const [zoom, setZoom] = useState(1);
  const dragging = useRef(false);
  const lastPos = useRef({ x: 0, y: 0 });

  const { nodes, edges, svgH } = useMemo(() => {
    const tree = parseTree(text);
    layoutTree(tree);
    assignPositions(tree, 0, tree._h / 2);
    const allNodes = collectNodes(tree);
    const allEdges = collectEdges(tree);
    const maxY = Math.max(...allNodes.map(n => n.y + NODE_H));
    return { nodes: allNodes, edges: allEdges, svgH: maxY + 60 };
  }, [text]);

  // Pan handlers
  const onMouseDown = useCallback(e => {
    dragging.current = true;
    lastPos.current = { x: e.clientX, y: e.clientY };
  }, []);

  const onMouseMove = useCallback(e => {
    if (!dragging.current) return;
    const dx = e.clientX - lastPos.current.x;
    const dy = e.clientY - lastPos.current.y;
    lastPos.current = { x: e.clientX, y: e.clientY };
    setPan(p => ({ x: p.x + dx, y: p.y + dy }));
  }, []);

  const onMouseUp = useCallback(() => { dragging.current = false; }, []);

  const onWheel = useCallback(e => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    setZoom(z => Math.min(3, Math.max(0.3, z * delta)));
  }, []);

  const svgW = Math.max(...nodes.map(n => n.x + NODE_W)) + 60;

  return (
    <div
      style={{ width: "100%", height: "100%", overflow: "hidden", cursor: "grab", background: "transparent" }}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseUp}
      onWheel={onWheel}
    >
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        style={{ display: "block" }}
      >
        <defs>
          <marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
            <path d="M0,0 L0,6 L8,3 z" fill="rgba(167,139,250,0.5)" />
          </marker>
        </defs>

        <g transform={`translate(${pan.x}, ${pan.y + 40}) scale(${zoom})`}>
          {/* Edges */}
          {edges.map((e, i) => {
            const mx = (e.x1 + e.x2) / 2;
            return (
              <path
                key={i}
                d={`M${e.x1},${e.y1} C${mx},${e.y1} ${mx},${e.y2} ${e.x2},${e.y2}`}
                fill="none"
                stroke="rgba(167,139,250,0.4)"
                strokeWidth="1.5"
                markerEnd="url(#arrow)"
              />
            );
          })}

          {/* Nodes */}
          {nodes.map((node, i) => {
            const c = dc(node._depth);
            return (
              <g key={i} transform={`translate(${node.x}, ${node.y})`}>
                <rect
                  width={NODE_W}
                  height={NODE_H}
                  rx="8"
                  ry="8"
                  fill={c.bg}
                  stroke={c.border}
                  strokeWidth="1.5"
                  style={{ filter: "drop-shadow(0 2px 8px rgba(0,0,0,0.4))" }}
                />

                <foreignObject width={NODE_W} height={NODE_H}>
                  <div
                    xmlns="http://www.w3.org/1999/xhtml"
                    style={{
                      width: NODE_W,
                      height: NODE_H,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      padding: "4px 8px",
                      boxSizing: "border-box",
                      color: c.text,
                      fontSize: node._depth === 0 ? 13 : 11,
                      fontWeight: node._depth === 0 ? 700 : 500,
                      fontFamily: "Inter, sans-serif",
                      textAlign: "center",
                      lineHeight: 1.3,
                      overflow: "hidden",
                      wordBreak: "break-word",
                    }}
                  >
                    {node.label}
                  </div>
                </foreignObject>
              </g>
            );
          })}
        </g>
      </svg>

      {/* Zoom controls */}
      <div style={{
        position: "absolute", bottom: 16, right: 16,
        display: "flex", flexDirection: "column", gap: 4,
      }}>
        {[["＋", 1.2], ["－", 0.8], ["⟳", null]].map(([label, factor]) => (
          <button
            key={label}
            onClick={() => factor ? setZoom(z => Math.min(3, Math.max(0.3, z * factor))) : (setZoom(1), setPan({ x: 40, y: 0 }))}
            style={{
              width: 30, height: 30, borderRadius: 6,
              background: "rgba(255,255,255,0.08)",
              border: "1px solid rgba(255,255,255,0.15)",
              color: "#c4b5fd", fontSize: 14, cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
