---
name: airis-mcp
description: >-
  Interact with the Airis Model Context Protocol (MCP) server for stakeholder opinions,
  synthetic personas, audience resonance radars, custom lens creation, and lens following.
  Trigger whenever the user wants to evaluate copy or websites from stakeholder perspectives,
  create or inspect custom lenses, follow lenses via share tokens, or retrieve MCP skill definitions.
---

# Airis Model Context Protocol (MCP) Skill

The `airis-mcp` skill connects AI agents and assistants (**Antigravity, Gemini, ChatGPT, Codex, Claude Web, Claude Code, Cursor**) to the Airis **Human-on-the-Loop (HOTL)** decision & alignment engine. Instead of interrupting on every step, routine actions stay autonomous while high-tension trade-offs and silent micro-decision drift surface for 1-click human review across **IDE & coding agents** (`group:ide-archetypes`), **Business PRDs & launch PR** (`group:org-archetypes`), and **Media, Influencer & public PR** (`group:audience-archetypes`).

---

## 1. When to Use (Wann nutzen)

Activate this skill when:
- **Evaluating Outreach & PR Copy:** The user asks how a specific stakeholder group (e.g. CCOs, PR agency owners, compliance officers, journalists) will react to an email, pitch, press release, or proposal (`evaluate_target_audience_text`).
- **Simulating Synthetic Personas & Multi-Stakeholder Radars:** The user wants to compare multiple stakeholder reactions simultaneously to find consensus or polarization.
- **Auditing Websites & UI Experience:** The user wants to test an interactive web page or application walkthrough against different personas with visual screenshots and DOM inspection (`evaluate_website_with_lenses`).
- **Creating Custom Lenses from Profiles/Specs:** The user provides an ICP (Ideal Customer Profile), job specification, or interview notes and wants to extract an 8-dimensional psychometric decision-maker lens (`decompose_and_validate_custom_lens` and `create_stakeholder_lens`).
- **Following Curated or Private Lenses:** The user wants to subscribe to an external or proprietary lens using a 128-bit share token (`follow_stakeholder_lens`).
- **Managing Followed Lenses:** The user wants to view their active lens subscriptions, track daily credit charges, or inspect redacted public metadata of followed lenses (`list_followed_lenses`).
- **Human-on-the-Loop Decision & Micro-Decision Audit (`decide_or_prioritize` → `get_decision_votes`):** ALWAYS call `decide_or_prioritize` whenever your response gives an architecture, setup, cost, or strategy recommendation among alternatives (even if the user only asked *"what are the costs / what do you recommend?"*), surfaces trade-offs, *already decided* choices, *or* autonomous micro-decisions (`decidedBy: "agent_autonomous"` — defaults, validation, logging, UX tweaks, naming) so routine work runs autonomously while Airis catches silent cumulative drift before stakeholders push back. Pass the matching context (`contextProfile`: `"ide" | "business" | "private"`) or archetype group (`group:ide-archetypes`, `group:org-archetypes`, `group:audience-archetypes`), classify every node with `decisionNature` (pure) or `decisionNatureWeights` (mixed vector, e.g. `{ technical: 0.7, normative: 0.3 }`), `voteMode: "binary"` for Yes/No or Pole A/B choices, `statements[]` for multi-statement dialectics, plus `decidedBy: "user" | "agent_autonomous" | "pending"`, `selectedChoice`, and `agentVote`. When waiting for user confirmation, call `get_decision_votes({ sessionId })` to resume automatically once the user clicks **Apply & Continue**.
- **Self-Delivery & Agent Onboarding:** An agent needs to autonomously inspect or refresh its tool instructions, guidelines, and schemas (`get_agent_skill` or MCP resource `airis://skills/airis-mcp`).

---

## 2. Complete Tool & Resource Overview

The Airis MCP server exposes the following tools to authenticated clients (Personal Access Tokens `airis_pat_...` and Admin API keys).

### Tool: `evaluate_against_stakeholders` (Canonical Unified Evaluator)
Unified evaluation entrypoint for text drafts, public website URLs, visual assets/images, and product/pricing packages across Airis stakeholder lenses. Includes EU AI Act Art. 50 synthetic perspective disclosure and strict `VectorLeakGuard` sanitization.

- **Parameters:**
  - `text` (`string`, optional): Text, pitch, email, or copy to evaluate.
  - `url` (`string`, optional): Public website URL to inspect and evaluate.
  - `imageUrl` / `imageDataUri` (`string`, optional): Visual asset URL or base64 data URI to evaluate.
  - `packages` (`object[]`, optional): Product/pricing/policy packages (`{ id, name, price, currency?, attributeVector?, description? }`) for deterministic `BehavioralConjointEngine` MNL simulation (zero LLM sycophancy on price).
  - `lenses` (`string[]`, optional): Target lens IDs/URNs, keywords, `["internal"]`, or `["all"]`.
  - `question` (`string`, optional): Specific evaluation focus or question.
  - `options` (`object`, optional):
    - `pipelineMode`: `"fast_precheck"` (0 LLM calls, milliseconds), `"two_stage"` (deterministic precheck across all lenses followed by deep-dive on `topKOutliers`), or `"full_llm"` (default).
    - `topKOutliers` (`number`, optional): Number of outlier + contrast lenses for `two_stage` deep dive (default `3`).
    - `executionMode`: `"sync_llm"` | `"interactive"` | `"bigquery_batch"`.
    - `contentType` (`string`, optional): E.g. `"cold_outreach_email"`, `"landingpage_xray"`, `"pr_statement"`, `"website_copy"`.
    - `sectionFocus` (`string`, optional): Prompt-driven section slicing directive (e.g. `"hero"`, `"pricing_table"`, `"faq"`).
    - `instanceStates` (`object`, optional): Dynamic `LensInstanceStateEnvelope` (`attention`, `exposure`, `triggers`, `budget`).
    - `walkthrough` / `saveToTopicCanvas` / `notifyEmail`: Optional walkthrough & Canvas persistence settings.

---

### Tool: `extract_url_risks_and_topics`
Extracts Topics, Dialectics, Risks, and Opportunities from a public URL using `ResourcesFromUrlTrigger` and returns a ready-to-paste `<airis-reader-radar>` HTML embed snippet. Enforces fail-closed SSRF validation (`validatePublicTargetUrl`).

- **Parameters:**
  - `url` (`string`, required): Public `http(s)` URL to analyze.
  - `locale` (`string`, optional): Locale code (e.g. `"en-US"`, `"de-DE"`).
  - `lenses` (`string[]`, optional): Optional lens IDs/URNs to associate with the generated resources.
- **Return Value:**
  - JSON containing `topicUri`, `title`, `dialectics`, `risks`, `opportunities`, and `embedSnippet`.

---

### Tool: `evaluate_target_audience_text` *(Legacy Alias — prefer `evaluate_against_stakeholders`)*
Evaluates text drafts through the dual-pipeline engine (Schwartz normative trade-offs + VAD emotional affect/crisis triggers), calculating viability scores, objections, recommendations, and an SVG resonance radar.

- **Parameters:**
  - `text` (`string`, required): The email, pitch, press release, or copy to evaluate.
  - `type` (`string`, optional): Format type (`"cold_outreach_email"`, `"feature_pitch"`, `"pr_statement"`, `"website_copy"`). Default: `"cold_outreach_email"`.
  - `targetAudiences` (`string[]`, optional): Specific lens IDs/URNs or keywords (e.g. `["corporate-pr-chief", "pr-agency-owner", "urn:sv:lens:custom:..."]`). Defaults to internal core lenses if omitted.
  - `userId` (`string`, optional): Account ID for credit budget deduction (bound automatically to token owner).
- **Return Value:**
  - JSON containing `viabilityScore` (0-100), `stakeholderFeedback` (sentiments, objections, recommendations), `svgVisualPillUrlOrMarkup` (raw SVG radar card), `markdownDeeplink` (Airis Canvas link), and `analysisId`.

---

### Tool: `evaluate_website_with_lenses`
Performs a headless browser walkthrough of a target URL, captures viewport clippings, and analyzes the user experience from multiple stakeholder perspectives.

- **Parameters:**
  - `url` (`string`, required): Target URL to inspect (e.g. `https://example.com/pricing`).
  - `question` (`string`, required): Key question or evaluation focus for the lenses to answer.
  - `lensUrns` (`string[]`, optional): List of lens URNs or keywords (defaults to `["internal"]`).
  - `walkthrough` (`object`, optional): Walkthrough settings (preset: `"auto_explore"`, `"airis_omnibar_report"`, `"custom_steps"`).
  - `mode` (`string`, optional): Execution mode:
    - `"sync_llm"`: Immediate multimodal evaluation (costs 2.0 credits).
    - `"interactive"`: Zero-cost staging mode; saves screenshot and prompt envelope in `debug/interactive/` for the coding agent to process.
    - `"bigquery_batch"`: Asynchronous batch evaluation (50% token cost discount).
  - `notifyEmail` (`string`, optional): Email for HTML digest notification.
  - `saveToTopicCanvas` (`boolean`, optional): Whether to persist as a Canvas Topic (default: `true`).
- **Return Value:**
  - JSON containing analysis results, stakeholder reviews, walkthrough logs, and cost tracking metadata.

---

### Tool: `decompose_and_validate_custom_lens`
Headless extraction of an 8-dimensional stakeholder lens from arbitrary unstructured text (job specification, RFP, ICP profile) with traffic-light validity index calculation.

- **Parameters:**
  - `text` (`string`, required): Unstructured description, job spec, or interview transcript.
  - `title` (`string`, optional): Suggested name for the custom lens.
- **Return Value:**
  - JSON containing the decomposed lens structure, orthogonal dimensions, and validation score (`score`, `status`: `"green"` | `"yellow"` | `"red"`). Returned lens is filtered through `LensRedactor`.

---

### Tool: `create_stakeholder_lens`
Registers and persists a custom stakeholder or persona lens with explicit dimensions, risk appetite, and backlash sensitivity.

- **Parameters:**
  - `name` (`string`, required): Human-readable name of the lens.
  - `role` (`string`, optional): Systemic role title (e.g. `"Chief Procurement Officer"`).
  - `fundamentalStance` (`string`, optional): Core trade-offs, constraints, and audit requirements.
  - `dimensions` (`string[]`, optional): Active dimensions (Demographic, Professional, Value-Based, Psychological, Situational, Political, Experiential, Sociocultural).
  - `riskAppetite` (`number`, optional): Risk tolerance scale [-1.0 ... +1.0].
  - `backlashSens` (`number`, optional): Fear of public backlash / reputation risk [0.0 ... 1.0].
- **Return Value:**
  - JSON with registered `lens` (strictly passed through `LensRedactor.toOwnerView`), ID, validation metrics, and persistence confirmation.

---

### Tool: `follow_stakeholder_lens`
Subscribes the user to a public, base, or private custom lens using a 128-bit share token or lens ID. Enforces tier limits and daily subscription credit deductions.

- **Parameters:**
  - `shareToken` (`string`, optional): 128-bit base64url share token generated by the lens owner. Required for private custom lenses.
  - `lensId` (`string`, optional): Canonical Lens URN/ID (e.g. `"urn:sv:lens:base:middle-management"`). Required if no shareToken is provided.
  - `tier` (`string`, optional): User tier level (`"free"`, `"pro"`, `"ultimate"`).
  - `userId` (`string`, optional): Target user account (bound to authenticated PAT).
- **Return Value:**
  - JSON with `status`: `"success"` | `"error"`, `follow` record (`status`: `"active"` | `"paused_insufficient_credits"` | `"paused_link_revoked"`), `chargedCredits`, and `lens` (strictly redacted via `LensRedactor`).

---

### Tool: `list_followed_lenses`
Retrieves all lenses currently followed by the authenticated user, complete with subscription status, daily credit rate, and redacted public lens metadata.

- **Parameters:**
  - `activeOnly` (`boolean`, optional): When `true` (default), returns only active follows; when `false`, includes paused and cancelled subscriptions.
  - `userId` (`string`, optional): Target user identifier.
- **Return Value:**
  - JSON containing `status`: `"success"`, `count`: number, and `follows` array with redacted lens definitions.

---

### Tool: `evaluate_action_alignment`
Polymorphic `< 5 ms` value-alignment evaluation for autonomous agents and architectural decision-making against one or multiple lenses (`lensId` / `lensIds`), supporting competence-domain priming (`competences` / `contextCompetences`).

- **Canonical Built-in & Target Lenses:**
  - **Airis Dev & Architecture Lens:** `"urn:sv:lens:custom:airis-founder-dev-architecture"` (domain-primed for `CyberSecurity`, `SoftwareArchitecture`, `DataEngineering`, `ProductDesign`, `Marketing`)
  - **Airis Internal Target Audience Lenses:**
    - `"urn:sv:lens:pr-agency-owner"`
    - `"urn:sv:lens:corporate-pr-chief"`
    - `"urn:sv:lens:elected-representative-politician"`
    - `"urn:sv:lens:digital-influencer-creator"`
- **4-Tier Input Cascade (`resolutionMode`):**
  - `tier_1_direct_vector` (`"vector"`): Pass `actionVector` or `options[].values` directly (`< 0.5 ms`, `0.02` credits/lens, `0` LLM tokens).
  - `tier_2_id_lookup` (`"id_lookup"`): Pass registered `actionId` or `options[].actionId` (e.g. `"action://self_hosted_service"`, `"action://managed_cloud_vendor"`, `"action://kiss_pragmatic_impl"`, `"action://isolate_compromised_port"`).
  - `tier_3_fast_projection` (`"fast_projection"`): Pass free-text `text` or `options[].text` for instant lexical anchor projection without LLM calls (`< 5 ms`, `0.10` credits).
  - `tier_4_llm_fallback` (`"llm_fallback"`): Uses LLM fallback to extract value vectors from unstructured text and caches the result (`0.50` credits).
- **Return Value:**
  - `decisionsByLens` (`selectedOptionId`, `alignmentScore`, `marginOverRunnerUp`, `indicator`: `"STRONG_FIT"` | `"MODERATE_FIT"` | `"NEUTRAL"` | `"MISALIGNED"`, `topSupportingValues`, `topConflictingValues`) and `stackSummary` (`winningOptionId`, `stackConsensus`, `stackPolarization`).

---

### Tool: `rank_topics_by_stakeholders`
Scores and ranks a list of resources (Topics, News, Parliament Votes, Dialectics) against an `egoLensId` and a stack of `targetLensIds`, combining:
1. **Conviction / Impact (`maxImpact`):** Strong positive or negative shift on a pole.
2. **Intra-Lens Dilemma (`maxDilemma`):** When a lens stands right between two poles because both poles pull strongly on values held by that same lens ($d_L = 2\min(P^+_L, P^-_L)$).
3. **Inter-Lens Stack Polarization (`stackPolarization`):** Spread between the most opposing lenses in the stack (`topStackAntagonists`).
4. **Blindspot Drift (`blindspotDrift`):** Divergence between `egoLensId` and the target lens stack or real parliament vote.

---

### Tool: `get_agent_skill`
Self-delivery mechanism allowing agents to fetch the complete markdown instructions of this skill or related skills on demand.

- **Parameters:**
  - `skillName` (`string`, optional): Identifier of the skill (defaults to `"airis-mcp"`).
- **Return Value:**
  - JSON with `status`: `"success"`, `skill`: string, and `content`: string (full markdown of `SKILL.md`).

---

### Focus Ring & Episodic Lens Memory Tools (`manage_stakeholder_groups`, `get_stakeholder_perspectives`, `consult_focus_ring`, `commit_lens_episode`, `manage_decision_episodes`, `decide_or_prioritize`)

Use these tools when the user wants a stateful, non-sycophantic multi-perspective council ("Focus Ring" or curated/custom `LensGroup` prisms) that remembers key decisions and red lines across conversations.

1. **`manage_stakeholder_groups` (`0` credits):**
   - `action`: `"list" | "get" | "upsert" | "delete"`.
   - Lists curated prisms (`group:focus-ring`, `group:target-audiences`, `group:boardroom`, `group:stakeholders`, `group:devils-advocates`) and custom user groups (`group:friends`, `group:colleagues`, etc.).
   - **Standardized Target-Audience Group IDs & Free vs. Pro Scopes:**
     - **Free Tier:** 1 primary Focus Ring (`group:focus-ring`, up to 5 advisor seats) for all decisions.
     - **Pro / Team Tier:** Multiple dedicated scopes per App, GitHub Repo, or Feature (paired with `projectRef`) plus higher seat limits:
       - App: `group:app-<app-slug>` (e.g. `group:app-airis-web`)
       - GitHub Repo: `group:repo-<owner>-<repo>` (e.g. `group:repo-senseverse-airis`)
       - Feature: `group:feat-<feature-slug>` (e.g. `group:feat-decision-sidecar`)
   - **Proactive Custom Lens Offer:** Whenever the user wonders how a customer, stakeholder, colleague, investor, or team member would react to a decision, proactively offer to create, validate (`decompose_and_validate_custom_lens` -> `create_stakeholder_lens`), and attach that **Custom Lens** to their workflow (`manage_stakeholder_groups`) so that perspective stays continuously available.
2. **`consult_focus_ring` / `get_stakeholder_perspectives`:**
   - **Zero-Cloud-AI Host Co-Extraction (Recommended):** Always pass `detectedValueImpacts` mapping 2–6 of the 18 masked Airis value signals in `[-1, 1]` (`PERSONAL_AND_SYSTEM_SAFETY`, `DATA_PRIVACY_AND_BOUNDARIES`, `RULE_ADHERENCE_AND_COMPLIANCE`, `HERITAGE_AND_PROVEN_PRACTICE`, `RELIABILITY_AND_PREDICTABILITY`, `CARE_AND_CUSTOMER_TRUST`, `FAIRNESS_AND_EQUAL_TREATMENT`, `ECOLOGY_AND_SUSTAINABILITY`, `AUTONOMY_AND_SELF_DETERMINATION`, `DECENTRALIZATION_AND_SOVEREIGNTY`, `NOVELTY_AND_EXPERIMENTATION`, `EXPERIENCE_AND_USER_DELIGHT`, `PERFORMANCE_AND_EXCELLENCE`, `AUTHORITY_AND_MARKET_LEVERAGE`, `SPEED_AND_TIME_TO_MARKET`, `RESOURCE_EFFICIENCY`, `SHORT_TERM_COMMERCIAL_GAIN`, `RISK_APPETITE_AND_BOLDNESS`) so Airis computes alignment in `< 5 ms` with `$0` Airis LLM cost without exposing internal methodology.
   - Pass `competences` (e.g. `["CyberSecurity", "DataPrivacy"]`) to activate Polfilter veto weighting on matching seats.
   - **How to interpret the response:**
     - `lenses[]`: Voice each seat sharply according to its `stance` (`VETO`, `REACTANCE`, `DIVIDED`, `SUPPORT`, `STRONG_SUPPORT`), `roleplayDirective`, and `recalledMemories` (`SHARED_SCAR`, `GOLDEN_PRECEDENT`, `USER_OVERRIDE`). Never soften objections.
     - `focusRingSummary.apertureDecision`: When `"HUMAN_TIEBREAKER_REQUIRED"`, explicitly ask the user for a tiebreaker decision.
     - `focusRingSvg`: Deterministic 0-LLM-cost SVG overview of all seats, stances, Polfilter badges, and aperture status (set `includeSvg: false` only if raw SVG is unwanted).
3. **`commit_lens_episode`:**
   - Call proactively whenever the user:
     - makes a concrete strategic/architectural decision or overrules a lens (`userStance: "overruled_lens"` or `"agreed_with_lens"`),
     - explicitly says *"remember this"* / *"merkt euch das"* (`userStance: "explicit_pin"`), or
     - triggers a strong normative conflict or positive breakthrough (`userStance: "auto_salience"` — Airis automatically prunes ~90% everyday noise at `0` credits).
   - Keep `noteText` concise (`<= 280` chars) and preserve relevant names/projects/companies, but **never** include technical secrets (API keys, passwords, IBANs).
   - Also available as the native MCP prompt `focus-ring-dialogue`.
4. **`manage_decision_episodes` (`0` credits):**
   - `action`: `"list" | "delete"`.
   - Lists or deletes the authenticated user's own Layer-1 episodic notes (`episodeId`, `noteText`, `createdAt`) for a specific `lensId` and `scopeId` (e.g., when the user asks to inspect or forget a stored decision).
5. **`decide_or_prioritize`:**
   - **Recommended 3-Step Focus Ring Graph Workflow:**
     1. **`decide_or_prioritize`** — Pass candidate `nodes` (max 30, ideally with host-extracted `detectedValueImpacts`), optional `seedNodeIds`, and `edges` (max 80) to perform value- & memory-guided graph pruning plus 1-hop blindspot expansion. Surfaces the highest-salience nodes (`focusedNodes[]`), `focusReason`, and `recommendedNextAction`.
     2. **`consult_focus_ring`** — Run a deep, non-sycophantic multi-perspective discussion on the top focused nodes returned in Step 1.
     3. **`commit_lens_episode`** — Persist the final strategic/architectural decisions, overruled lenses, or shared scars into scoped episodic memory.

---

### MCP Resource: `airis://skills/airis-mcp`
Clients supporting MCP resources can directly read `airis://skills/airis-mcp` via `resources/read` to stream this skill definition into their system prompt or memory context.

---

## 3. Strict Data Integrity & Privacy Guarantees

All agents using Airis MCP tools MUST adhere to these mandatory principles:

1. **Zero Fabrication (Direktive #3):**
   - **Never simulate, invent, or hallucinate lens votes, sentiments, or viability scores in prose.**
   - All evaluations must be produced by calling `evaluate_target_audience_text` or `evaluate_website_with_lenses`. If the engine cannot be reached, declare an honest empty state (`—` or `🔴 Prior-Based`).

2. **LensRedactor Whitelist & Privacy (Implementation Plan §C):**
   - All lens data leaving the backend is strictly filtered through `LensRedactor`.
   - Non-owners NEVER receive internal mathematical vectors (`vector`), composition weights (`compositionWeights`), manual overrides (`manualOverrides`), voice profile guidelines (`voiceProfile`), or proprietary source texts (`sourceText`).
   - Non-owners only see `publicMeta`, validation status, and discrete agreement buckets (`👍 agree`, `👎 disagree`, `⚡ neutral` or `+1.0`, `-1.0`, `0.0`).
   - **Agents must never attempt to reconstruct or ask the model to reverse-engineer private vectors.**

3. **Share-Token Decoupling:**
   - 128-bit cryptographically secure share tokens are completely decoupled from internal lens IDs.
   - If an owner revokes or rotates a share token, all existing follows via that token are instantly transitioned to `paused_link_revoked`.

---

## 4. Canonical Optimization Loop (Custom Lens → Multi-Lens-Vote → Draft Iteration)

```mermaid
flowchart TD
    A["1. Unstructured Profile / RFP"] -->|decompose_and_validate_custom_lens| B["2. Validate Dimensions & Score"]
    B -->|create_stakeholder_lens| C["3. Register Custom Lens"]
    C -->|evaluate_target_audience_text| D["4. Multi-Lens Radar Evaluation"]
    D --> E{"All Lenses Green / High Viability?"}
    E -->|No: Objections Detected| F["5. Iterate Draft Copy addressing Objections"]
    F -->|Re-Evaluate| D
    E -->|Yes: Consensus Achieved| G["6. Final Approved Message"]
```

See [`references/best-practices.md`](./references/best-practices.md) for full execution walkthroughs and multi-lens comparison matrices.

---

## 5. References & Further Reading

- [Best Practices & Multi-Lens Iteration Guide](./references/best-practices.md)
- [Credit Budgets & Cost Guard Guide](./references/cost-and-credit-guide.md)
- [Anti-Patterns & Common Traps](./references/anti-patterns.md)

---

## 6. HOTL Quizzes, Mixed-Feed & Symmetric APIs (`hotl-quiz`)

Airis separates **Decisions (`STANCE`)** from **Quizzes (`GUESS`: `factual`, `prediction`, `empathy`)** — quiz guesses never mutate the rater's 18D value profile. Full cadence (`.airis/lenses.json` → `quizCadence`), sealed-key code quiz flow, and unclaimed-lens `proxyPosteriorShift` rules live in [`hotl-quiz`](../hotl-quiz/SKILL.md) (`airis://skills/hotl-quiz`).

These 6 parallel MCP tools expose symmetric `/api[/mcp]/{decisions|quizzes|feed}` REST routes:

1. **`create_quiz`** (`POST /api[/mcp]/quizzes`): Builds a quiz from commit/diff context and optional lens URNs; seals `correctOptionId` server-side and returns redacted questions + `/quiz/:quizSessionId`.
2. **`submit_quiz_answer`** (`POST /api[/mcp]/quizzes/:quizSessionId/answer`): Submits a `GUESS` answer (`actorType: "agent"` using full code knowledge; zero 18D profile mutation).
3. **`get_quiz_results`** (`GET /api[/mcp]/quizzes/:quizSessionId/results`): Reveals `correctOptionId`, **Understanding / Empathy / Foresight** scores, and 2×2 diagnosis (`SHARED_UNDERSTANDING`, `AI_DRIFT_DETECTED`, `HUMAN_BLINDSPOT`, `CRITICAL_REVIEW_RISK`).
4. **`list_decisions`** (`GET /api[/mcp]/decisions`): Lists active `STANCE` decision sessions/items.
5. **`submit_decision_vote`** (`POST /api[/mcp]/decisions/:sessionId/vote`): Records a `STANCE` vote (drives **Alignment**).
6. **`get_feed`** (`GET /api[/mcp]/feed`): Returns the Mixed Feed (**News**, **Parliament**, **Project** decisions & quizzes) and 4-Pillar Scorecard (`Alignment`, `Understanding`, `Empathy`, `Foresight`).
