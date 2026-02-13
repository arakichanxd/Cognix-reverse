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
