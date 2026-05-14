import { useCallback, useMemo } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  useNodesState,
  useEdgesState,
  addEdge,
  Handle,
  Position,
  MarkerType,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

// ── Colour palette per depth ───────────────────────────────────────────────
const DEPTH_STYLES = [
  // depth 0 — root
  { bg: "linear-gradient(135deg,#7c3aed,#4f46e5)", border: "#a78bfa", color: "#fff",     fontSize: 15, fontWeight: 700, padding: "12px 22px", borderRadius: 16 },
  // depth 1 — branches
  { bg: "rgba(167,139,250,0.18)",                  border: "#a78bfa", color: "#c4b5fd",  fontSize: 13, fontWeight: 600, padding: "9px 16px",  borderRadius: 12 },
  // depth 2 — leaves
  { bg: "rgba(96,165,250,0.12)",                   border: "#60a5fa", color: "#93c5fd",  fontSize: 12, fontWeight: 500, padding: "7px 13px",  borderRadius: 10 },
  // depth 3+ — deep leaves
  { bg: "rgba(52,211,153,0.1)",                    border: "#34d399", color: "#6ee7b7",  fontSize: 11, fontWeight: 500, padding: "6px 11px",  borderRadius: 8  },
];

function depthStyle(depth) {
  return DEPTH_STYLES[Math.min(depth, DEPTH_STYLES.length - 1)];
}

// ── Custom node ────────────────────────────────────────────────────────────
function MindNode({ data }) {
  const s = depthStyle(data.depth);
  return (
    <div
      style={{
        background: s.bg,
        border: `1.5px solid ${s.border}`,
        borderRadius: s.borderRadius,
        padding: s.padding,
        color: s.color,
        fontSize: s.fontSize,
        fontWeight: s.fontWeight,
        fontFamily: "'Inter','Segoe UI',sans-serif",
        maxWidth: 220,
        textAlign: "center",
        lineHeight: 1.4,
        boxShadow: `0 4px 20px rgba(0,0,0,0.35)`,
        backdropFilter: "blur(8px)",
        cursor: "default",
        userSelect: "none",
      }}
    >
      <Handle type="target" position={Position.Left}  style={{ opacity: 0 }} />
      {data.label}
      <Handle type="source" position={Position.Right} style={{ opacity: 0 }} />
    </div>
  );
}

const nodeTypes = { mind: MindNode };
export function buildMindMapData(text) {
  const nodes = [];
  const edges = [];
  let nodeId = 0;

  const mk = (label, depth, x, y) => {
    const id = `n${nodeId++}`;
    nodes.push({ id, type: "mind", position: { x, y }, data: { label, depth } });
    return id;
  };

  const connect = (src, tgt) => {
    edges.push({
      id: `e${src}-${tgt}`,
      source: src,
      target: tgt,
      type: "smoothstep",
      animated: false,
      style: { stroke: "rgba(167,139,250,0.45)", strokeWidth: 1.5 },
      markerEnd: { type: MarkerType.ArrowClosed, color: "rgba(167,139,250,0.6)", width: 12, height: 12 },
    });
  };

  // ── Extract topic + branches from text ──
  const sentences = text
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 10);

  if (sentences.length === 0) return { nodes, edges };

  // Root = first meaningful sentence (truncated)
  const rootLabel = sentences[0].length > 60
    ? sentences[0].slice(0, 57) + "…"
    : sentences[0];
  const rootId = mk(rootLabel, 0, 0, 0);

  // Group remaining sentences into up to 6 branches by keyword clustering
  const remaining = sentences.slice(1);

  // Simple clustering: group by shared high-freq words
  const freq = {};
  remaining.forEach((s) =>
    s.toLowerCase().replace(/[^a-z\s]/g, "").split(/\s+/).forEach((w) => {
      if (w.length > 4) freq[w] = (freq[w] || 0) + 1;
    })
  );

  // Pick top branch keywords
  const branchWords = Object.entries(freq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([w]) => w);

  // Assign each sentence to its best branch word
  const buckets = {};
  branchWords.forEach((w) => (buckets[w] = []));
  const assigned = new Set();

  remaining.forEach((s) => {
    const lower = s.toLowerCase();
    for (const w of branchWords) {
      if (lower.includes(w) && !assigned.has(s)) {
        buckets[w].push(s);
        assigned.add(s);
        break;
      }
    }
  });

  // Sentences that didn't match any branch word → "Other"
  const unassigned = remaining.filter((s) => !assigned.has(s));
  if (unassigned.length > 0) {
    buckets["other"] = unassigned;
    branchWords.push("other");
  }

  // Layout: branches fan out radially from root
  const activeBranches = branchWords.filter((w) => buckets[w]?.length > 0);
  const branchCount = activeBranches.length;
  const BRANCH_X = 320;
  const LEAF_X   = 620;

  activeBranches.forEach((word, bi) => {
    const branchY = (bi - (branchCount - 1) / 2) * 130;
    const branchLabel = word.charAt(0).toUpperCase() + word.slice(1);
    const branchId = mk(branchLabel, 1, BRANCH_X, branchY);
    connect(rootId, branchId);

    const leaves = buckets[word].slice(0, 4); // max 4 leaves per branch
    leaves.forEach((sent, li) => {
      const leafLabel = sent.length > 70 ? sent.slice(0, 67) + "…" : sent;
      const leafY = branchY + (li - (leaves.length - 1) / 2) * 80;
      const leafId = mk(leafLabel, 2, LEAF_X, leafY);
      connect(branchId, leafId);
    });
  });

  return { nodes, edges };
}

// ── Mind-map data builder ──────────────────────────────────────────────────
export default function MindMap({ text }) {
  const { nodes: initNodes, edges: initEdges } = useMemo(
    () => buildMindMapData(text),
    [text]
  );

  const [nodes, , onNodesChange] = useNodesState(initNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initEdges);

  const onConnect = useCallback(
    (params) => setEdges((eds) => addEdge(params, eds)),
    [setEdges]
  );

  return (
    <div style={{ width: "100%", height: "100%" }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.25 }}
        minZoom={0.3}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          color="rgba(167,139,250,0.08)"
          gap={28}
          size={1.5}
          variant="dots"
        />
        <Controls
          style={{
            background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: 10,
          }}
        />
        <MiniMap
          nodeColor={(n) => depthStyle(n.data?.depth ?? 0).border}
          maskColor="rgba(0,0,0,0.55)"
          style={{
            background: "rgba(15,12,41,0.8)",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: 10,
          }}
        />
      </ReactFlow>
    </div>
  );
}
