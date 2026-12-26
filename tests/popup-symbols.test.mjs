import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";
import { popupSourceFiles } from "./popup-source-files.mjs";

test("popup sources have no unresolved identifiers", () => {
  const program = ts.createProgram({
    rootNames: [
      fileURLToPath(new URL("../popup-dom.d.ts", import.meta.url)),
      ...popupSourceFiles,
    ],
    options: {
      allowJs: true,
      checkJs: true,
      noEmit: true,
      noResolve: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
      types: ["firefox-webext-browser"],
    },
  });
  const unresolved = ts.getPreEmitDiagnostics(program).filter((diagnostic) =>
    [2304, 2552].includes(diagnostic.code)
  );
  const messages = unresolved.map((diagnostic) => {
    const file = diagnostic.file;
    const position = file && diagnostic.start !== undefined
      ? file.getLineAndCharacterOfPosition(diagnostic.start)
      : null;
    return `${file?.fileName || "popup source"}:${position ? position.line + 1 : "?"} TS${diagnostic.code}`;
  });
  assert.deepEqual(messages, []);
});
