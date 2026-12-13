# NVIDIA NIM Models Research & Integration Guide

## 1. Executive Summary

NVIDIA NIM (NVIDIA Inference Microservices) provides optimized, containerized inference across high-performance GPUs (H100, A100, L40S) accessible via OpenAI-compatible REST endpoints (`https://integrate.api.nvidia.com/v1`).

With a standard free-tier NVIDIA Developer API key (`nvapi-...`), NeuroStack can invoke state-of-the-art reasoning, code generation, and guardrail models directly with zero setup, serving as a powerful failover and execution tier alongside Google Gemini and Groq LPUs.

---

## 2. Model Catalog & Live Verification

NVIDIA's API currently advertises **85 distinct model endpoints** under `https://integrate.api.nvidia.com/v1/models`. Our empirical verification against the live API revealed two tiers of model availability:

### A. Fully Accessible (Hosted & Active on Free-Tier Key)

These models are actively hosted on NVIDIA's multi-tenant infrastructure and return `200 OK` responses with the standard `nvapi-...` key:

| Model ID | Architecture / Size | Primary Strengths | Recommended NeuroStack Role |
| :--- | :--- | :--- | :--- |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | 30B MoE (3B active) | Multi-step reasoning, low latency, structured JSON | `CODER`, `PLANNER`, `REVIEWER` |
| `nvidia/nemotron-3.5-lightning-30b-a3b` | 30B MoE | High throughput, rapid iterative code edits | `CODER`, `CHAT` |
| `nvidia/nemotron-3.5-bolt-e4b` | 4B Dense | Ultra-fast token emission, micro-tasks | `VALIDATOR`, `SUMMARIZER` |
| `nvidia/nemotron-3-ultra-550b-a55b` | 550B Flagship MoE | Complex architectural reasoning, deep refactoring | `PLANNER`, `REVIEWER` |
| `openai/gpt-oss-20b` | 20B Dense | OpenAI open-weights model hosted on NVIDIA infrastructure | `CHAT`, `CODER` |

### B. Account-Scoped / Enterprise Self-Hosted Models

Several third-party model IDs (e.g., `mistralai/codestral-22b-instruct-v0.1`, `deepseek-ai/deepseek-coder-6.7b-instruct`, `ibm/granite-34b-code-instruct`, `meta/codellama-70b`) returned HTTP 404 with the error:
```json
{
  "status": 404,
  "title": "Not Found",
  "detail": "Function '<UUID>': Not found for account '<account_hash>'"
}
```

#### Why This Occurs:
1. **NGC Function Entitlements**: NVIDIA routes third-party NIMs through function microservices that require explicit per-organization entitlement or private NGC cluster deployment.
2. **Containerized Deployment Model**: In enterprise production, these models are designed to be deployed locally or in private clouds via `docker run nvcr.io/nim/...` with the `NGC_API_KEY`.
3. **Hosted Focus on Nemotron**: On `integrate.api.nvidia.com`, NVIDIA prioritizes first-party **Nemotron** architectures for free-tier public developer exploration.

---

## 3. NVIDIA Nemotron Model Family Deep Dive

NVIDIA's proprietary Nemotron architectures are specifically tailored for synthetic data generation, code reasoning, and alignment:

### 1. Nemotron 30B Nano (`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`)
- **Parameters**: 30 billion total, 3 billion active per token (Mixture of Experts).
- **Latency**: Very low Time-to-First-Token (TTFT) ~ 250ms.
- **Context Window**: 32,768 tokens.
- **Best For**: Fast code synthesis, tool-calling validation, and interactive chat.

### 2. Nemotron Ultra 550B (`nvidia/nemotron-3-ultra-550b-a55b`)
- **Parameters**: 550 billion parameters, 55 billion active.
- **Reasoning**: Trained with multi-turn reinforcement learning on mathematical, code, and scientific corpora.
- **Best For**: `@PLAN` mode architecture generation, multi-file code diff analysis, and high-complexity debugging.

### 3. Nemotron 3.5 Lightning & Bolt
- **Lightning (30B)**: Optimized for fast batch inference and sustained conversational flow.
- **Bolt (4B)**: Designed for real-time validation, syntax error checking, and prompt guard verification.

---

## 4. API Integration Details

### Authentication & Endpoint
- **Base URL**: `https://integrate.api.nvidia.com/v1`
- **Chat Endpoint**: `POST /chat/completions`
- **Headers**:
  ```http
  Authorization: Bearer nvapi-...
  Content-Type: application/json
  Accept: application/json
  ```

### Request Payload Shape
```json
{
  "model": "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  "messages": [
    { "role": "system", "content": "You are NeuroStack..." },
    { "role": "user", "content": "Write an async queue in TypeScript." }
  ],
  "temperature": 0.2,
  "top_p": 0.95,
  "max_tokens": 4096,
  "stream": false
}
```

### Rate Limits & Quotas
- Free developer accounts receive 1,000 complimentary credits (refreshed periodically or upon request for verified developers).
- Per-minute rate limits: Typically ~60 RPM and ~120,000 TPM per key.
- NeuroStack's failover mechanism automatically catches HTTP 429 and degrades smoothly to Groq or Google Gemini.

---

## 5. Failover Architecture in NeuroStack

```
                ┌───────────────────────────────┐
                │       User Chat Request       │
                └──────────────┬────────────────┘
                               │
                               ▼
                ┌───────────────────────────────┐
                │       Role-Based Router       │
                └──────────────┬────────────────┘
                               │
           ┌───────────────────┼───────────────────┐
           ▼                   ▼                   ▼
    [Primary LLM]       [Backup LLM]        [Safety LLM]
    (e.g., Groq LPU)    (NVIDIA Nemotron)   (Google Gemini)
           │                   ▲
    429/413/503?               │
           └───────────────────┘
            Auto-Switch Event
                   │
                   ▼
     Persist Model to Session DB
                   │
                   ▼
     Frontend Event: Update UI Dropdown,
     Highlight Switch Badge & Banner
```

When an automatic failover occurs:
1. `classifyFailoverReason(err)` detects whether the cause is `rate_limit` (429/TPM/RPM), `context_limit` (413), `model_unavailable` (503/502), or `unauthorized` (401).
2. The alternative model is immediately invoked, preventing query failure.
3. The successful model is persisted into `session_model` in Supabase so subsequent messages continue seamlessly without retrying the failed endpoint.
4. The client UI renders the `#model-switch-banner` and glows the `#failover-indicator` badge with the exact reason.

---

## 6. Recommendations for NeuroStack Deployment

1. **Keep Both Keys Active**: Ensure both `NVIDIA_API_KEY` and `NVIDIA_ULTRA_API_KEY` are configured in `.env`.
2. **Nemotron Nano for Speed, Ultra for Architecture**: Use `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` for standard turns, and route `@PLAN` or deep refactor commands to `nvidia/nemotron-3-ultra-550b-a55b`.
3. **Groq Whisper for Speech, NVIDIA for Reasoning**: Voice input remains lightning-fast through Groq Whisper, while reasoning benefits from NVIDIA's expansive parameter scale.
