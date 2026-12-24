import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AnalyzedFileNode } from '../../../../shared/types';
import {
  buildFileTree,
  collectFolderIds,
  type FileTreeItem,
} from '../../utils/fileTree';

interface FileExplorerProps {
  nodes: readonly AnalyzedFileNode[];
  cycleNodePaths: ReadonlySet<string>;
  selectedFile: string | null;
  onSelectFile: (filePath: string) => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
}

export function FileExplorer({
  nodes,
  cycleNodePaths,
  selectedFile,
  onSelectFile,
  searchQuery,
  onSearchChange,
}: FileExplorerProps) {
  const { items, matchedFileCount } = useMemo(
    () => buildFileTree(nodes, cycleNodePaths, searchQuery),
    [nodes, cycleNodePaths, searchQuery],
  );

  const allFolderIds = useMemo(() => collectFolderIds(items), [items]);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());

  useEffect(() => {
    setCollapsedFolders(new Set());
  }, [nodes]);

  const toggleFolder = (folderId: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  };

  const selectedVisible =
    !selectedFile ||
    !searchQuery.trim() ||
    nodes.some(
      (node) =>
        node.path === selectedFile &&
        node.path.toLowerCase().includes(searchQuery.trim().toLowerCase()),
    );

  const renderItems = (list: readonly FileTreeItem[]) =>
    list.map((item) => {
      if (item.kind === 'folder') {
        const isExpanded = searchQuery.trim().length > 0 || !collapsedFolders.has(item.id);
        return (
          <li key={item.id}>
            <button
              type="button"
              className="tree-row tree-row--folder"
              onClick={() => toggleFolder(item.id)}
              aria-expanded={isExpanded}
            >
              {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              {isExpanded ? (
                <FolderOpen size={13} className="tree-folder-icon" aria-hidden="true" />
              ) : (
                <Folder size={13} className="tree-folder-icon" aria-hidden="true" />
              )}
              <span className="tree-name tree-folder-name">{item.name}</span>
              <span className="tree-count mono">{item.fileCount}</span>
            </button>
            {isExpanded && item.children.length > 0 && (
              <ul className="tree-list">{renderItems(item.children)}</ul>
            )}
          </li>
        );
      }

      const isSelected = selectedFile === item.path;
      return (
        <li key={item.id}>
          <button
            type="button"
            className={`tree-row ${isSelected ? 'tree-row--selected' : ''}`}
            onClick={() => onSelectFile(item.path)}
            title={item.path}
            aria-current={isSelected ? 'true' : undefined}
          >
            <span className="tree-name mono">{item.name}</span>
            <span className="tree-markers">
              {item.hasParseError && (
                <AlertCircle
                  size={12}
                  className="marker-danger"
                  aria-label="Parse failure"
                  role="img"
                />
              )}
              {item.inCycle && (
                <RefreshCw
                  size={11}
                  className="marker-copper"
                  aria-label="In circular dependency"
                  role="img"
                />
              )}
            </span>
          </button>
        </li>
      );
    });

  return (
    <aside className="panel panel--sidebar" aria-label="File explorer">
      <div className="panel-header">
        <h2 className="panel-section-heading">MODULES</h2>
        <span className="mono panel-count">
          {searchQuery.trim() ? `${matchedFileCount}/${nodes.length}` : nodes.length}
        </span>
      </div>

      {nodes.length === 0 ? (
        <div className="panel-body">
          <p className="muted">Load the 7-file sample or analyze a public GitHub repository to index modules.</p>
        </div>
      ) : (
        <>
          <div className="explorer-controls">
            <div className="search-box">
              <Search className="search-box-icon" size={13} aria-hidden="true" />
              <input
                type="search"
                className="search-input"
                value={searchQuery}
                onChange={(event) => onSearchChange(event.target.value)}
                placeholder="Filter modules..."
                aria-label="Filter files by path"
              />
            </div>

            {allFolderIds.length > 0 && (
              <div className="explorer-folder-actions">
                <button
                  type="button"
                  className="btn btn--sm"
                  style={{ flex: 1 }}
                  onClick={() => setCollapsedFolders(new Set())}
                >
                  Expand all
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  style={{ flex: 1 }}
                  onClick={() => setCollapsedFolders(new Set(allFolderIds))}
                >
                  Collapse all
                </button>
              </div>
            )}

            {!selectedVisible && selectedFile && (
              <div className="atlas-notice atlas-notice--warn" style={{ fontSize: '0.73rem' }}>
                <div style={{ minWidth: 0 }}>
                  <div>Selected file hidden by filter:</div>
                  <div className="mono">{selectedFile}</div>
                </div>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear file filter"
                >
                  <X size={12} />
                </button>
              </div>
            )}
          </div>

          <div className="scroll-area">
            {items.length === 0 ? (
              <div className="panel-body">
                <p className="muted">No files match &ldquo;{searchQuery}&rdquo;.</p>
              </div>
            ) : (
              <ul className="tree-root" role="tree" aria-label="Repository files">
                {renderItems(items)}
              </ul>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
