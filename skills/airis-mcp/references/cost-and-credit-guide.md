# Airis MCP Credit Budgets & Cost Guard Guide

This reference provides transparency into how API calls, tool invocations, and lens subscriptions consume credits in AIRIS.

---

## 1. Credit Economics Overview

- **1 Credit = €0.01 (1 Cent)**
- Each user account has an active credit balance enforced atomically by `UserCostGuard` and `BillingAccountRecords`.
- Personal Access Tokens (`airis_pat_...`) deduct credits directly from the user's monthly credit pool or prepaid balance.

---

## 2. Tool Execution Costs

| MCP Tool | Execution Mode | Credit Cost | Description |
|---|---|---|---|
| `evaluate_target_audience_text` | Sync LLM + Vector | **0.50 – 1.00 Credit** | Dual-pipeline analysis (Schwartz trade-offs + VAD emotional affect). Cost scales with text token volume. |
| `evaluate_website_with_lenses` | `interactive` | **0.00 Credits (Free)** | Zero-cost staging mode. Takes screenshots and stages prompt for the local coding agent. |
| `evaluate_website_with_lenses` | `bigquery_batch` | **1.00 Credit** | Asynchronous batch execution with 50% LLM cost savings. |
| `evaluate_website_with_lenses` | `sync_llm` | **2.00 Credits** | Immediate multimodal Gemini evaluation with screenshot inspection. |
| `decompose_and_validate_custom_lens` | Vector Decomposition | **0.00 – 0.20 Credits** | Token-based LLM parsing into 8 dimensions. |
| `create_stakeholder_lens` | Registration | **0.00 Credits (Free)** | Registering and persisting custom lens in Firestore. |
| `follow_stakeholder_lens` | Day 1 Subscription | **1.00 Credit** (Pro/Ultimate) / **0.00** (Free base lens) | Day 1 subscription charge upon follow. |
| `list_followed_lenses` | Query | **0.00 Credits (Free)** | Reading user's followed lenses. |
| `get_agent_skill` | Read Skill | **0.00 Credits (Free)** | Reading skill documentation. |

---

## 3. Subscription Costs for Followed Lenses (`lensFollow`)

Following a lens tracks that stakeholder perspective across all new feed items and reports.

- **Daily Rate:** **1 Credit / Day** (30 Credits / Month).
- **First Day:** Deducted immediately upon calling `follow_stakeholder_lens`.
- **Subsequent Days:** Handled automatically by the daily subscription job (`LensFollowDailyChargeTrigger`).
- **Insufficient Credits:** If the user's credit balance falls below 1 credit, the follow status switches to `paused_insufficient_credits`. No further charges occur until funds are replenished.
- **Unfollow:** Calling unfollow stops billing from the next calendar day.

---

## 4. Tier Limits & Entitlements

Configured centrally in `CostGuardLimits.json`:

| Tier | Monthly Pool | Max Followed Lenses | Custom Lenses Allowed? | Model Routing |
|---|---|---|---|---|
| **Anonymous** | 0 Credits | 0 | ❌ No | `gemini-3.7-flash` (1.5x malus) |
| **Free** | 30 Credits | 1 (Base Lens only) | ❌ No | `gemini-3.7-flash` (1.5x malus) |
| **Pro** | 5,000 Credits (€50) | 3 Lenses | ✅ Yes | `gemini-4-argon` (1.0x baseline) |
| **Ultimate** | 20,000 Credits (€200) | 15 Lenses | ✅ Yes | `gemini-4-argon` (1.0x baseline) |

---

## 5. Token & Model Pricing Reference

- **Gemini 4 Argon (Pro / Ultimate):**
  - Input: $2.00 / 1M tokens ($0.10 cached)
  - Output: $10.00 / 1M tokens
- **Gemini 3.7 Flash (Free / Anonymous):**
  - Input: $0.75 / 1M tokens
  - Output: $3.75 / 1M tokens

### Cost Optimization Tips:
1. Use `mode: "interactive"` on `evaluate_website_with_lenses` during development or local agent loops to avoid LLM charges entirely.
2. Filter target audiences down to 2–4 relevant lenses rather than querying all lenses simultaneously.
3. Keep initial draft texts concise to minimize input tokens before expanding into multi-paragraph PR announcements.
