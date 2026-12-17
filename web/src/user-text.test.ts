// All on-screen text lives in the strings table (strings.ts), so another language can be added
// without touching code. This reads the web app's own sources and fails on text written
// anywhere else. It is a heuristic over the source, not a check of every page state: it flags
// string literals that read like words for a person, and literals written straight into the page.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { strings } from "./strings";

const SRC_DIR = __dirname;
const WEB_DIR = join(SRC_DIR, "..");

/** Non-test TypeScript sources of the web app, other than the strings table itself. */
function appSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return appSources(path);
    }
    const isAppSource =
      entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") && entry.name !== "strings.ts";
    return isAppSource ? [path] : [];
  });
}

// Words separated by a space, or a capitalised word: "Hand ignored", "Navigate"; but not a
// name such as "TrackerError" or "Content-Type".
const READS_LIKE_WORDS = /[A-Za-z]{2,}\s+[A-Za-z]{2,}|^[A-Z][a-z]+(?![A-Za-z-])/;
// Ways of putting text into the page.
const TEXT_PROPERTIES = new Set(["textContent", "innerText", "innerHTML", "title", "alt", "placeholder"]);
const TEXT_ATTRIBUTES = new Set(["aria-label", "title", "alt", "placeholder"]);

function isTextLiteral(node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

/** Literal text pieces of node: a string, or the fixed parts of a template. */
function literalPieces(node: ts.Node): string[] {
  if (isTextLiteral(node)) {
    return [node.text];
  }
  if (ts.isTemplateExpression(node)) {
    return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
  }
  return [];
}

/** An `import ... from "x"` or `import("x")` path, which is never shown. */
function isModulePath(node: ts.Node): boolean {
  const parent = node.parent;
  return (
    ts.isImportDeclaration(parent) ||
    ts.isExportDeclaration(parent) ||
    (ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword)
  );
}

/** The message of `new Error(...)`: a programming error for developers, never put on the page. */
function isDeveloperErrorMessage(node: ts.Node): boolean {
  const parent = node.parent;
  return (
    ts.isNewExpression(parent) && ts.isIdentifier(parent.expression) && parent.expression.text === "Error"
  );
}

/** Text that code writes outside the strings table, as "name:line: text". */
function userTextIn(name: string, code: string): string[] {
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const report = (node: ts.Node, text: string): void => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart());
    found.push(`${name}:${line + 1}: ${JSON.stringify(text)}`);
  };

  const visit = (node: ts.Node): void => {
    if ((isTextLiteral(node) || ts.isTemplateExpression(node)) && !isModulePath(node)) {
      const text = literalPieces(node).join("…");
      if (READS_LIKE_WORDS.test(text) && !isDeveloperErrorMessage(node)) {
        report(node, text);
      }
    }
    // element.textContent = "..." and friends, whatever the literal says.
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      TEXT_PROPERTIES.has(node.left.name.text) &&
      literalPieces(node.right).some((piece) => /[A-Za-z]/.test(piece))
    ) {
      report(node, node.right.getText(source));
    }
    // element.setAttribute("aria-label", "...") and document.createTextNode("...").
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const [first, second] = node.arguments;
      const textArgument =
        method === "createTextNode"
          ? first
          : method === "setAttribute" && first !== undefined && isTextLiteral(first) && TEXT_ATTRIBUTES.has(first.text)
            ? second
            : undefined;
      if (textArgument !== undefined && literalPieces(textArgument).some((piece) => /[A-Za-z]/.test(piece))) {
        report(node, textArgument.getText(source));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("on-screen text", () => {
  it("is written only in the strings table", () => {
    const sources = appSources(SRC_DIR);
    expect(sources.length).toBeGreaterThan(5); // the walk found the app

    const found = sources.flatMap((path) => userTextIn(relative(WEB_DIR, path), readFileSync(path, "utf8")));
    expect(found).toEqual([]);
  });

  it("is caught when written outside the strings table", () => {
    // The check itself, on code that writes text straight into the page.
    const code = [
      'badge.textContent = "Navigate";',
      'tag.setAttribute("aria-label", strings.x);',
      'const hint = "V-sign: next Mode";',
      'const fine = "hand-overlay";',
      'throw new Error("index.html is missing the #app element");',
    ].join("\n");

    expect(userTextIn("sample.ts", code)).toEqual([
      'sample.ts:1: "\\"Navigate\\""',
      'sample.ts:1: "Navigate"',
      'sample.ts:3: "V-sign: next Mode"',
    ]);
  });

  it("includes the page title, which is the app's name from the strings table", () => {
    const html = readFileSync(join(WEB_DIR, "index.html"), "utf8");
    const document = new DOMParser().parseFromString(html, "text/html");

    expect(document.title).toBe(strings.appName);
    expect(document.body.textContent.trim()).toBe("");
  });

  it("is not added by the style sheet", () => {
    const css = readFileSync(join(SRC_DIR, "style.css"), "utf8");

    expect(css).not.toMatch(/content:\s*["'][^"']*[A-Za-z]/);
  });
});
