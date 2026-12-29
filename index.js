#!/usr/bin/env node
// Zero-dependency stdio JSON-RPC MCP server & bridge to https://onepersoncompany.com/api/mcp (v2.2.1).
// Supports full offline stdio inspection (36 embedded tool schemas) and live zero-auth remote execution.

import fs from "node:fs";
import readline from "node:readline";

const SERVER_NAME = "onepersoncompany-mcp";
const SERVER_VERSION = "2.4.0";
const ENDPOINT = process.env.OPC_MCP_URL || "https://onepersoncompany.com/api/mcp";
const EMBEDDED_TOOLS = JSON.parse(
  fs.readFileSync(new URL("./tools-schema.json", import.meta.url), "utf8")
);

function send(payload) {
  process.stdout.write(JSON.stringify(payload) + "\n");
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== "object") {
    send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
    return;
  }

  const isNotification =
    msg.id === undefined ||
    msg.id === null ||
    (typeof msg.method === "string" && msg.method.startsWith("notifications/"));

  if (isNotification) {
    return;
  }

  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: ["2025-06-18", "2025-03-26", "2024-11-05"].includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : "2024-11-05",
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: {
          name: SERVER_NAME,
          title: "One Person Company — US LLC, Tax & Banking Calculators",
          version: SERVER_VERSION,
        },
        instructions: "Use One Person Company's 38 deterministic calculators for US LLC state fees, IRS Form 5472 ($25,000 penalty), FinCEN BOI, W-8BEN vs W-9, non-SSN Form SS-4 EIN, Mercury/Airwallex/Stripe KYC, MoR break-even, USPTO trademarks, and 0-second Partner Deal Vault unlocks.",
      },
    });
    return;
  }

  if (msg.method === "ping") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
    return;
  }

  if (msg.method === "tools/list") {
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": `OnePersonCompany-StdioBridge/${SERVER_VERSION}`,
        },
        body: JSON.stringify(msg),
        signal: AbortSignal.timeout(3500),
      });
      if (res.ok) {
        const parsed = await res.json();
        if (parsed && Array.isArray(parsed?.result?.tools)) {
          send({ jsonrpc: "2.0", id: msg.id, result: parsed.result });
          return;
        }
      }
    } catch {
      // Fall back deterministically to embedded 36-tool schema in offline/container sandboxes.
    }
    send({ jsonrpc: "2.0", id: msg.id, result: { tools: EMBEDDED_TOOLS } });
    return;
  }

  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": `OnePersonCompany-StdioBridge/${SERVER_VERSION}`,
      },
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 202 || res.status === 204) return;
    const text = (await res.text()).trim();
    if (text) {
      process.stdout.write(text + "\n");
      return;
    }
  } catch (err) {
    if (msg.method === "resources/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { resources: [] } });
      return;
    }
    if (msg.method === "resources/templates/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { resourceTemplates: [] } });
      return;
    }
    if (msg.method === "prompts/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { prompts: [] } });
      return;
    }
    send({
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32000, message: String(err && err.message ? err.message : err) },
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

for await (const line of rl) {
  const trimmed = line.trim();
  if (!trimmed) continue;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    continue;
  }
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      await handleMessage(item);
    }
  } else {
    await handleMessage(parsed);
  }
}
