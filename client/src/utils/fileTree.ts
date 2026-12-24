import type { AnalyzedFileNode, SupportedLanguage } from '../../../shared/types';

export interface FileTreeFolderNode {
  kind: 'folder';
  id: string;
  name: string;
  children: FileTreeItem[];
  fileCount: number;
  errorCount: number;
  cycleFileCount: number;
}

export interface FileTreeFileNode {
  kind: 'file';
  id: string;
  name: string;
  path: string;
  language: SupportedLanguage;
  hasParseError: boolean;
  inCycle: boolean;
}

export type FileTreeItem = FileTreeFolderNode | FileTreeFileNode;

interface MutableFolder {
  name: string;
  path: string;
  folders: Map<string, MutableFolder>;
  files: FileTreeFileNode[];
}

function compareLex(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function finalizeFolder(folder: MutableFolder): FileTreeItem[] {
  const childFolders = [...folder.folders.values()]
    .sort((a, b) => compareLex(a.name, b.name))
    .map((sub): FileTreeFolderNode => {
      const children = finalizeFolder(sub);
      let fileCount = 0;
      let errorCount = 0;
      let cycleFileCount = 0;

      for (const child of children) {
        if (child.kind === 'folder') {
          fileCount += child.fileCount;
          errorCount += child.errorCount;
          cycleFileCount += child.cycleFileCount;
        } else {
          fileCount += 1;
          if (child.hasParseError) errorCount += 1;
          if (child.inCycle) cycleFileCount += 1;
        }
      }

      return {
        kind: 'folder',
        id: sub.path,
        name: sub.name,
        children,
        fileCount,
        errorCount,
        cycleFileCount,
      };
    });

  const childFiles = [...folder.files].sort((a, b) => compareLex(a.name, b.name));
  return [...childFolders, ...childFiles];
}

export function buildFileTree(
  nodes: readonly AnalyzedFileNode[],
  cycleNodePaths: ReadonlySet<string>,
  searchQuery = '',
): { items: FileTreeItem[]; matchedFileCount: number } {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const matchingNodes = normalizedQuery
    ? nodes.filter((node) => node.path.toLowerCase().includes(normalizedQuery))
    : nodes;

  const root: MutableFolder = {
    name: '',
    path: '',
    folders: new Map(),
    files: [],
  };

  for (const node of matchingNodes) {
    const parts = node.path.split('/').filter(Boolean);
    if (parts.length === 0) continue;

    let cursor = root;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const segment = parts[i];
      const folderPath = cursor.path ? `${cursor.path}/${segment}` : segment;
      let nextFolder = cursor.folders.get(segment);
      if (!nextFolder) {
        nextFolder = {
          name: segment,
          path: folderPath,
          folders: new Map(),
          files: [],
        };
        cursor.folders.set(segment, nextFolder);
      }
      cursor = nextFolder;
    }

    const fileName = parts[parts.length - 1];
    cursor.files.push({
      kind: 'file',
      id: node.path,
      name: fileName,
      path: node.path,
      language: node.language,
      hasParseError: node.hasParseError,
      inCycle: cycleNodePaths.has(node.path),
    });
  }

  return {
    items: finalizeFolder(root),
    matchedFileCount: matchingNodes.length,
  };
}

export function collectFolderIds(items: readonly FileTreeItem[]): string[] {
  const ids: string[] = [];
  for (const item of items) {
    if (item.kind === 'folder') {
      ids.push(item.id);
      ids.push(...collectFolderIds(item.children));
    }
  }
  return ids;
}
