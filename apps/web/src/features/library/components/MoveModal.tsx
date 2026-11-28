import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  currentFolderId: number | null; // the folder that currently contains the doc (or null=root)
  disabledFolderIds?: number[]; // 🔹 folders that cannot be chosen (e.g., selected in bulk)
  onClose: () => void;
  onConfirm: (destFolderId: number | null) => Promise<void> | void; // null = root
};

type Node = {
  id: number | null; // null is Root node
  name: string;
  parent: number | null;
  children?: Node[];
  loaded?: boolean;
};

type ExpandedKey = number | "root";

function updateNode(node: Node, targetId: number, fn: (n: Node) => Node): Node {
  if (node.id === targetId) return fn(node);
  if (!node.children?.length) return node;
  return {
    ...node,
    children: node.children.map((c) => updateNode(c, targetId, fn)),
  };
}

function findNodeInTree(id: number | null, node: Node): Node | null {
  if (node.id === id) return node;
  for (const c of node.children ?? []) {
    const got = findNodeInTree(id, c);
    if (got) return got;
  }
  return null;
}

export default function MoveModal({
  open,
  currentFolderId,
  disabledFolderIds = [], // 🔹 default empty
  onClose,
  onConfirm,
}: MoveModalProps) {
  const [root, setRoot] = useState<Node>({
    id: null,
    name: "Home",
    parent: null,
    loaded: false,
    children: [],
  });
  const rootRef = useRef<Node>(root);
  rootRef.current = root;

  const [expanded, setExpanded] = useState<Set<ExpandedKey>>(
    new Set(["root"])
  );
  const [selected, setSelected] = useState<number | null>(
    currentFolderId ?? null
  );
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [hoveredNode, setHoveredNode] = useState<number | null | "none">(
    "none"
  );
  const inputRef = useRef<HTMLInputElement | null>(null);

  const loadChildren = useCallback(async (parentId: number | null, recursive = false) => {
    // avoid duplicate fetch if already loaded
    const key: ExpandedKey = parentId === null ? "root" : parentId;
    const currentRoot = rootRef.current;
    const isLoaded =
      parentId === null
        ? currentRoot.loaded && (currentRoot.children?.length ?? 0) >= 0
        : !!findNodeInTree(parentId, currentRoot)?.loaded;

    if (isLoaded && !recursive) return;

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

    setExpanded((e) => new Set(e).add(key));

    // Recursively load children of all folders
    if (recursive) {
      for (const node of nodes) {
        await loadChildren(node.id, true);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    // autofocus search
    setTimeout(() => inputRef.current?.focus(), 0);
    // load all folders recursively on open
    loadChildren(null, true);
    setSelected(currentFolderId ?? null);
  }, [open, currentFolderId, loadChildren]);

  const findNode = (id: number | null, node: Node = root): Node | null =>
    findNodeInTree(id, node);

  const toggle = async (id: number | null) => {
    const key: ExpandedKey = id === null ? "root" : id;
    const next = new Set(expanded);
    if (expanded.has(key)) {
      next.delete(key);
      setExpanded(next);
      return;
    }
    // expanding
    setExpanded(next.add(key));
    await loadChildren(id);
  };

  const createInside = async (parentId: number | null) => {
    const name = prompt("New folder name?");
    if (!name) return;
    const folder = await createFolder(name, parentId ?? null);
    // ensure parent is loaded and append (reload recursively to include any nested structure)
    await loadChildren(parentId, true);
    // focus the newly created
    setSelected(folder.id);
    // expand parent for visibility
    const key: ExpandedKey = parentId === null ? "root" : parentId;
    setExpanded((e) => new Set(e).add(key));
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
    const key: ExpandedKey = isRoot ? "root" : n.id!;
    const isExpanded = expanded.has(key);
    const hasChildren = (n.children?.length ?? 0) > 0;
    const isSelected = selected === n.id;
    const isHovered = hoveredNode === (isRoot ? null : n.id);
    const disabled = !isRoot && disabledFolderIds.includes(n.id!); // 🔹 disable these

    return (
      <div key={`node-${key}`}>
        <div
          className={`d-flex align-items-center rounded transition-colors ${
            isSelected
              ? "bg-primary bg-opacity-10 border border-primary border-opacity-25"
              : isHovered
              ? "bg-light"
              : ""
          } ${disabled ? "opacity-50" : ""}`}
          style={{
            padding: "6px 8px",
            marginLeft: depth * 20,
            marginBottom: 2,
            cursor: disabled ? "not-allowed" : "pointer",
            transition: "all 0.15s ease",
          }}
          onClick={() => {
            if (disabled) return;
            setSelected(n.id);
          }}
          onMouseEnter={() => setHoveredNode(isRoot ? null : n.id)}
          onMouseLeave={() => setHoveredNode("none")}
          title={disabled ? "You can't move into a selected folder" : ""}
        >
          {/* Chevron button */}
          <button
            className="btn btn-link p-0 text-muted d-flex align-items-center justify-content-center"
            onClick={(e) => {
              e.stopPropagation();
              toggle(n.id);
            }}
            aria-label={isExpanded ? "Collapse" : "Expand"}
            style={{
              width: 20,
              height: 20,
              minWidth: 20,
              border: "none",
              background: "transparent",
              marginRight: 4,
            }}
            disabled={disabled}
          >
            {hasChildren || isRoot ? (
              isExpanded ? (
                <ChevronDown size={16} strokeWidth={2} />
              ) : (
                <ChevronRight size={16} strokeWidth={2} />
              )
            ) : (
              <span
                style={{ width: 16, height: 16, display: "inline-block" }}
              />
            )}
          </button>

          {/* Folder icon and name */}
          <div
            className="d-flex align-items-center flex-grow-1"
            style={{ minWidth: 0 }}
          >
            <FolderIcon
              size={16}
              className="text-warning"
              style={{ minWidth: 16, marginRight: 8 }}
              strokeWidth={2}
            />
            <span
              className={`text-truncate ${isSelected ? "fw-semibold" : ""}`}
              style={{ fontSize: "0.9375rem" }}
            >
              {n.name}
            </span>
          </div>

          {/* Plus button - shows on hover */}
          <button
            className={`btn btn-sm d-flex align-items-center justify-content-center ${
              isHovered && !disabled ? "opacity-100" : "opacity-0"
            }`}
            title="Create subfolder"
            onClick={(e) => {
              e.stopPropagation();
              if (disabled) return;
              createInside(n.id);
            }}
            style={{
              width: 24,
              height: 24,
              minWidth: 24,
              padding: 0,
              border: "1px solid #dee2e6",
              borderRadius: 4,
              backgroundColor: "white",
              transition: "all 0.15s ease",
              marginLeft: 4,
            }}
            onMouseEnter={(e) => {
              if (disabled) return;
              e.currentTarget.style.backgroundColor = "#f8f9fa";
              e.currentTarget.style.borderColor = "#adb5bd";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = "white";
              e.currentTarget.style.borderColor = "#dee2e6";
            }}
            disabled={disabled}
          >
            <Plus size={14} strokeWidth={2.5} />
          </button>
        </div>

        {/* Don't render children if this folder is disabled */}
        {isExpanded && !disabled && (n.children ?? []).map((c) => renderNode(c, depth + 1))}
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
      style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1050 }}
      onClick={onClose}
    >
      <div
        className="bg-white rounded shadow-lg"
        style={{
          width: 540,
          maxWidth: "92vw",
          maxHeight: "85vh",
          display: "flex",
          flexDirection: "column",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 pt-4 pb-3 border-bottom">
          <h5 className="mb-0 fw-semibold">Move to folder</h5>
        </div>

        {/* Search */}
        <div className="px-4 pt-3 pb-2">
          <div className="position-relative">
            <Search
              size={16}
              className="position-absolute text-muted"
              style={{
                left: 12,
                top: "50%",
                transform: "translateY(-50%)",
                pointerEvents: "none",
              }}
            />
            <input
              ref={inputRef}
              className="form-control ps-5"
              placeholder="Search folders..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
              style={{
                fontSize: "0.9375rem",
                height: 38,
                border: "1px solid #dee2e6",
              }}
            />
          </div>
        </div>

        {/* Tree */}
        <div
          className="px-4 py-2 flex-grow-1"
          style={{
            overflow: "auto",
            maxHeight: "50vh",
            minHeight: 200,
          }}
        >
          <div
            className="border rounded"
            style={{ padding: 8, backgroundColor: "#fafbfc" }}
          >
            {renderNode(filteredTree)}
            {!filteredTree.children?.length && !q && (
              <div
                className="text-muted text-center py-4"
                style={{ fontSize: "0.875rem" }}
              >
                No folders yet
              </div>
            )}
            {!filteredTree.children?.length && q && (
              <div
                className="text-muted text-center py-4"
                style={{ fontSize: "0.875rem" }}
              >
                No folders match "{q}"
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-top bg-light">
          <div className="d-flex justify-content-between align-items-center">
            <div style={{ fontSize: "0.875rem", color: "#6c757d" }}>
              <span>Moving to: </span>
              <strong className="text-dark">
                {selected === null
                  ? "Home"
                  : findNode(selected)?.name || "Unknown"}
              </strong>
            </div>
            <div className="d-flex gap-2">
              <button
                className="btn btn-sm btn-secondary px-3"
                onClick={onClose}
                disabled={busy}
                style={{ height: 36 }}
              >
                Cancel
              </button>
              <button
                className="btn btn-sm btn-primary px-3"
                onClick={submit}
                disabled={busy}
                style={{ height: 36 }}
              >
                {busy ? "Moving..." : "Move here"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
