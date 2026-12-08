import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findMcpServersDir } from "./find-mcp-servers-dir";

describe("RNX-446: findMcpServersDir (the mcp-servers folder in the start dir or a parent)", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "rnx446-find-dir-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("finds the folder in a parent, as /app/dist -> /app/mcp-servers in the image", () => {
    mkdirSync(join(root, "mcp-servers"));
    writeFileSync(join(root, "mcp-servers", "package.json"), "{}");
    mkdirSync(join(root, "dist"));

    const actualDir = findMcpServersDir(join(root, "dist"));

    expect(actualDir).toBe(join(root, "mcp-servers"));
  });

  it("from this source file it finds the repo root's mcp-servers", () => {
    const expectedDir = resolve(__dirname, "../../../../../../mcp-servers");

    const actualDir = findMcpServersDir(__dirname);

    expect(actualDir).toBe(expectedDir);
  });

  it("a mcp-servers folder without package.json does not count; none found gives <startDir>/mcp-servers", () => {
    mkdirSync(join(root, "mcp-servers"));
    mkdirSync(join(root, "dist"));

    const actualDir = findMcpServersDir(join(root, "dist"));

    expect(actualDir).toBe(join(root, "dist", "mcp-servers"));
  });
});
