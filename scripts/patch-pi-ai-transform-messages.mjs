import fs from "node:fs";
import path from "node:path";

function resolveTargetPath() {
  const directPath = path.resolve(
    "node_modules",
    "@mariozechner",
    "pi-ai",
    "dist",
    "providers",
    "transform-messages.js",
  );

  if (fs.existsSync(directPath)) {
    return directPath;
  }

  const pnpmRoot = path.resolve("node_modules", ".pnpm");
  if (!fs.existsSync(pnpmRoot)) {
    throw new Error("[patch-pi-ai] pnpm store directory not found");
  }

  for (const entry of fs.readdirSync(pnpmRoot)) {
    if (!entry.startsWith("@mariozechner+pi-ai@")) {
      continue;
    }

    const candidatePath = path.join(
      pnpmRoot,
      entry,
      "node_modules",
      "@mariozechner",
      "pi-ai",
      "dist",
      "providers",
      "transform-messages.js",
    );

    if (fs.existsSync(candidatePath)) {
      return candidatePath;
    }
  }

  throw new Error("[patch-pi-ai] transform-messages.js not found");
}

const targetPath = resolveTargetPath();

let source = fs.readFileSync(targetPath, "utf8");

if (source.includes("const toolCallNameMap = new Map();")) {
  console.log(`[patch-pi-ai] already patched: ${targetPath}`);
  process.exit(0);
}

function replaceOnce(label, search, replacement) {
  if (!source.includes(search)) {
    throw new Error(`[patch-pi-ai] expected snippet not found for ${label}`);
  }
  source = source.replace(search, replacement);
}

replaceOnce(
  "helpers",
  `export function transformMessages(messages, model, normalizeToolCallId) {
    // Build a map of original tool call IDs to normalized IDs
    const toolCallIdMap = new Map();
    // First pass: transform messages (thinking blocks, tool call ID normalization)
`,
  `export function transformMessages(messages, model, normalizeToolCallId) {
    // Build a map of original tool call IDs to normalized IDs
    const toolCallIdMap = new Map();
    // Запоминаем имена инструментов по id, чтобы можно было безопасно восстановить toolResult.
    const toolCallNameMap = new Map();
    const normalizeToolName = (name) => {
        if (typeof name !== "string")
            return undefined;
        const trimmed = name.trim();
        return trimmed || undefined;
    };
    const rememberToolCallName = (id, name) => {
        if (typeof id !== "string" || !id)
            return;
        const normalizedName = normalizeToolName(name);
        if (!normalizedName)
            return;
        toolCallNameMap.set(id, normalizedName);
    };
    const resolveToolResultName = (msg, nextIds = []) => {
        const normalizedToolName = normalizeToolName(msg.toolName);
        if (normalizedToolName)
            return normalizedToolName;
        const ids = [msg.toolCallId, msg.toolUseId, ...nextIds];
        for (const id of ids) {
            if (typeof id !== "string" || !id)
                continue;
            const knownName = toolCallNameMap.get(id);
            if (knownName)
                return knownName;
        }
        return normalizedToolName;
    };
    // First pass: transform messages (thinking blocks, tool call ID normalization)
`,
);

replaceOnce(
  "toolResult branch",
  `        // Handle toolResult messages - normalize toolCallId if we have a mapping
        if (msg.role === "toolResult") {
            const normalizedId = toolCallIdMap.get(msg.toolCallId);
            if (normalizedId && normalizedId !== msg.toolCallId) {
                return { ...msg, toolCallId: normalizedId };
            }
            return msg;
        }
`,
  `        // Handle toolResult messages - normalize toolCallId if we have a mapping
        if (msg.role === "toolResult") {
            const updates = {};
            const nextIds = [];
            if (typeof msg.toolCallId === "string") {
                const normalizedId = toolCallIdMap.get(msg.toolCallId);
                if (normalizedId && normalizedId !== msg.toolCallId) {
                    updates.toolCallId = normalizedId;
                    nextIds.push(normalizedId);
                }
                else {
                    nextIds.push(msg.toolCallId);
                }
            }
            if (typeof msg.toolUseId === "string") {
                const normalizedToolUseId = toolCallIdMap.get(msg.toolUseId);
                if (normalizedToolUseId && normalizedToolUseId !== msg.toolUseId) {
                    updates.toolUseId = normalizedToolUseId;
                    nextIds.push(normalizedToolUseId);
                }
                else {
                    nextIds.push(msg.toolUseId);
                }
            }
            const resolvedToolName = resolveToolResultName(msg, nextIds);
            if (resolvedToolName && resolvedToolName !== msg.toolName) {
                updates.toolName = resolvedToolName;
            }
            if (Object.keys(updates).length > 0) {
                return { ...msg, ...updates };
            }
            return msg;
        }
`,
);

replaceOnce(
  "toolCall branch",
  `                if (block.type === "toolCall") {
                    const toolCall = block;
                    let normalizedToolCall = toolCall;
                    if (!isSameModel && toolCall.thoughtSignature) {
                        normalizedToolCall = { ...toolCall };
                        delete normalizedToolCall.thoughtSignature;
                    }
                    if (!isSameModel && normalizeToolCallId) {
                        const normalizedId = normalizeToolCallId(toolCall.id, model, assistantMsg);
                        if (normalizedId !== toolCall.id) {
                            toolCallIdMap.set(toolCall.id, normalizedId);
                            normalizedToolCall = { ...normalizedToolCall, id: normalizedId };
                        }
                    }
                    return normalizedToolCall;
                }
`,
  `                if (block.type === "toolCall") {
                    const toolCall = block;
                    let normalizedToolCall = toolCall;
                    rememberToolCallName(toolCall.id, toolCall.name);
                    if (!isSameModel && toolCall.thoughtSignature) {
                        normalizedToolCall = { ...toolCall };
                        delete normalizedToolCall.thoughtSignature;
                    }
                    if (!isSameModel && normalizeToolCallId) {
                        const normalizedId = normalizeToolCallId(toolCall.id, model, assistantMsg);
                        if (normalizedId !== toolCall.id) {
                            toolCallIdMap.set(toolCall.id, normalizedId);
                            normalizedToolCall = { ...normalizedToolCall, id: normalizedId };
                        }
                    }
                    rememberToolCallName(normalizedToolCall.id, normalizedToolCall.name);
                    return normalizedToolCall;
                }
`,
);

fs.writeFileSync(targetPath, source, "utf8");
console.log(`[patch-pi-ai] patched ${targetPath}`);
