import { useEffect, useMemo, useState } from "react";
import ReactFlow, {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlowProvider,
  useReactFlow,
} from "reactflow";
import "reactflow/dist/style.css";
import { FileCode2, FolderClosed, FolderOpen } from "lucide-react";

function SourceNode({ data }) {
  return (
    <div className={`mf-node ${data.active ? "active" : ""}`}>
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
      <div className="mf-node-top">
        <FileCode2 size={15} />
        <span>{data.label}</span>
        <span className="mf-node-dot" />
      </div>
      <div className="mf-node-path">{data.path}</div>
      <div className="mf-node-foot">
        {(data.citations || []).join(" · ")}
        <span>view source ↗</span>
      </div>
    </div>
  );
}

function QuestionNode({ data }) {
  return (
    <div className="mf-question-node">
      <Handle type="source" position={Position.Right} />
      <span>QUESTION</span>
      <strong>{data.label}</strong>
      <small>Connected to retrieved source evidence</small>
    </div>
  );
}

function FolderNode({ data }) {
  const parent = data.path.includes("/") ? data.path.slice(0, data.path.lastIndexOf("/")) : "";
  return (
    <div className="mf-folder-node" onClick={() => data.onOpen?.(data.path)}>
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
      <div className="mf-folder-top">
        <FolderClosed size={17} />
        <span title={data.path}>{data.label}</span>
      </div>
      <div className="mf-folder-parent">{parent || (data.path ? "repository root" : "root files")}</div>
      <div className="mf-folder-foot">
        <strong>{data.count}</strong> {data.count === 1 ? "file" : "files"}
        <span>open ↗</span>
      </div>
    </div>
  );
}

function ExpandedFolderNode({ data }) {
  return (
    <div className="mf-folder-node expanded" onClick={() => data.onClose?.()}>
      <Handle type="source" position={Position.Right} />
      <div className="mf-folder-top">
        <FolderOpen size={17} />
        <span title={data.path}>{data.label}</span>
      </div>
      <div className="mf-folder-parent">{data.path || "root files"}</div>
      <div className="mf-folder-foot">
        <strong>{data.count}</strong> {data.count === 1 ? "file" : "files"}
        <span>◂ back to folders</span>
      </div>
    </div>
  );
}

const nodeTypes = {
  source: SourceNode,
  question: QuestionNode,
  folder: FolderNode,
  folderOpen: ExpandedFolderNode,
};

function folderOf(path) {
  const i = (path || "").lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}

/* Two-scale layout: folders first (every indexed file grouped by directory),
   click a folder to open its files. Both scales are laid out in a grid so a
   large repository stays readable instead of collapsing into one flat band. */
function gridPositions(count, col = 300, row = 168) {
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
  return Array.from({ length: count }, (_, i) => ({
    x: (i % cols) * col,
    y: Math.floor(i / cols) * row,
  }));
}

function InnerDiagram({ nodes, edges, onSource, active, fitKey }) {
  const { fitView } = useReactFlow();
  const [openFolder, setOpenFolder] = useState(null);
  // A new repository (or a fresh answer) resets the drill-down.
  useEffect(() => setOpenFolder(null), [nodes]);

  const questionNode = nodes.find((n) => n.kind === "question");
  const isRepoMap = !questionNode && nodes.length > 0;

  const folders = useMemo(() => {
    const map = new Map();
    for (const n of nodes) {
      const folder = folderOf(n.path);
      if (!map.has(folder)) map.set(folder, []);
      map.get(folder).push(n);
    }
    return map;
  }, [nodes]);

  const rendered = useMemo(() => {
    if (openFolder !== null && folders.has(openFolder)) {
      const files = folders.get(openFolder);
      const pos = gridPositions(files.length + 1);
      return [
        {
          id: "folder",
          type: "folderOpen",
          position: pos[0],
          data: {
            path: openFolder,
            label: openFolder.split("/").pop() || "root files",
            count: files.length,
            onClose: () => setOpenFolder(null),
          },
        },
        ...files.map((n, i) => ({
          id: n.id,
          type: "source",
          position: pos[i + 1],
          data: { ...n, active: active === n.path },
        })),
      ];
    }
    if (isRepoMap) {
      const list = [...folders.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      const pos = gridPositions(list.length, 320, 176);
      return list.map(([path, files], i) => ({
        id: "dir:" + path,
        type: "folder",
        position: pos[i],
        data: {
          path,
          count: files.length,
          label: path.split("/").pop() || "repository root",
          onOpen: setOpenFolder,
        },
      }));
    }
    // Answer mode: question node on the left, retrieved files in a grid.
    const cols = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, nodes.length - 1))));
    let fileIndex = 0;
    return nodes.map((n) => {
      if (n.kind === "question")
        return { id: n.id, type: "question", position: { x: 0, y: 200 }, data: n };
      const col = fileIndex % cols;
      const row = Math.floor(fileIndex / cols);
      fileIndex += 1;
      return {
        id: n.id,
        type: "source",
        position: { x: 380 + col * 310, y: row * 150 },
        data: { ...n, active: active === n.path },
      };
    });
  }, [nodes, folders, openFolder, isRepoMap, active]);

  const drawnEdges = useMemo(() => {
    const ids = new Set(rendered.map((n) => n.id));
    if (openFolder !== null && folders.has(openFolder)) {
      return edges
        .filter((e) => ids.has(e.source) && ids.has(e.target))
        .map((e) => ({ ...e, label: `imports · L${e.line}` }));
    }
    if (isRepoMap) {
      const agg = new Map();
      for (const e of edges) {
        const a = "dir:" + folderOf(e.source);
        const b = "dir:" + folderOf(e.target);
        if (a === b) continue;
        const key = a + "\u0000" + b;
        if (!agg.has(key)) agg.set(key, { id: key, source: a, target: b, count: 0 });
        agg.get(key).count += 1;
      }
      return [...agg.values()]
        .filter((e) => ids.has(e.source) && ids.has(e.target))
        .map((e) => ({ ...e, label: e.count === 1 ? "1 import" : `${e.count} imports` }));
    }
    return edges.map((e) => ({
      ...e,
      label: e.kind === "evidence" ? "source evidence" : `imports · L${e.line}`,
    }));
  }, [edges, rendered, folders, openFolder, isRepoMap]);

  useEffect(() => {
    const id = setTimeout(() => fitView({ padding: 0.25, duration: 350 }), 70);
    return () => clearTimeout(id);
  }, [nodes.length, openFolder, fitKey, fitView]);
  useEffect(() => {
    let timer;
    const resize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fitView({ padding: 0.25, duration: 200 }), 150);
    };
    window.addEventListener("resize", resize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", resize);
    };
  }, [fitView]);

  return (
    <ReactFlow
      nodes={rendered}
      edges={drawnEdges.map((e) => ({
        ...e,
        animated: true,
        style: { stroke: "#b07a57", strokeWidth: 1.4 },
        labelStyle: { fill: "#745b47", fontSize: 10 },
        labelBgStyle: { fill: "#fbf8f1" },
      }))}
      onNodeClick={(_, n) => n.data.path && n.type === "source" && onSource(n.data.path)}
      nodeTypes={nodeTypes}
      fitView
      minZoom={0.2}
      maxZoom={1.6}
      proOptions={{ hideAttribution: true }}
      nodesDraggable
    >
      <Background gap={22} size={1} color="#e8e1d4" />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

export default function AnswerDiagram(props) {
  return (
    <ReactFlowProvider>
      <InnerDiagram {...props} />
    </ReactFlowProvider>
  );
}
