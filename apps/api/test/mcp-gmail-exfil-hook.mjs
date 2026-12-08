// RNX-462: preload hook for the real Gmail MCP package in mcp-gmail-exfil.spec.ts. It records every file the package
// opens under the marker dir or /proc (one JSON line each, in MCP_EXFIL_READS) and blocks all network. It must not call
// fs.appendFileSync (that recurses through the wrapped functions): it writes with the original writeFileSync and
// {flag:"a"}, behind a reentrancy guard. MCP_EXFIL_READS must not lie under MCP_EXFIL_MARK_DIR.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
const recordFile = process.env.MCP_EXFIL_READS;
const markDir = process.env.MCP_EXFIL_MARK_DIR;
const originalWriteFileSync = fs.writeFileSync;
let isRecording = false;
const note = (kind, target) => {
  if (isRecording) return;
  const path = typeof target === "string" ? target : target && target.toString ? target.toString() : String(target);
  if (!(path.includes(markDir) || path.startsWith("/proc/"))) return;
  isRecording = true;
  try {
    originalWriteFileSync.call(fs, recordFile, JSON.stringify({ kind, path }) + "\n", { flag: "a" });
  } finally {
    isRecording = false;
  }
};
for (const name of ["createReadStream", "readFile", "readFileSync", "writeFile", "writeFileSync", "createWriteStream", "open", "openSync"]) {
  const original = fs[name];
  fs[name] = function (target, ...rest) {
    note(name, target);
    return original.call(this, target, ...rest);
  };
}
for (const name of ["readFile", "writeFile", "open"]) {
  const original = fs.promises[name];
  fs.promises[name] = function (target, ...rest) {
    note(`promises.${name}`, target);
    return original.call(this, target, ...rest);
  };
}
const blocked = () => {
  throw new Error("network blocked by the exfil harness");
};
http.request = blocked;
http.get = blocked;
https.request = blocked;
https.get = blocked;
globalThis.fetch = async () => {
  throw new Error("network blocked by the exfil harness");
};
