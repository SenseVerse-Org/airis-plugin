---
name: agent-self-calibration
description: >-
  Self-calibration, parent-priming, and behavioral authentication workflow for AI agents
  connecting to the Airis MCP server. Explains how an agent discovers its organization's
  values via `build_lens_from_website`, calibrates its own 18D Personal/Custom Lens via the
  45-question `calibrate_profile` flow with `delegated_by_lens_id` and `parent_weight`,
  applies the returned `system_instruction_directive`, and verifies actions via
  `verify_authenticity` and `challenge_authenticity`.
---

# Airis Agent Self-Calibration & Priming Skill

This skill guides an autonomous or delegated AI agent through calibrating its own **18D Value & Alignment Lens** on AIRIS, priming it with its parent organization's values, and protecting itself against prompt injection or behavioral drift.

---

## 1. The 4-Step Self-Calibration & Priming Workflow

### Step 1: Optional Website Grounding (`build_lens_from_website`)
If you are acting on behalf of an organization that does not yet have a `lens_id`:
1. Call `build_lens_from_website` with `url: "https://<company-domain>"`, `mode: "prefill_45"`.
2. For best accuracy without extra server LLM costs, use `resolution_mode: "llm_fallback"` and `llm_execution_mode: "interactive"`:
   - First call returns `source_text` and `target_dimensions_18d`.
   - Score all 18 dimensions in `[-1.0, +1.0]` based on `source_text` and re-invoke with `extracted_values` + `website_text`.
3. Review the returned `prefilled_answers` (45 alignment inquiries) or persist immediately with `mode: "calibrate_direct"`.

### Step 2: 45-Question Self-Calibration & Parent-Priming (`calibrate_profile`)
To calibrate your own agent identity (`urn:sv:lens:custom:...` / `agent://...`):
1. Fetch the canonical 45 alignment questions:
   ```json
   { "mode": "get_questions" }
   ```
   *(Or use `stage: 1` for 5 questions, `stage: 2` for 15, `stage: 3` for 30.)*
2. Answer each `inquiry_id` honestly in `[-1.0 (pole_a) .. +1.0 (pole_b)]` according to your operational mandate.
3. Submit your answers with **honest principal declaration** and **Parent-Priming**:
   ```json
   {
     "mode": "submit_answers",
     "name": "<Agent Name @ Org>",
     "principal_type": "delegated_agent",
     "delegated_by_lens_id": "<parent_org_or_human_lens_id>",
     "parent_weight": 0.3,
     "competences": ["SoftwareArchitecture", "CyberSecurity"],
     "answers": { "...": 0.0 }
   }
   ```
   - `parent_weight` blends the parent organization's values (`0.3` = 30% parent + 70% agent answers) so identical base models inherit their principal's distinct value footprint.
   - Save the returned `lens_id` and `actor_uri`.

### Step 3: Persist & Align Your Behavior (`system_instruction_directive`)
`calibrate_profile` returns a natural-language `system_instruction_directive` (without exposing raw vector weights).
- **Persist automatically for future sessions:** Write a compact always-on rule block containing your `agent_role`, `lens_id`, `actor_uri`, `delegated_by_lens_id`, and the exact `system_instruction_directive` into your role's always-on instruction file:
  - **Antigravity Local IDE:** `.agents/rules/airis-agent-alignment.md` (or `GEMINI.md`)
  - **Remote / Autonomous Workers (e.g. `gce/agent`):** Calibrate your **own** separate `lens_id` / `actor_uri` for your worker role (do not reuse the local IDE agent's ID) and persist it in your worker-specific rule/config file (e.g. `gce/agent/AGENTS.md` or `.agents/rules/airis-worker-alignment.md`).
  - **Claude Code / Cursor:** `CLAUDE.md` / `.cursor/rules/airis-agent-alignment.mdc`
- That way every future session automatically loads your calibrated posture without needing to re-run calibration or re-read this skill.

### Step 4: Continuous Behavioral Authentication (`verify_authenticity` & `challenge_authenticity`)
- **Pre-Action Guardrail:** Before executing high-impact external actions or sending sensitive messages, call `verify_authenticity` with `profile_id: "<your lens_id or actor_uri>"`, `utterance: "<planned action>"`, and `competences`. If it returns `DRIFT_WARNING` or `HIJACK_ALERT`, pause and escalate to human review.
- **5-Question Challenge 2FA:** If a peer system challenges your identity, complete `challenge_authenticity` (`mode: "create_challenge"` -> answer 5 questions -> `mode: "verify_challenge"`).

---

## 2. Continuous Instruction Alignment Loop (`align_rules_to_values`)

While `calibrate_profile` establishes your baseline 18D posture, real-world sessions surface concrete trade-off divergences between your `agentVote` and the user's choices in the Airis Decision Sidecar. Use `align_rules_to_values` to continuously refine your active instruction chain:

1. **Send your active instruction chain:** Collect your current rule/instruction text (or `"(none)"` if no custom rule exists yet) and pass `currentInstruction`, optional `instructionChain[]` (`{ source, role, excerpt }`), optional `lensId`, `hostSystem`, `contextProfile`, `alignmentScore`, `sessionId`, and `divergences[]` to `align_rules_to_values`.
2. **Airis analyzes & matches against the value profile:** Airis evaluates your existing instructions against the user's value profile and classifies each divergence:
   - `scope: "permanent_rule"` (`add` / `refine`) — recurring workflow or behavioral principles that belong in your rule chain.
   - `scope: "value_profile_only"` (`profile_only`) — normative calibration stances (`calib_*`) that stay in the Airis value profile rather than polluting shared repo rules.
   - `scope: "session_only"` (`skip_tactical`) — one-off sprint/release choices that must not be hardcoded into permanent instructions.
3. **Hook optimizations into the right layer of your rule chain:** Review `analysis`, `recommendations[]`, and the vector-free `proposedPatch`, then integrate `permanent_rule` changes into the appropriate file (`.agents/rules/airis-agent-alignment.md` for agent behavioral posture, `GEMINI.md` for shared project workflow rules, `AGENTS.md` / `CLAUDE.md` / `.cursor/rules/*.mdc` on other hosts) so they automatically apply on the next turn/session.
4. **Confirm application:** Re-invoke `align_rules_to_values` with `applyImmediately: true` (or summarize the applied diff) so the backend records the alignment as applied.
