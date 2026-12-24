import ts from 'typescript';
import type {
  DependencyEvidenceKind,
  ParseDiagnostic,
  SupportedLanguage,
  UnsupportedFormDiagnostic,
} from '../shared/types.js';

export interface ParsedModuleReference {
  /** Original module specifier spelling as written in source code (without surrounding quotes). */
  specifier: string;
  /** Decoded string literal value used for module path lookup and resolution. */
  lookupSpecifier: string;
  line: number;
  column: number;
  kind: DependencyEvidenceKind;
  typeOnly: boolean;
}

export interface ParsedFileResult {
  references: ParsedModuleReference[];
  unsupportedForms: UnsupportedFormDiagnostic[];
  parseFailures: ParseDiagnostic[];
}

interface SourceFileWithDiagnostics extends ts.SourceFile {
  parseDiagnostics?: readonly ts.DiagnosticWithLocation[];
}

function getScriptKind(language: SupportedLanguage): ts.ScriptKind {
  switch (language) {
    case 'typescript':
      return ts.ScriptKind.TS;
    case 'tsx':
      return ts.ScriptKind.TSX;
    case 'javascript':
      return ts.ScriptKind.JS;
    case 'jsx':
      return ts.ScriptKind.JSX;
    default:
      return ts.ScriptKind.Unknown;
  }
}

function getLineColumn(sourceFile: ts.SourceFile, pos: number): { line: number; column: number } {
  const safePos = Math.max(0, Math.min(pos, sourceFile.text.length));
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(safePos);
  return { line: line + 1, column: character + 1 };
}

function getBoundedNodeSnippet(
  sourceFile: ts.SourceFile,
  start: number,
  end: number,
  maxLength = 80,
): string {
  // Bound the raw source slice before normalizing whitespace so deeply nested
  // unsupported calls stay O(1) per diagnostic instead of rescanning overlapping spans.
  const sliceStart = Math.max(0, Math.min(start, sourceFile.text.length));
  const sliceLimit = Math.max(sliceStart, Math.min(end, sourceFile.text.length));
  const rawWindowSize = maxLength * 2;
  const sliceEnd = Math.min(sliceLimit, sliceStart + rawWindowSize);
  const collapsed = sourceFile.text.slice(sliceStart, sliceEnd).replace(/\s+/g, ' ').trim();
  const wasWindowTruncated = sliceEnd < sliceLimit;

  if (collapsed.length <= maxLength && !wasWindowTruncated) {
    return collapsed;
  }

  const maxPrefix = Math.max(0, maxLength - 1);
  if (collapsed.length > maxPrefix) {
    return `${collapsed.slice(0, maxPrefix).trimEnd()}…`;
  }
  return `${collapsed}…`;
}

/**
 * Returns a string literal's source spelling without its outer quotes so escape
 * sequences (e.g. `\u0069`) remain preserved in evidence.
 */
function getRawStringLiteralText(literal: ts.StringLiteral, sourceFile: ts.SourceFile): string {
  const tokenText = literal.getText(sourceFile);
  if (tokenText.length >= 2) {
    const first = tokenText[0];
    const last = tokenText[tokenText.length - 1];
    if ((first === "'" || first === '"') && last === first) {
      return tokenText.slice(1, -1);
    }
  }
  return literal.text;
}

function isTypeOnlyImport(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (!clause) {
    // Side-effect import: `import './setup'`
    return false;
  }
  if (clause.isTypeOnly) {
    return true;
  }
  if (
    !clause.name &&
    clause.namedBindings &&
    ts.isNamedImports(clause.namedBindings) &&
    clause.namedBindings.elements.length > 0 &&
    clause.namedBindings.elements.every((el) => el.isTypeOnly)
  ) {
    return true;
  }
  return false;
}

function isTypeOnlyExport(node: ts.ExportDeclaration): boolean {
  if (node.isTypeOnly) {
    return true;
  }
  if (
    node.exportClause &&
    ts.isNamedExports(node.exportClause) &&
    node.exportClause.elements.length > 0 &&
    node.exportClause.elements.every((el) => el.isTypeOnly)
  ) {
    return true;
  }
  return false;
}

function isAmbientStringModuleBlock(
  moduleBlock: ts.ModuleBlock,
  sourceFile: ts.SourceFile,
): boolean {
  const moduleDecl = moduleBlock.parent;
  if (!moduleDecl || !ts.isModuleDeclaration(moduleDecl)) {
    return false;
  }
  const isAmbient =
    sourceFile.isDeclarationFile ||
    (ts.getCombinedModifierFlags(moduleDecl) & ts.ModifierFlags.Ambient) !== 0;
  return (
    ts.isSourceFile(moduleDecl.parent) && ts.isStringLiteral(moduleDecl.name) && isAmbient
  );
}

function isTopLevelOrAmbientModuleContext(node: ts.Node, sourceFile: ts.SourceFile): boolean {
  const parent = node.parent;
  if (!parent) {
    return false;
  }
  if (ts.isSourceFile(parent)) {
    return true;
  }
  return ts.isModuleBlock(parent) && isAmbientStringModuleBlock(parent, sourceFile);
}

function isValidNamespaceOrModuleContext(node: ts.Node, sourceFile: ts.SourceFile): boolean {
  const parent = node.parent;
  if (!parent) {
    return false;
  }
  if (ts.isSourceFile(parent)) {
    return true;
  }
  if (!ts.isModuleBlock(parent)) {
    return false;
  }
  if (isAmbientStringModuleBlock(parent, sourceFile)) {
    return true;
  }
  // Walk up dotted namespace chains (e.g. `namespace A.B { export const x = 1; }`)
  // so legal nested namespace members remain valid while namespaces inside functions are rejected.
  let enclosing: ts.Node = parent.parent;
  if (!ts.isModuleDeclaration(enclosing) || !ts.isIdentifier(enclosing.name)) {
    return false;
  }
  while (enclosing.parent && ts.isModuleDeclaration(enclosing.parent)) {
    enclosing = enclosing.parent;
  }
  return isValidNamespaceOrModuleContext(enclosing, sourceFile);
}

function getInvalidExportModifierDiagnostic(
  node: ts.Node,
  sourceFile: ts.SourceFile,
  filePath: string,
): ParseDiagnostic | null {
  if (!ts.canHaveModifiers(node)) {
    return null;
  }
  const modifiers = ts.getModifiers(node);
  if (!modifiers || modifiers.length === 0) {
    return null;
  }

  const exportModifier = modifiers.find((mod) => mod.kind === ts.SyntaxKind.ExportKeyword);
  const defaultModifier = modifiers.find((mod) => mod.kind === ts.SyntaxKind.DefaultKeyword);
  if (!exportModifier && !defaultModifier) {
    return null;
  }

  if (defaultModifier) {
    if (isTopLevelOrAmbientModuleContext(node, sourceFile)) {
      return null;
    }
    const start = (exportModifier ?? defaultModifier).getStart(sourceFile);
    const { line, column } = getLineColumn(sourceFile, start);
    return {
      path: filePath,
      code: 1258,
      line,
      column,
      message: 'A default export must be at the top level of a file or module declaration.',
    };
  }

  if (isValidNamespaceOrModuleContext(node, sourceFile)) {
    return null;
  }

  const start = exportModifier!.getStart(sourceFile);
  const { line, column } = getLineColumn(sourceFile, start);
  return {
    path: filePath,
    code: 1184,
    line,
    column,
    message: 'Modifiers cannot appear here: nested export declarations are invalid.',
  };
}

function getImportTypeKeywordStart(node: ts.ImportTypeNode, sourceFile: ts.SourceFile): number {
  if (node.isTypeOf) {
    const importToken = node
      .getChildren(sourceFile)
      .find((child) => child.kind === ts.SyntaxKind.ImportKeyword);
    if (importToken) {
      return importToken.getStart(sourceFile);
    }
  }
  return node.getStart(sourceFile);
}

function formatParserException(filePath: string, error: unknown): ParsedFileResult {
  const message = error instanceof Error ? error.message : String(error);
  const label =
    error instanceof RangeError
      ? 'Parser depth limit exceeded'
      : 'Parser threw an unexpected error';
  return {
    references: [],
    unsupportedForms: [],
    parseFailures: [
      {
        path: filePath,
        code: 0,
        line: 1,
        column: 1,
        message: `${label}: ${message}`,
      },
    ],
  };
}

/**
 * Runs TypeScript's JS/JSX syntactic diagnostic pass using an isolated in-memory
 * CompilerHost so TS-only syntax (e.g. type annotations in `.js`/`.jsx`) is reported
 * without touching the filesystem or resolving modules.
 */
function collectJsSyntacticDiagnostics(
  filePath: string,
  sourceFile: ts.SourceFile,
): readonly ts.DiagnosticWithLocation[] {
  const host: ts.CompilerHost = {
    getSourceFile: (requestedPath) => (requestedPath === filePath ? sourceFile : undefined),
    writeFile: () => {},
    getCurrentDirectory: () => '',
    getDirectories: () => [],
    directoryExists: () => false,
    readDirectory: () => [],
    fileExists: (requestedPath) => requestedPath === filePath,
    readFile: () => undefined,
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    getDefaultLibFileName: () => 'lib.d.ts',
  };

  const program = ts.createProgram(
    [filePath],
    {
      noLib: true,
      noResolve: true,
      types: [],
      allowJs: true,
      jsx: ts.JsxEmit.Preserve,
      skipLibCheck: true,
      target: ts.ScriptTarget.Latest,
      module: ts.ModuleKind.ESNext,
    },
    host,
  );

  return program.getSyntacticDiagnostics(sourceFile);
}

/**
 * Parses a JS/TS/JSX/TSX source string using the TypeScript parser without executing code.
 * Uses an iterative AST walk so deeply left-nested valid expressions (e.g. long additions)
 * cannot overflow the JS call stack. Parser depth failures are captured at the file boundary
 * so other files in the project still receive analysis results.
 * When syntax diagnostics are present (including JS/JSX syntactic diagnostics collected in
 * memory, invalid import/export or export-modifier declaration placement, or non-string-literal module
 * specifiers in static import/re-export declarations), parse failures are returned and
 * reference extraction is skipped so broken AST nodes cannot produce misleading edges.
 */
export function parseSourceFile(
  filePath: string,
  content: string,
  language: SupportedLanguage,
): ParsedFileResult {
  let sourceFile: SourceFileWithDiagnostics;
  try {
    sourceFile = ts.createSourceFile(
      filePath,
      content,
      ts.ScriptTarget.Latest,
      true,
      getScriptKind(language),
    ) as SourceFileWithDiagnostics;
  } catch (error) {
    return formatParserException(filePath, error);
  }

  let rawDiagnostics: readonly ts.DiagnosticWithLocation[] = sourceFile.parseDiagnostics ?? [];
  if (rawDiagnostics.length === 0 && (language === 'javascript' || language === 'jsx')) {
    try {
      rawDiagnostics = collectJsSyntacticDiagnostics(filePath, sourceFile);
    } catch (error) {
      return formatParserException(filePath, error);
    }
  }

  if (rawDiagnostics.length > 0) {
    const parseFailures: ParseDiagnostic[] = rawDiagnostics.map((diagnostic) => {
      const { line, column } = getLineColumn(sourceFile, diagnostic.start);
      return {
        path: filePath,
        code: diagnostic.code,
        line,
        column,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
      };
    });
    return {
      references: [],
      unsupportedForms: [],
      parseFailures,
    };
  }

  const references: ParsedModuleReference[] = [];
  const unsupportedForms: UnsupportedFormDiagnostic[] = [];
  const parseFailures: ParseDiagnostic[] = [];
  const stack: ts.Node[] = [sourceFile];

  while (stack.length > 0) {
    const node = stack.pop()!;

    if (ts.isImportDeclaration(node)) {
      if (!isTopLevelOrAmbientModuleContext(node, sourceFile)) {
        const { line, column } = getLineColumn(sourceFile, node.getStart(sourceFile));
        parseFailures.push({
          path: filePath,
          code: 1232,
          line,
          column,
          message:
            'An import declaration can only be used at the top level of a module or ambient module declaration.',
        });
        continue;
      }
      if (ts.isStringLiteral(node.moduleSpecifier)) {
        const literal = node.moduleSpecifier;
        const { line, column } = getLineColumn(sourceFile, node.getStart(sourceFile));
        references.push({
          specifier: getRawStringLiteralText(literal, sourceFile),
          lookupSpecifier: literal.text,
          line,
          column,
          kind: 'static-import',
          typeOnly: isTypeOnlyImport(node),
        });
      } else {
        const { line, column } = getLineColumn(
          sourceFile,
          node.moduleSpecifier.getStart(sourceFile),
        );
        parseFailures.push({
          path: filePath,
          code: 1141,
          line,
          column,
          message: 'String literal expected for module specifier.',
        });
      }
      continue;
    }

    if (ts.isExportDeclaration(node)) {
      if (!isTopLevelOrAmbientModuleContext(node, sourceFile)) {
        const { line, column } = getLineColumn(sourceFile, node.getStart(sourceFile));
        parseFailures.push({
          path: filePath,
          code: 1233,
          line,
          column,
          message:
            'An export declaration can only be used at the top level of a module or ambient module declaration.',
        });
        continue;
      }
      if (node.moduleSpecifier) {
        if (ts.isStringLiteral(node.moduleSpecifier)) {
          const literal = node.moduleSpecifier;
          const { line, column } = getLineColumn(sourceFile, node.getStart(sourceFile));
          references.push({
            specifier: getRawStringLiteralText(literal, sourceFile),
            lookupSpecifier: literal.text,
            line,
            column,
            kind: 're-export',
            typeOnly: isTypeOnlyExport(node),
          });
        } else {
          const { line, column } = getLineColumn(
            sourceFile,
            node.moduleSpecifier.getStart(sourceFile),
          );
          parseFailures.push({
            path: filePath,
            code: 1141,
            line,
            column,
            message: 'String literal expected for module specifier.',
          });
        }
      }
      continue;
    }

    if (ts.isImportTypeNode(node)) {
      const { line, column } = getLineColumn(
        sourceFile,
        getImportTypeKeywordStart(node, sourceFile),
      );
      if (ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
        const literal = node.argument.literal;
        references.push({
          specifier: getRawStringLiteralText(literal, sourceFile),
          lookupSpecifier: literal.text,
          line,
          column,
          kind: 'static-import',
          typeOnly: true,
        });
      } else {
        unsupportedForms.push({
          from: filePath,
          kind: 'dynamic-import',
          line,
          column,
          text: getBoundedNodeSnippet(sourceFile, node.getStart(sourceFile), node.end),
          message: 'Non-literal type `import(...)` is not statically resolved by RepoLens.',
        });
      }
      // Continue descending so nested import types in qualifiers/type arguments are also visited.
    }

    if (ts.isImportEqualsDeclaration(node)) {
      if (!isValidNamespaceOrModuleContext(node, sourceFile)) {
        const { line, column } = getLineColumn(sourceFile, node.getStart(sourceFile));
        parseFailures.push({
          path: filePath,
          code: 1232,
          line,
          column,
          message:
            'An import declaration can only be used at the top level of a namespace or module.',
        });
        continue;
      }
      if (ts.isExternalModuleReference(node.moduleReference)) {
        const start = node.getStart(sourceFile);
        const { line, column } = getLineColumn(sourceFile, start);
        unsupportedForms.push({
          from: filePath,
          kind: 'import-equals-require',
          line,
          column,
          text: getBoundedNodeSnippet(sourceFile, start, node.end),
          message: 'CommonJS `import = require(...)` syntax is reported but not resolved.',
        });
        continue;
      }
    }

    if (ts.isExportAssignment(node)) {
      if (!isTopLevelOrAmbientModuleContext(node, sourceFile)) {
        const { line, column } = getLineColumn(sourceFile, node.getStart(sourceFile));
        parseFailures.push({
          path: filePath,
          code: node.isExportEquals ? 1231 : 1258,
          line,
          column,
          message: node.isExportEquals
            ? 'An export assignment must be at the top level of a file or module declaration.'
            : 'A default export must be at the top level of a file or module declaration.',
        });
        continue;
      }
      if (node.isExportEquals) {
        const start = node.getStart(sourceFile);
        const { line, column } = getLineColumn(sourceFile, start);
        unsupportedForms.push({
          from: filePath,
          kind: 'export-assignment',
          line,
          column,
          text: getBoundedNodeSnippet(sourceFile, start, node.end),
          message: 'CommonJS `export =` syntax is reported but not resolved.',
        });
      }
      // Continue descending so import types, dynamic imports, or require calls inside the exported expression are visited.
    } else {
      const invalidExportModifier = getInvalidExportModifierDiagnostic(node, sourceFile, filePath);
      if (invalidExportModifier) {
        parseFailures.push(invalidExportModifier);
        continue;
      }
    }

    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const start = node.getStart(sourceFile);
        const { line, column } = getLineColumn(sourceFile, start);
        unsupportedForms.push({
          from: filePath,
          kind: 'dynamic-import',
          line,
          column,
          text: getBoundedNodeSnippet(sourceFile, start, node.end),
          message: 'Dynamic `import(...)` is not statically resolved by RepoLens.',
        });
      } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        const start = node.getStart(sourceFile);
        const { line, column } = getLineColumn(sourceFile, start);
        unsupportedForms.push({
          from: filePath,
          kind: 'commonjs-require',
          line,
          column,
          text: getBoundedNodeSnippet(sourceFile, start, node.end),
          message: 'CommonJS `require(...)` calls are reported but not statically resolved.',
        });
      }
    }

    // Push direct children in reverse order to preserve pre-order source traversal.
    const startIndex = stack.length;
    ts.forEachChild(node, (child) => {
      stack.push(child);
    });
    for (let left = startIndex, right = stack.length - 1; left < right; left += 1, right -= 1) {
      const temp = stack[left];
      stack[left] = stack[right];
      stack[right] = temp;
    }
  }

  if (parseFailures.length > 0) {
    return {
      references: [],
      unsupportedForms: [],
      parseFailures,
    };
  }

  return {
    references,
    unsupportedForms,
    parseFailures: [],
  };
}
