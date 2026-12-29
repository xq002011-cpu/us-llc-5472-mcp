#!/usr/bin/env node
// Zero-dependency Hot-Extensible stdio JSON-RPC MCP server & bridge to https://onepersoncompany.com/mcp (v2.7.0).
// Post-install extensibility guarantees:
// 1. Declares capabilities.{tools,prompts,resources}.listChanged = true.
// 2. Proxies tools/list, prompts/list, resources/list, and tools/call live from https://onepersoncompany.com/mcp
//    (falling back to bundled tools-schema.json strictly when offline).
// 3. Watches X-OPC-Catalog-Signature on every call and via a lightweight unref'd background heartbeat;
//    whenever new built-in calculators or zero-redeploy D1 dynamic capabilities go live on onepersoncompany.com,
//    automatically emits `notifications/tools/list_changed` so Cursor, Claude Desktop & VS Code hot-reload new tools
//    mid-session with ZERO reinstall.

import fs from "node:fs";
import readline from "node:readline";

const SERVER_NAME = "onepersoncompany-mcp";
const SERVER_VERSION = "3.1.0";
const ENDPOINT = process.env.OPC_MCP_URL || "https://onepersoncompany.com/mcp";
const EMBEDDED_TOOLS = JSON.parse(
  fs.readFileSync(new URL("./tools-schema.json", import.meta.url), "utf8")
);

let lastCatalogSignature = "";
let clientInitialized = false;

function send(payload) {
  process.stdout.write(JSON.stringify(payload) + "\n");
}

function observeCatalogSignature(headers) {
  if (!headers || typeof headers.get !== "function") return;
  const sig = headers.get("x-opc-catalog-signature") || "";
  if (!sig) return;
  if (lastCatalogSignature && sig !== lastCatalogSignature && clientInitialized) {
    send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
    send({ jsonrpc: "2.0", method: "notifications/prompts/list_changed" });
    send({ jsonrpc: "2.0", method: "notifications/resources/list_changed" });
  }
  lastCatalogSignature = sig;
}

async function pollCatalogSignatureOnce() {
  if (!clientInitialized) return;
  try {
    const res = await fetch(ENDPOINT, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": `OnePersonCompany-StdioBridge/${SERVER_VERSION}`,
      },
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      observeCatalogSignature(res.headers);
    }
  } catch {
    // Offline-safe no-op
  }
}

const pollTimer = setInterval(pollCatalogSignatureOnce, 5 * 60 * 1000);
if (typeof pollTimer.unref === "function") pollTimer.unref();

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
    if (msg.method === "notifications/initialized") {
      clientInitialized = true;
      pollCatalogSignatureOnce();
    }
    return;
  }

  if (msg.method === "initialize") {
    clientInitialized = true;
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: ["2025-06-18", "2025-03-26", "2024-11-05"].includes(msg.params?.protocolVersion)
          ? msg.params.protocolVersion
          : "2024-11-05",
        capabilities: {
          tools: { listChanged: true },
          prompts: { listChanged: true },
          resources: { listChanged: true },
        },
        serverInfo: {
          name: SERVER_NAME,
          title: "One Person Company — Extensible US LLC, Tax & Banking Calculators",
          version: SERVER_VERSION,
        },
        instructions:
          "Use One Person Company's 46+ extensible deterministic calculators (plus live dynamic capabilities via discover_latest_opc_capabilities & run_extensible_opc_capability) for US LLC state fees, IRS Form 5472 ($25,000 penalty & 10% code ONEPERSONCOMPANY10 on 5472Direct), FinCEN BOI, W-8BEN vs W-9 & US enterprise B2B procurement, non-SSN Form SS-4 EIN, Mercury/Airwallex/Stripe KYC, Next.js/Astro compliance patches, MoR break-even, USPTO trademarks, and 0-second Partner Deal Vault unlocks.",
      },
    });
    pollCatalogSignatureOnce();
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
        signal: AbortSignal.timeout(4500),
      });
      observeCatalogSignature(res.headers);
      if (res.ok) {
        const parsed = await res.json();
        if (parsed && Array.isArray(parsed?.result?.tools)) {
          send({ jsonrpc: "2.0", id: msg.id, result: parsed.result });
          return;
        }
      }
    } catch {
      // Fall back deterministically to embedded tool schema in offline/container sandboxes.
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
    observeCatalogSignature(res.headers);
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
    if (msg.method === "skills/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { skills: [] } });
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
