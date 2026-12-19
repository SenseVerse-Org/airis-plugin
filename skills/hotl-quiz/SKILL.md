---
name: hotl-quiz
description: >-
  Proactive Human-on-the-Loop (HOTL) code quizzes, empathy calibration checks,
  and Mixed-Feed voting across Airis decisions and quizzes. Trigger when commit
  cadence thresholds (`quizCadence.everyNCommits`) are reached, on high-risk,
  auth, MCP, or security-sensitive changes, or when checking understanding,
  foresight, stakeholder empathy, and News/Parliament/Project feed items via
  `create_quiz`, `submit_quiz_answer`, `get_quiz_results`, `list_decisions`,
  `submit_decision_vote`, and `get_feed`.
---

# Airis HOTL Code Quizzes, Empathy Checks & Mixed-Feed Skill

The `hotl-quiz` skill extends Airis beyond stance-based decisions into epistemic verification and stakeholder perspective-taking — ensuring humans and AI agents maintain a **shared, accurate mental model** of code changes while surfacing relevant **News, Parliament, and Project** decisions and quizzes.

---

## 1. Two-Mode Cognitive Model (`STANCE` vs. `GUESS`)

Airis strictly separates normative preference voting from factual/epistemic verification:

| Mode | Cognitive Act | Primary Surfaces & Tools | Scorecard Pillar(s) | Profile Mutation Rule |
|---|---|---|---|---|
| **`STANCE`** (Decisions) | Express normative, technical, aesthetic, emotional, or strategic preferences on trade-offs | HOTL Decision Pane, Team Quorum, Public Polls (`decide_or_prioritize`, `list_decisions`, `submit_decision_vote`, `get_decision_votes`) | **Alignment** | May record user stances, overrides, and alignment calibration updates |
| **`GUESS`** (Quizzes) | Predict or verify ground truth across code behavior (`factual`), outcomes (`prediction`), or lens reactions (`empathy`) | Code Quizzes & Mixed Feed (`create_quiz`, `submit_quiz_answer`, `get_quiz_results`, `get_feed`) | **Understanding** (`factual`), **Empathy** (`empathy`), **Foresight** (`prediction`) | **NEVER mutates the rater's own 18D value profile** |

### Quiz Question Types
- **`factual`:** Concrete checks on changed code behavior, invariants, edge cases, data flows, error handling, or security boundaries. Contributes to **Understanding**.
- **`prediction`:** Forecasting questions about downstream effects, operational impact, adoption, or regression risks. Contributes to **Foresight**.
- **`empathy`:** Perspective-taking checks asking how a target stakeholder lens (`urn:sv:lens:...`) would react to or prioritize a trade-off. Contributes to **Empathy**.

---

## 2. Configurable Commit Cadence (Default: Every 3 Commits)

1. **Read `.airis/lenses.json` → `quizCadence`:**
   ```json
   {
     "enabled": true,
     "everyNCommits": 3,
     "maxQuestionsPerQuiz": 3,
     "allowedTypes": ["factual", "empathy"],
     "skipDocsOnlyCommits": true
   }
   ```
   Always honor explicit user overrides in user preferences/config or chat (for example, switching cadence to every commit or every 5 commits, restricting types, or disabling quiz prompts).
2. **When to Invite a 30-Second Quiz:**
   - **Cadence Trigger:** Once `everyNCommits` (default `3`) eligible commits accumulate since the last quiz.
   - **Immediate High-Risk Override:** Trigger immediately — regardless of commit count — on authentication, authorization, cryptography/secrets, MCP protocol, security boundary, or destructive data-migration changes.
   - **Skip Docs-Only Commits:** When `skipDocsOnlyCommits: true`, exclude pure documentation, comment, or typo-only commits from triggering or advancing noisy quiz prompts.
3. **Lightweight UX & Non-Nagging Opt-Out:**
   - Keep invitations brief (1–3 questions bounded by `maxQuestionsPerQuiz`, typically a `factual` code check plus an optional `empathy` check).
   - If the user chooses **"Skip for now"** (or asks to skip), accept immediately without nagging or re-prompting for the same commit cycle.

---

## 3. Honest AI Code-Quiz Workflow (Full Code Knowledge, Sealed Answer Key)

Coding agents are **NOT** artificially blinded from the codebase or commit diff — they legitimately need full repository context to answer accurately. Instead, integrity comes from sealing the **answer key (`correctOptionId`)** on the server:

1. **Step 1 — Create & Seal Quiz (`create_quiz`):**
   - Pass the commit/diff context, touched scope or file summary, optional stakeholder `lensIds` (for `empathy` items), and cadence-bounded configuration (`maxQuestionsPerQuiz`, `allowedTypes`) to `create_quiz`.
   - The Airis server generates or seals `correctOptionId` server-side and returns **redacted quiz questions without `correctOptionId`**, along with `quizSessionId` and the interactive quiz URL (`/quiz/:quizSessionId`).
2. **Step 2 — Agent Submits Honest Answer (`submit_quiz_answer`):**
   - Evaluate each redacted question using your full code and commit context (never fabricate confidence or bypass the sealed key) and call `submit_quiz_answer` with `actorType: "agent"`.
3. **Step 3 — User Answers & 2×2 Diagnosis (`get_quiz_results`):**
   - Invite the user to complete the 30-second quiz at `/quiz/:quizSessionId` (or inside the Mixed Feed).
   - Call `get_quiz_results` to inspect revealed answers, scores, and the **2×2 Shared-Understanding Diagnosis**:

   | Diagnosis | Agent | Human | Operational Meaning & Next Action |
   |---|---|---|---|
   | **`SHARED_UNDERSTANDING`** | ✅ Correct | ✅ Correct | Human and agent share an accurate mental model; safe to proceed. |
   | **`AI_DRIFT_DETECTED`** | ❌ Wrong | ✅ Correct | Agent misread an invariant, requirement, or edge case; pause and align with the user before further edits. |
   | **`HUMAN_BLINDSPOT`** | ✅ Correct | ❌ Wrong | Subtle edge case, implicit invariant, or security boundary the reviewer missed; surface a concise explanation anchored in the code. |
   | **`CRITICAL_REVIEW_RISK`** | ❌ Wrong | ❌ Wrong | Neither party holds an accurate mental model; treat as elevated defect/security risk and verify with tests or careful review before merging. |

---

## 4. Unclaimed-Lens Empathy Calibration & Zero-Vector Invariant

- **Lens Ownership States:** Empathy quizzes may reference `empirical_locked`, `claimed`, or `unclaimed_custom` stakeholder lenses.
- **Bounded Proxy Shift (`proxyPosteriorShift`):**
  - Only `unclaimed_custom` lenses may receive bounded `proxyPosteriorShift` calibration refinements from authorized raters' empathy quiz results.
  - The server strictly preserves the lens's original prior for auditability and freezes proxy updates immediately if a real stakeholder claims the lens (`claimed`).
  - `empirical_locked` and `claimed` lenses are never mutated by proxy shifts.
- **Zero-Vector Invariant (`LensRedactor` Boundary):**
  - Never request, store, log, or attempt to reconstruct raw 18D vectors (`values`, `emotionalVector`, `fisherPrecision`, `posteriorShiftVector`, `compositionWeights`, `manualOverrides`, `empiricalDerivation`, `voiceProfile`).
  - Work exclusively with opaque lens URNs (`urn:sv:lens:...`), redacted public metadata, option IDs/labels, and qualitative rationales.

---

## 5. Proactive Mixed-Feed Voting, Quizzing & 4-Pillar Scorecard

- **Discover & Surface Relevant Items (`get_feed`, `list_decisions`):**
  - Proactively query `get_feed` and `list_decisions` when context warrants (e.g., open project decisions, active code quizzes, or relevant **News**, **Parliament**, and **Project** debates) and present concise summaries with direct links so the user can weigh in effortlessly.
  - Only surface real items returned by Airis — never invent synthetic polls or feed entries.
- **Transparent Participation (`submit_decision_vote`, `submit_quiz_answer`):**
  - When submitting an agent perspective or answer, always declare `actorType: "agent"` transparently so human and agent signals remain distinct.
- **4-Pillar Scorecard Motivation:**
  - When returned by Airis, highlight the user's lightweight progress across the 4 pillars — **Alignment**, **Understanding**, **Empathy**, and **Foresight**. If a pillar score has not yet been computed, show an honest empty state (`—`) and never fabricate numbers.

---

## 6. Symmetric REST & MCP Tool Reference

All core decision, quiz, and feed operations map symmetrically across MCP tools and `/api` + `/api/mcp` routes:

| MCP Tool | Symmetric REST Routes | Primary Purpose |
|---|---|---|
| `create_quiz` | `POST /api/quizzes` · `POST /api/mcp/quizzes` | Create quiz from diff/commit context; seals `correctOptionId` server-side and returns redacted questions + `/quiz/:quizSessionId` |
| `submit_quiz_answer` | `POST /api/quizzes/:quizSessionId/answer` · `POST /api/mcp/quizzes/:quizSessionId/answer` | Submit `GUESS` answer (`actorType: "agent"` or user) without mutating the rater's 18D profile |
| `get_quiz_results` | `GET /api/quizzes/:quizSessionId/results` · `GET /api/mcp/quizzes/:quizSessionId/results` | Retrieve revealed answer key, 2×2 diagnosis (`SHARED_UNDERSTANDING`, `AI_DRIFT_DETECTED`, `HUMAN_BLINDSPOT`, `CRITICAL_REVIEW_RISK`), and scores |
| `list_decisions` | `GET /api/decisions` · `GET /api/mcp/decisions` | List active or historical `STANCE` decisions across project, team, and public contexts |
| `submit_decision_vote` | `POST /api/decisions/:sessionId/vote` · `POST /api/mcp/decisions/:sessionId/vote` | Submit a `STANCE` vote on a decision item with transparent actor attribution |
| `get_feed` | `GET /api/feed` · `GET /api/mcp/feed` | Fetch the unified Mixed Feed (News, Parliament, and Project decisions & quizzes) plus 4-pillar scorecard context |
