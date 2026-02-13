# API Usage Guide

Replace `https://YOUR_APP.onrender.com` with your actual Render URL.

## 1. List Models
**Endpoint:** `GET /v1/models`

```bash
curl https://YOUR_APP.onrender.com/v1/models
```

---

## 2. Chat Completion (Text)
**Endpoint:** `POST /v1/chat/completions`

```bash
curl https://YOUR_APP.onrender.com/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-sonnet-4.5",
    "messages": [{"role": "user", "content": "Hello!"}]
  }'
```

---

## 3. Chat Completion (Streaming)
**Endpoint:** `POST /v1/chat/completions`

```bash
curl https://YOUR_APP.onrender.com/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-sonnet-4.5",
    "messages": [{"role": "user", "content": "Write a haiku"}],
    "stream": true
  }'
```

---

## 4. Generate Image
**Endpoint:** `POST /v1/images/generations`

```bash
curl https://YOUR_APP.onrender.com/v1/images/generations \
  -H "Content-Type: application/json" \
  -d '{
    "prompt": "A futuristic city with flying cars",
    "model": "imagen-4",
    "size": "1024x1024"
  }'
```
> **Note:** On Render, local file caching (`/generated/...`) might be deleted if the instance restarts (ephemeral filesystem). Use `response_format="b64_json"` if you need strictly persistent access or save the URL immediately.

---

## 5. Edit Image
**Endpoint:** `POST /v1/images/edits`

```bash
curl https://YOUR_APP.onrender.com/v1/images/edits \
  -F "image=@avatar.jpg" \
  -F "prompt=Make it cyberpunk style" \
  -F "model=imagen-4"
```

---

## 6. Important Notes for Render
- **Environment Variables**: Make sure to add your `COGNIX_...` cookies in the Render Dashboard under **Environment**.
- **FileSystem**: Render's free tier files are **ephemeral**.
  - `session.json` will be lost on restart (server reverts to Env Vars).
  - `generated/` images will be lost on restart.
- **Keep-Alive**: The specific "Tic Tac Toe" auto-refresh runs in-memory. If Render spins down your service (free tier inactivity), it will restart from Env Vars next time.
