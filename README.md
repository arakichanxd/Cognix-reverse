# Cognix Proxy

OpenAI-compatible API proxy for [Cognix AI](https://www.cognixai.co). Use any OpenAI-compatible client to chat with 20+ models through Cognix's free tier.

## Setup

```bash
npm install
cp .env.example .env
# Edit .env and add your Cognix session cookies
node index.js
```

## Getting Your Cookies

1. Go to [cognixai.co](https://www.cognixai.co) and log in
2. Open DevTools → Network tab
3. Send any chat message
4. Find the `/api/chat` request → copy the `Cookie` header value
5. Paste it into `.env` as `COGNIX_COOKIES`

## Usage

### curl
```bash
curl http://127.0.0.1:4001/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"claude-sonnet-4.5","messages":[{"role":"user","content":"hello"}],"stream":true}'
```

### Python (OpenAI SDK)
```python
from openai import OpenAI
client = OpenAI(base_url="http://127.0.0.1:4001/v1", api_key="dummy")
r = client.chat.completions.create(
    model="claude-sonnet-4.5",
    messages=[{"role": "user", "content": "hello"}]
)
print(r.choices[0].message.content)
```

### List Models
```bash
curl http://127.0.0.1:4001/v1/models
```


## Image Generation & Editing

### Generate Image
Post to `/v1/images/generations`:
```bash
curl http://127.0.0.1:4001/v1/images/generations \
  -H "Content-Type: application/json" \
  -d '{"prompt":"a tiny cute robot","model":"imagen-4","size":"1024x1024"}'
```
- **Caching**: Images are saved locally to `generated/` and served via URL.
- **Formats**: Use `"response_format": "b64_json"` for base64 output.

### Edit Image
Post to `/v1/images/edits` (multipart/form-data):
```bash
curl http://127.0.0.1:4001/v1/images/edits \
  -F "image=@avatar.jpg" \
  -F "prompt=make it blue" \
  -F "model=imagen-4"
```

## Features

### Session Persistence ("Tic Tac Toe")
- The server automatically refreshes your session every 30 minutes.
- Updated cookies are saved to `session.json`.
- On restart, the server loads the active session from `session.json`, ensuring continuous uptime without manual intervention.

### Verification
Run the full test suite to verify all endpoints:
```bash
node verify_all.js
```

## Available Models

| Model ID | Provider |
|---|---|
| `claude-opus-4.6` | Anthropic |
| `claude-sonnet-4.5` | Anthropic |
| `claude-sonnet-4` | Anthropic |
| `claude-haiku-3.5` | Anthropic |
| `gpt-4o` | OpenAI |
| `gpt-4o-mini` | OpenAI |
| `gpt-4.1` | OpenAI |
| `gpt-4.1-mini` | OpenAI |
| `o3` | OpenAI |
| `o4-mini` | OpenAI |
| `gemini-2.5-pro` | Google |
| `gemini-2.5-flash` | Google |
| `grok-3` | xAI |
| `deepseek-r1` | DeepSeek |
| `deepseek-v3` | DeepSeek |
| `llama-4-scout` | Groq |
| `qwen-2.5` | Qwen |

## Deployment (PM2)

For production deployment with auto-restart capabilities, use [PM2](https://pm2.keymetrics.io/):

1. **Install PM2**:
   ```bash
   npm install pm2 -g
   ```

2. **Start the Server**:
   ```bash
   pm2 start ecosystem.config.js
   ```

3. **Monitor**:
   ```bash
   pm2 logs cognix-proxy
   pm2 status
   ```

4. **Startup Hook** (Auto-start on reboot):
   ```bash
   pm2 startup
   pm2 save
   ```

## Development
- **Tests**: Run verification scripts in `tests/`:
  ```bash
  node tests/verify_all.js
  ```
