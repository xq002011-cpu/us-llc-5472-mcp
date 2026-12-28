#!/usr/bin/env node
// Zero-dependency stdio JSON-RPC bridge to https://onepersoncompany.com/api/mcp (v2.2.0).
// Ensures local stdio MCP clients always execute all 36 deterministic & KYC audit tools served on production.

import readline from "node:readline";

const ENDPOINT = process.env.OPC_MCP_URL || "https://onepersoncompany.com/api/mcp";

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
    return;
  }
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "onepersoncompany-mcp-stdio/2.2.0" },
      body: JSON.stringify(msg),
    });
    if (res.status === 202 || res.status === 204) return;
    const text = await res.text();
    if (text) process.stdout.write(text.trim() + "\n");
  } catch (err) {
    if (msg && msg.id !== undefined && msg.id !== null) {
      process.stdout.write(
        JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: String(err && err.message ? err.message : err) } }) + "\n"
      );
    }
  }
});
