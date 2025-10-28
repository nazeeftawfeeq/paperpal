import { useEffect, useMemo, useRef, useState } from "react";
import { listFolders, createFolder } from "../../../lib/api";
import {
  Folder as FolderIcon,
  ChevronRight,
  ChevronDown,
  Plus,
  Search,
} from "lucide-react";

type MoveModalProps = {
  open: boolean;
  currentFolderId: number | null; // the folder that currently contains the doc
  onClose: () => void;
  onConfirm: (destFolderId: number | null) => Promise<void> | void; // null = root
};

type Node = {
  id: number | null; // null is Root node
  name: string;
  parent: number | null;
  // children are loaded lazily except for the implicit root
  children?: Node[];
  loaded?: boolean;
};

export default function MoveModal({
  open,
  currentFolderId,
  onClose,
  onConfirm,
}: MoveModalProps) {
  const [root, setRoot] = useState<Node>({
    id: null,
    name: "Root",
    parent: null,
    loaded: false,
    children: [],
  });
  const [expanded, setExpanded] = useState<Set<number | "root">>(
    new Set(["root"])
  );
  const [selected, setSelected] = useState<number | null>(
    currentFolderId ?? null
  );
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    // autofocus search
    setTimeout(() => inputRef.current?.focus(), 0);
    // load top-level folders on open
    loadChildren(null);
    setSelected(currentFolderId ?? null);
  }, [open, currentFolderId]);

  const loadChildren = async (parentId: number | null) => {
    // avoid duplicate fetch if already loaded
    const key = parentId === null ? "root" : parentId;
    const isLoaded =
      parentId === null
        ? root.loaded && (root.children?.length ?? 0) >= 0
        : !!findNode(parentId)?.loaded;

    if (isLoaded) return;

    const items = await listFolders(parentId);
    const nodes: Node[] = items.map((f) => ({
      id: f.id,
      name: f.name,
      parent: f.parent as unknown as number | null,
      loaded: false,
      children: [],
    }));

    if (parentId === null) {
      setRoot((r) => ({ ...r, loaded: true, children: nodes }));
    } else {
      setRoot((r) =>
        updateNode(r, parentId, (n) => ({
          ...n,
          loaded: true,
          children: nodes,
        }))
      );
    }

    setExpanded((e) => new Set(e).add(key as any));
  };

  const updateNode = (
    node: Node,
    targetId: number,
    fn: (n: Node) => Node
  ): Node => {
    if (node.id === targetId) return fn(node);
    if (!node.children?.length) return node;
    return {
      ...node,
      children: node.children.map((c) => updateNode(c, targetId, fn)),
    };
  };

  const findNode = (id: number | null, node: Node = root): Node | null => {
    if (node.id === id) return node;
    for (const c of node.children ?? []) {
      const got = findNode(id, c);
      if (got) return got;
    }
    return null;
  };

  const toggle = async (id: number | null) => {
    const key = id === null ? "root" : id;
    const next = new Set(expanded);
    if (expanded.has(key as any)) {
      next.delete(key as any);
      setExpanded(next);
      return;
    }
    // expanding
    setExpanded(next.add(key as any));
    await loadChildren(id);
  };

  const createInside = async (parentId: number | null) => {
    const name = prompt("New folder name?");
    if (!name) return;
    const folder = await createFolder(name, parentId ?? null);
    // ensure parent is loaded and append
    await loadChildren(parentId);
    // focus the newly created
    setSelected(folder.id);
    // expand parent for visibility
    setExpanded((e) =>
      new Set(e).add((parentId === null ? "root" : parentId) as any)
    );
  };

  const filteredTree = useMemo(() => {
    const qq = q.trim().toLowerCase();
    if (!qq) return root;

    // build a pruned copy that only includes matches and their ancestors
    const filterNode = (n: Node): Node | null => {
      const selfMatch = n.name.toLowerCase().includes(qq) || n.id === null;
      const childMatches = (n.children ?? [])
        .map(filterNode)
        .filter(Boolean) as Node[];

      if (selfMatch || childMatches.length) {
        return { ...n, children: childMatches, loaded: true };
      }
      return null;
    };

    return filterNode(root) ?? { ...root, children: [] };
  }, [root, q]);

  if (!open) return null;

  const renderNode = (n: Node, depth = 0) => {
    const isRoot = n.id === null;
    const key = isRoot ? "root" : n.id!;
    const isExpanded = expanded.has(key as any);
    const hasChildren = (n.children?.length ?? 0) > 0;

    return (
      <div key={`node-${key}`}>
        <div
          className={`d-flex align-items-center px-2 py-1 rounded ${
            selected === n.id ? "bg-light" : ""
          }`}
          style={{ gap: 6, marginLeft: depth * 12, cursor: "pointer" }}
          onClick={() => setSelected(n.id)}
        >
          <button
            className="btn btn-sm btn-link p-0 me-1 text-muted"
            onClick={(e) => {
              e.stopPropagation();
              toggle(n.id);
            }}
            aria-label={isExpanded ? "Collapse" : "Expand"}
            disabled={isRoot ? false : false}
            style={{ width: 18 }}
          >
            {hasChildren || isRoot ? (
              isExpanded ? (
                <ChevronDown size={16} />
              ) : (
                <ChevronRight size={16} />
              )
            ) : (
              <span style={{ display: "inline-block", width: 16 }} />
            )}
          </button>

          <FolderIcon size={16} className="text-warning me-1" />
          <span className="flex-grow-1">{n.name}</span>

          <button
            className="btn btn-sm btn-outline-secondary py-0 px-1"
            title="New subfolder"
            onClick={(e) => {
              e.stopPropagation();
              createInside(n.id);
            }}
          >
            <Plus size={14} />
          </button>
        </div>

        {isExpanded && (n.children ?? []).map((c) => renderNode(c, depth + 1))}
      </div>
    );
  };

  const submit = async () => {
    try {
      setBusy(true);
      await onConfirm(selected ?? null);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
      style={{ backgroundColor: "rgba(0,0,0,0.45)", zIndex: 1050 }}
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3 shadow p-3"
        style={{ width: 520, maxWidth: "92vw", maxHeight: "82vh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <h6 className="mb-3">Move to…</h6>

        {/* Search */}
        <div className="input-group mb-2">
          <span className="input-group-text bg-white">
            <Search size={16} />
          </span>
          <input
            ref={inputRef}
            className="form-control"
            placeholder="Search folders…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        {/* Tree */}
        <div
          className="border rounded p-1"
          style={{ overflow: "auto", maxHeight: "52vh" }}
        >
          {renderNode(filteredTree)}
          {!filteredTree.children?.length && (
            <div className="text-muted small p-3 text-center">No folders</div>
          )}
        </div>

        <div className="d-flex justify-content-between align-items-center mt-3">
          <div className="small text-muted">
            Destination:{" "}
            <strong>
              {selected === null ? "Root" : findNode(selected)?.name}
            </strong>
          </div>
          <div className="d-flex gap-2">
            <button
              className="btn btn-sm btn-secondary"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              className="btn btn-sm btn-primary"
              onClick={submit}
              disabled={busy}
            >
              {busy ? "Moving…" : "Move here"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
