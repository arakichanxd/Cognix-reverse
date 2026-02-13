require("dotenv").config();
const express = require("express");
const crypto = require("crypto");
const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const { v4: uuidv4 } = require('uuid'); // Ensure uuid is imported if not already

// ─── Image Caching Helpers ────────────────────────────────────────────
const GENERATED_DIR = path.join(__dirname, "generated");
if (!fs.existsSync(GENERATED_DIR)) {
  fs.mkdirSync(GENERATED_DIR);
}

const app = express();
app.use(express.json({ limit: "10mb" }));
app.use("/generated", express.static(GENERATED_DIR));

function pruneCache(maxFiles = 10) {
  try {
    const files = fs.readdirSync(GENERATED_DIR).map(file => {
      const filePath = path.join(GENERATED_DIR, file);
      return { file, path: filePath, time: fs.statSync(filePath).mtime.getTime() };
    });

    if (files.length > maxFiles) {
      files.sort((a, b) => b.time - a.time);
      const toDelete = files.slice(maxFiles);
      toDelete.forEach(f => {
        try { fs.unlinkSync(f.path); } catch (e) { }
      });
    }
  } catch (err) {
    console.error("[!] Cache pruning error:", err);
  }
}

async function saveImage(url) {
  return new Promise((resolve, reject) => {
    // Generate filename based on timestamp and random string
    const filename = `img_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.png`;
    const filePath = path.join(GENERATED_DIR, filename);
    const file = fs.createWriteStream(filePath);

    https.get(url, (response) => {
      if (response.statusCode !== 200) {
        return reject(new Error(`Failed to download image: ${response.statusCode}`));
      }
      response.pipe(file);
      file.on('finish', () => {
        file.close(() => {
          pruneCache(10);
          // Return relative URL for static serving
          resolve({ filename, filePath, url: `/generated/${filename}` });
        });
      });
    }).on('error', (err) => {
      fs.unlink(filePath, () => { });
      reject(err);
    });
  });
}

// ─── Config ───────────────────────────────────────────────────────────
const PORT = process.env.PORT || 4001;
const COGNIX_BASE = "https://www.cognixai.co";
const REFRESH_INTERVAL = (parseInt(process.env.REFRESH_INTERVAL_MINUTES) || 30) * 60 * 1000;

// ─── Cookie Persistence ───────────────────────────────────────────────
const SESSION_FILE = path.join(__dirname, "session.json");

function loadSession() {
  if (fs.existsSync(SESSION_FILE)) {
    try {
      const data = fs.readFileSync(SESSION_FILE, "utf8");
      const diskSession = JSON.parse(data);
      if (diskSession.sessionToken) {
        console.log("[💾] Loaded session from session.json");
        return diskSession;
      }
    } catch (e) {
      console.error("[!] Failed to load session.json:", e.message);
    }
  }
  return null;
}

function saveSession() {
  try {
    fs.writeFileSync(SESSION_FILE, JSON.stringify(cookieStore, null, 2));
    // console.log("[💾] Session saved to session.json"); // Verbose?
  } catch (e) {
    console.error("[!] Failed to save session:", e);
  }
}

// Mutable cookie store — auto-refresh will update these
let cookieStore = loadSession() || {
  sessionToken: process.env.COGNIX_SESSION_TOKEN || "",
  sessionData: process.env.COGNIX_SESSION_DATA || "",
  authState: process.env.COGNIX_AUTH_STATE || "",
  cfClearance: process.env.COGNIX_CF_CLEARANCE || "",
};

function buildCookieString() {
  const parts = [];
  if (cookieStore.sessionToken) parts.push(`__Secure-better-auth.session_token=${cookieStore.sessionToken}`);
  if (cookieStore.sessionData) parts.push(`__Secure-better-auth.session_data=${cookieStore.sessionData}`);
  if (cookieStore.authState) parts.push(`__Secure-better-auth.state=${cookieStore.authState}`);
  if (cookieStore.cfClearance) parts.push(`cf_clearance=${cookieStore.cfClearance}`);
  parts.push("sidebar.state=true");
  return parts.join("; ");
}

// Parse Set-Cookie headers and update our store
function updateCookiesFromResponse(res) {
  const setCookies = res.headers.getSetCookie?.() || [];
  let updated = false;

  for (const header of setCookies) {
    const [nameVal] = header.split(";");
    const eqIdx = nameVal.indexOf("=");
    if (eqIdx === -1) continue;
    const name = nameVal.slice(0, eqIdx).trim();
    const value = nameVal.slice(eqIdx + 1).trim();

    if (name === "__Secure-better-auth.session_token" && value !== cookieStore.sessionToken) {
      cookieStore.sessionToken = value;
      updated = true;
    } else if (name === "__Secure-better-auth.session_data" && value !== cookieStore.sessionData) {
      cookieStore.sessionData = value;
      updated = true;
    } else if (name === "__Secure-better-auth.state" && value !== cookieStore.authState) {
      cookieStore.authState = value;
      updated = true;
    } else if (name === "cf_clearance" && value !== cookieStore.cfClearance) {
      cookieStore.cfClearance = value;
      updated = true;
    }
  }

  if (updated) {
    console.log("[🍪] Cookies refreshed from response headers");
    saveSession(); // Persist changes!
  }
  return updated;
}

// ─── Auto-Refresh ─────────────────────────────────────────────────────
async function refreshSession() {
  try {
    console.log("[⟳] Refreshing session...");

    // Hit the better-auth session endpoint to keep session alive
    const res = await fetch(`${COGNIX_BASE}/api/auth/get-session`, {
      method: "GET",
      headers: {
        ...getBrowserHeaders(),
        "cookie": buildCookieString(),
      },
      redirect: "manual",
    });

    updateCookiesFromResponse(res);

    if (res.ok) {
      const session = await res.json().catch(() => null);
      if (session?.session) {
        console.log(`[✓] Session alive — user: ${session.user?.name || "unknown"}, expires: ${session.session.expiresAt || "unknown"}`);
        return true;
      } else if (session) {
        console.log("[✓] Session endpoint responded (format may vary)");
        return true;
      }
    }

    // Also try the thread endpoint as a keepalive
    const threadRes = await fetch(`${COGNIX_BASE}/api/thread`, {
      method: "GET",
      headers: {
        ...getBrowserHeaders(),
        "cookie": buildCookieString(),
      },
    });

    updateCookiesFromResponse(threadRes);

    if (threadRes.ok) {
      console.log("[✓] Session kept alive via thread endpoint");
      return true;
    }

    console.warn(`[⚠] Session refresh returned ${res.status} — cookies may be expired`);
    return false;
  } catch (err) {
    console.error("[✗] Session refresh failed:", err.message);
    return false;
  }
}

// ─── Model Mapping ───────────────────────────────────────────────────
const MODEL_MAP = {
  // Anthropic
  "claude-opus-4.6": { provider: "anthropic", model: "Claude Opus 4.6" },
  "claude-sonnet-4.5": { provider: "anthropic", model: "Claude Sonnet 4.5" },
  "claude-sonnet-4": { provider: "anthropic", model: "Claude Sonnet 4" },
  "claude-haiku-3.5": { provider: "anthropic", model: "Claude Haiku 3.5" },
  // OpenAI
  "gpt-4o": { provider: "openai", model: "GPT-4o" },
  "gpt-4o-mini": { provider: "openai", model: "GPT-4o Mini" },
  "gpt-4.1": { provider: "openai", model: "GPT-4.1" },
  "gpt-4.1-mini": { provider: "openai", model: "GPT-4.1 Mini" },
  "gpt-4.1-nano": { provider: "openai", model: "GPT-4.1 Nano" },
  "o3": { provider: "openai", model: "o3" },
  "o3-mini": { provider: "openai", model: "o3 Mini" },
  "o4-mini": { provider: "openai", model: "o4 Mini" },
  // Google
  "gemini-2.5-pro": { provider: "google", model: "Gemini 2.5 Pro" },
  "gemini-2.5-flash": { provider: "google", model: "Gemini 2.5 Flash" },
  "gemini-2.0-flash": { provider: "google", model: "Gemini 2.0 Flash" },
  // xAI
  "grok-3": { provider: "xai", model: "Grok 3" },
  "grok-3-mini": { provider: "xai", model: "Grok 3 Mini" },
  // DeepSeek
  "deepseek-r1": { provider: "deepseek", model: "DeepSeek R1" },
  "deepseek-v3": { provider: "deepseek", model: "DeepSeek V3" },
  // Groq
  "llama-4-scout": { provider: "groq", model: "Llama 4 Scout" },
  "llama-4-maverick": { provider: "groq", model: "Llama 4 Maverick" },
  // Qwen
  "qwen-2.5": { provider: "qwen", model: "Qwen 2.5" },
  "qwq-32b": { provider: "qwen", model: "QWQ 32B" },
};

// ─── Browser-like Headers ─────────────────────────────────────────────
function getBrowserHeaders() {
  return {
    "accept": "*/*",
    "content-type": "application/json",
    "dnt": "1",
    "host": "www.cognixai.co",
    "origin": "https://www.cognixai.co",
    "referer": "https://www.cognixai.co/",
    "sec-ch-ua": '"Not(A:Brand";v="8", "Chromium";v="144", "Brave";v="144"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    "sec-gpc": "1",
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36",
  };
}

function getCognixHeaders() {
  return {
    ...getBrowserHeaders(),
    "cookie": buildCookieString(),
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────
function uuid() {
  return crypto.randomUUID();
}

function resolveModel(modelId) {
  if (MODEL_MAP[modelId]) return MODEL_MAP[modelId];
  const lower = modelId.toLowerCase();
  for (const [key, val] of Object.entries(MODEL_MAP)) {
    if (key.toLowerCase() === lower) return val;
  }
  // Fallback: pass through as-is
  return { provider: "anthropic", model: modelId };
}

function convertMessages(messages) {
  const lastUserMsg = [...messages].reverse().find(m => m.role === "user");
  if (!lastUserMsg) {
    return { role: "user", parts: [{ type: "text", text: "" }], id: uuid() };
  }

  let parts;
  if (typeof lastUserMsg.content === "string") {
    parts = [{ type: "text", text: lastUserMsg.content }];
  } else if (Array.isArray(lastUserMsg.content)) {
    parts = lastUserMsg.content.map(p => {
      if (p.type === "text") return { type: "text", text: p.text };
      if (p.type === "image_url") return { type: "image", url: p.image_url.url };
      return { type: "text", text: JSON.stringify(p) };
    });
  } else {
    parts = [{ type: "text", text: String(lastUserMsg.content) }];
  }

  return { role: "user", parts, id: uuid() };
}

// Parse Vercel AI SDK stream text escapes
function unescapeAiSdk(str) {
  return str
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

// ─── GET /v1/models ───────────────────────────────────────────────────
app.get("/v1/models", (req, res) => {
  const models = Object.keys(MODEL_MAP).map(id => ({
    id,
    object: "model",
    created: Math.floor(Date.now() / 1000),
    owned_by: MODEL_MAP[id].provider,
  }));
  res.json({ object: "list", data: models });
});

// ─── POST /v1/chat/completions ────────────────────────────────────────
app.post("/v1/chat/completions", async (req, res) => {
  try {
    const { model, messages, stream = false } = req.body;

    if (!messages || !messages.length) {
      return res.status(400).json({
        error: { message: "messages is required", type: "invalid_request_error" },
      });
    }

    const cognixModel = resolveModel(model || "claude-sonnet-4.5");
    const threadId = uuid();
    const message = convertMessages(messages);

    const cognixBody = {
      id: threadId,
      chatModel: cognixModel,
      toolChoice: "auto",
      allowedAppDefaultToolkit: ["code", "visualization", "webSearch"],
      allowedMcpServers: {},
      message,
      imageTool: {},
      attachments: [],
    };

    // Extract system prompt if present
    const systemMsgs = messages.filter(m => m.role === "system");
    if (systemMsgs.length) {
      cognixBody.systemPrompt = systemMsgs.map(m =>
        typeof m.content === "string" ? m.content : JSON.stringify(m.content)
      ).join("\n");
    }

    console.log(`[→] ${model} → ${cognixModel.provider}/${cognixModel.model} (stream: ${stream})`);

    const cognixRes = await fetch(`${COGNIX_BASE}/api/chat`, {
      method: "POST",
      headers: getCognixHeaders(),
      body: JSON.stringify(cognixBody),
    });

    // Capture any refreshed cookies from the response
    updateCookiesFromResponse(cognixRes);

    if (!cognixRes.ok) {
      const errText = await cognixRes.text();
      console.error(`[✗] Cognix ${cognixRes.status}: ${errText.slice(0, 300)}`);
      return res.status(cognixRes.status).json({
        error: { message: `Cognix: ${cognixRes.status} - ${errText.slice(0, 200)}`, type: "api_error" },
      });
    }

    const completionId = `chatcmpl-${uuid().replace(/-/g, "").slice(0, 24)}`;
    const created = Math.floor(Date.now() / 1000);
    const modelName = model || "claude-sonnet-4.5";

    // Shared stream parser
    async function processStream(onText, onDone) {
      const reader = cognixRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      function extractText(line) {
        // Vercel AI SDK: 0:"text"\n
        const aiSdkMatch = line.match(/^0:"((?:[^"\\]|\\.)*)"$/);
        if (aiSdkMatch) return unescapeAiSdk(aiSdkMatch[1]);

        // SSE: data: {...}
        if (line.startsWith("data: ")) {
          const d = line.slice(6);
          if (d === "[DONE]") return null;
          try {
            const p = JSON.parse(d);
            // Cognix typed SSE: {"type":"text-delta","delta":"..."}
            if (p.type === "text-delta" && p.delta !== undefined) return p.delta;
            // Fallback for other formats
            return p.text || p.content || p.choices?.[0]?.delta?.content || p.delta?.text || null;
          } catch { }
        }
        return null;
      }

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split("\n");
          buffer = lines.pop();

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            const text = extractText(trimmed);
            if (text !== null) onText(text);
          }
        }
      } catch (err) {
        console.error("[✗] Stream error:", err.message);
      }

      // Flush remaining buffer
      if (buffer.trim()) {
        const text = extractText(buffer.trim());
        if (text !== null) onText(text);
      }

      onDone();
    }

    if (stream) {
      // ─── Streaming SSE ───
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");

      // Initial role chunk
      res.write(`data: ${JSON.stringify({
        id: completionId, object: "chat.completion.chunk", created, model: modelName,
        choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }],
      })}\n\n`);

      await processStream(
        (text) => {
          res.write(`data: ${JSON.stringify({
            id: completionId, object: "chat.completion.chunk", created, model: modelName,
            choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
          })}\n\n`);
        },
        () => {
          res.write(`data: ${JSON.stringify({
            id: completionId, object: "chat.completion.chunk", created, model: modelName,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          })}\n\n`);
          res.write("data: [DONE]\n\n");
          res.end();
          console.log(`[✓] Stream complete`);
        }
      );

    } else {
      // ─── Non-streaming (collect full) ───
      let fullText = "";

      await processStream(
        (text) => { fullText += text; },
        () => {
          console.log(`[✓] Collected ${fullText.length} chars`);
          res.json({
            id: completionId, object: "chat.completion", created, model: modelName,
            choices: [{
              index: 0,
              message: { role: "assistant", content: fullText },
              finish_reason: "stop",
            }],
            usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
          });
        }
      );
    }
  } catch (err) {
    console.error("[✗] Error:", err);
    res.status(500).json({ error: { message: err.message, type: "internal_error" } });
  }
});

// ─── POST /v1/images/generations ──────────────────────────────────────
app.post("/v1/images/generations", async (req, res) => {
  try {
    const { prompt, model = "imagen-4", n = 1, size = "1024x1024", response_format = "url" } = req.body;

    if (!prompt) {
      return res.status(400).json({
        error: { message: "prompt is required", type: "invalid_request_error" },
      });
    }

    console.log(`[→] Image Gen: "${prompt}" (model: ${model})`);

    // Map external model names to Cognix internal names
    let cognixImageModel = "img4"; // Default to Imagen 4
    if (model === "dall-e-3") cognixImageModel = "img4"; // Fallback mapping

    // Cognix uses chat endpoint for images
    const cognixBody = {
      id: uuid(),
      chatModel: { provider: "anthropic", model: "Claude Sonnet 4.5" }, // Driver model
      toolChoice: "auto",
      allowedAppDefaultToolkit: ["code", "visualization", "webSearch"],
      allowedMcpServers: {},
      message: {
        role: "user",
        parts: [{ type: "text", text: prompt }],
        id: uuid(),
      },
      imageTool: { model: cognixImageModel }, // Trigger image gen
      attachments: [],
    };

    const cognixRes = await fetch(`${COGNIX_BASE}/api/chat`, {
      method: "POST",
      headers: getCognixHeaders(),
      body: JSON.stringify(cognixBody),
    });

    updateCookiesFromResponse(cognixRes);

    if (!cognixRes.ok) {
      const errText = await cognixRes.text();
      return res.status(cognixRes.status).json({
        error: { message: `Cognix API error: ${errText.slice(0, 200)}`, type: "api_error" },
      });
    }

    // Parse stream to find image URL
    const reader = cognixRes.body.getReader();
    const decoder = new TextDecoder();
    let imageUrl = null;
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop();

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("data: ")) continue;

          const dataStr = trimmed.slice(6);
          if (dataStr === "[DONE]") continue;

          try {
            const p = JSON.parse(dataStr);
            // Look for tool output with images
            if (p.type === "tool-output-available" && p.output?.images?.[0]?.url) {
              imageUrl = p.output.images[0].url;
              break;
            }
          } catch { }
        }
        if (imageUrl) break;
      }
    } catch (err) {
      console.error("[✗] Image stream error:", err);
    }

    if (imageUrl) {
      console.log(`[✓] Image generated: ${imageUrl.slice(0, 50)}...`);

      // Cache locally
      try {
        const saved = await saveImage(imageUrl);
        const host = req.get('host');
        const protocol = req.protocol;
        const fullUrl = `${protocol}://${host}${saved.url}`;

        let responseData;
        if (response_format === "b64_json") {
          const buffer = fs.readFileSync(saved.filePath);
          responseData = { b64_json: buffer.toString('base64') };
        } else {
          responseData = { url: fullUrl };
        }

        res.json({
          created: Math.floor(Date.now() / 1000),
          data: [responseData],
        });
      } catch (err) {
        console.error("[!] Failed to cache image:", err);
        // Fallback to remote URL if caching fails (unless b64_json required)
        if (response_format === "b64_json") {
          res.status(500).json({ error: { message: "Failed to process b64_json: " + err.message, type: "server_error" } });
        } else {
          res.json({
            created: Math.floor(Date.now() / 1000),
            data: [{ url: imageUrl }],
          });
        }
      }
    } else {
      console.error("[✗] No image found in response");
      res.status(500).json({
        error: { message: "Failed to generate image (no URL found)", type: "api_error" },
      });
    }

  } catch (err) {
    console.error("[✗] Error:", err);
    res.status(500).json({ error: { message: err.message, type: "internal_error" } });
  }
});


const multer = require("multer");
const upload = multer({ storage: multer.memoryStorage() });

// ─── POST /v1/images/edits ────────────────────────────────────────────
app.post("/v1/images/edits", upload.single("image"), async (req, res) => {
  try {
    const { prompt, model = "imagen-4", n = 1, size = "1024x1024", response_format = "url" } = req.body;
    const imageFile = req.file;

    if (!imageFile) {
      return res.status(400).json({
        error: { message: "image is required", type: "invalid_request_error" },
      });
    }

    if (!prompt) {
      return res.status(400).json({
        error: { message: "prompt is required", type: "invalid_request_error" },
      });
    }

    console.log(`[→] Image Edit: "${prompt}" (file: ${imageFile.originalname})`);

    // 1. Upload to Cognix Storage
    const formData = new FormData();
    const blob = new Blob([imageFile.buffer], { type: imageFile.mimetype });
    formData.append("file", blob, imageFile.originalname);

    const uploadHeaders = {
      "accept": "*/*",
      "cookie": buildCookieString(),
      "origin": "https://www.cognixai.co",
      "referer": "https://www.cognixai.co/",
      "sec-fetch-dest": "empty",
      "sec-fetch-mode": "cors",
      "sec-fetch-site": "same-origin",
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36",
    };

    const uploadRes = await fetch(`${COGNIX_BASE}/api/storage/upload`, {
      method: "POST",
      headers: uploadHeaders,
      body: formData,
    });

    if (!uploadRes.ok) {
      const errText = await uploadRes.text();
      return res.status(uploadRes.status).json({
        error: { message: `Cognix Upload error: ${errText.slice(0, 200)}`, type: "api_error" },
      });
    }

    const uploadData = await uploadRes.json();
    const imageUrl = uploadData.url;

    if (!imageUrl) {
      return res.status(500).json({
        error: { message: "Upload succeeded but returned no URL", type: "api_error" }
      });
    }

    // 2. Chat Request with Attachment
    let cognixImageModel = "img4";
    if (model === "dall-e-2") cognixImageModel = "img4";

    const cognixBody = {
      id: uuid(),
      chatModel: { provider: "anthropic", model: "Claude Sonnet 4.5" },
      toolChoice: "auto",
      allowedAppDefaultToolkit: [],
      allowedMcpServers: {},
      message: {
        role: "user",
        parts: [
          {
            type: "text",
            text: `Attached files:\n1. ${imageFile.originalname} (${imageFile.mimetype})\n\n${prompt}`,
            ingestionPreview: true,
          },
          {
            type: "file",
            url: imageUrl,
            mediaType: imageFile.mimetype,
            filename: imageFile.originalname,
          },
        ],
        id: uuid(),
      },
      imageTool: { model: cognixImageModel },
      attachments: [
        {
          type: "file",
          url: imageUrl,
          mediaType: imageFile.mimetype,
          filename: imageFile.originalname,
        },
      ],
    };

    const cognixRes = await fetch(`${COGNIX_BASE}/api/chat`, {
      method: "POST",
      headers: getCognixHeaders(),
      body: JSON.stringify(cognixBody),
    });

    updateCookiesFromResponse(cognixRes);

    if (!cognixRes.ok) {
      const errText = await cognixRes.text();
      return res.status(cognixRes.status).json({
        error: { message: `Cognix API error: ${errText.slice(0, 200)}`, type: "api_error" },
      });
    }

    // Parse stream to find image URL (reuse logic from generations)
    const reader = cognixRes.body.getReader();
    const decoder = new TextDecoder();
    let resultImageUrl = null;
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop();

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("data: ")) continue;

          const dataStr = trimmed.slice(6);
          if (dataStr === "[DONE]") continue;

          console.log("[DEBUG] Stream Chunk:", dataStr.slice(0, 300));

          try {
            const p = JSON.parse(dataStr);
            if (p.type === "tool-output-available" && p.output?.images?.[0]?.url) {
              resultImageUrl = p.output.images[0].url;
              break;
            }
          } catch { }
        }
        if (resultImageUrl) break;
      }
    } catch (err) {
      console.error("[✗] Edit stream error:", err);
    }

    if (resultImageUrl) {
      console.log(`[✓] Image edited: ${resultImageUrl.slice(0, 50)}...`);

      // Cache locally
      try {
        const saved = await saveImage(resultImageUrl);
        const host = req.get('host');
        const protocol = req.protocol;
        const fullUrl = `${protocol}://${host}${saved.url}`;

        let responseData;
        if (response_format === "b64_json") {
          const buffer = fs.readFileSync(saved.filePath);
          responseData = { b64_json: buffer.toString('base64') };
        } else {
          responseData = { url: fullUrl };
        }

        res.json({
          created: Math.floor(Date.now() / 1000),
          data: [responseData],
        });
      } catch (err) {
        console.error("[!] Failed to cache image:", err);
        if (response_format === "b64_json") {
          res.status(500).json({ error: { message: "Failed to process b64_json: " + err.message, type: "server_error" } });
        } else {
          res.json({
            created: Math.floor(Date.now() / 1000),
            data: [{ url: resultImageUrl }],
          });
        }
      }
    } else {
      console.error("[✗] No image found in response");
      res.status(500).json({
        error: { message: "Failed to edit image (no URL found)", type: "api_error" },
      });
    }

  } catch (err) {
    console.error("[✗] Error:", err);
    res.status(500).json({ error: { message: err.message, type: "internal_error" } });
  }
});


// ─── Cookie status ────────────────────────────────────────────────────
app.get("/status", (req, res) => {
  res.json({
    status: "ok",
    service: "cognix-proxy",
    models: Object.keys(MODEL_MAP).length,
    cookies: {
      sessionToken: cookieStore.sessionToken ? `${cookieStore.sessionToken.slice(0, 20)}...` : "NOT SET",
      sessionData: cookieStore.sessionData ? `${cookieStore.sessionData.slice(0, 15)}...` : "NOT SET",
      authState: cookieStore.authState ? `${cookieStore.authState.slice(0, 15)}...` : "NOT SET",
      cfClearance: cookieStore.cfClearance ? `${cookieStore.cfClearance.slice(0, 15)}...` : "NOT SET",
    },
    refreshInterval: `${REFRESH_INTERVAL / 60000} minutes`,
  });
});

// ─── Health check ─────────────────────────────────────────────────────
app.get("/", (req, res) => {
  res.json({
    status: "ok",
    service: "cognix-proxy",
    models: Object.keys(MODEL_MAP).length,
    endpoints: ["/v1/models", "/v1/chat/completions", "/status"],
  });
});

// ─── Start ────────────────────────────────────────────────────────────
app.listen(PORT, "127.0.0.1", () => {
  const hasCookies = !!(cookieStore.sessionToken && cookieStore.cfClearance);

  console.log(`\n🧠 Cognix Proxy running at http://127.0.0.1:${PORT}`);
  console.log(`   Models:  ${Object.keys(MODEL_MAP).length} available`);
  console.log(`   Cookies: ${hasCookies ? "✓ configured" : "✗ NOT SET — fill in .env"}`);
  console.log(`   Refresh: every ${REFRESH_INTERVAL / 60000} minutes`);
  console.log(`\n   Endpoints:`);
  console.log(`     GET  /v1/models`);
  console.log(`     POST /v1/chat/completions`);
  console.log(`     GET  /status`);
  console.log("");

  // Start auto-refresh loop
  if (hasCookies && REFRESH_INTERVAL > 0) {
    // Do an initial refresh to verify cookies work
    refreshSession();

    setInterval(() => {
      refreshSession();
    }, REFRESH_INTERVAL);

    console.log(`   [⟳] Auto-refresh started (every ${REFRESH_INTERVAL / 60000} min)\n`);
  } else if (!hasCookies) {
    console.log("   [!] Add your cookies to .env and restart\n");
  }
});
