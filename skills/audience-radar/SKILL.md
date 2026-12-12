---
name: audience-radar
description: >-
  Evaluate outreach texts, cold emails, PR copy, pitches, and communications against stakeholder and target audience lenses.
  Detects normative dilemmas, emotional triggers, crisis risks, and generates interactive stance poll inquiries.
  Trigger whenever the user drafts, optimizes, or reviews communication texts, emails, press releases, or asks about target audience resonance.
---

# Airis Audience Radar & Stance Poll Skill

This skill allows the agent to evaluate communication and messaging drafts against Airis stakeholder lenses and provide interactive stance polls.

## Mandatory Execution Rules

1. **Always Call the MCP Tool First:**
   - Call the canonical `evaluate_against_stakeholders` tool (or legacy alias `evaluate_target_audience_text` via `airis-agent-remote` MCP / `AirisMcpServer.executeTool`).
   - Parameters for `evaluate_against_stakeholders`:
     - `text`: The user's draft, pitch, or email copy (or `url` / `imageUrl` / `packages`).
     - `lenses`: **MUST be forwarded** when mentioned by the user (e.g. `lenses: ["corporate_communications", "agency_creative"]`). If none specified, pass `[]` to auto-derive.
     - `options`: `{ pipelineMode: "fast_precheck" | "two_stage" | "full_llm", contentType: "cold_outreach_email" | "feature_pitch" | "pr_statement" | "website_copy" | "landingpage_xray", sectionFocus?: string, instanceStates?: object }`.
   - **DO NOT simulate, hallucinate or invent scores in raw text!** The evaluation MUST be calculated by the engine so that real `Topic`, `Resonance`, and `Inquiry` resources are saved to the graph.

2. **Render Visual SVG Artifact:**
   - Save the SVG card returned in `svgVisualPillUrlOrMarkup` as an artifact or write it to `<appDataDir>/brain/<conversation-id>/audience_radar.svg`.
   - Embed the SVG directly in the chat response using standard image markdown:
     ```markdown
     ![Audience Resonance Radar](file:///home/vscode/.gemini/antigravity/brain/<conversation-id>/audience_radar.svg)
     ```

3. **Provide Canonical Canvas Deeplink:**
   - Present the returned `markdownDeeplink` AND the raw copyable URL in backticks:
     ```markdown
     [👉 Open in Airis Canvas: Audience Resonance & Alignment](<topicUrl>)
     URL: `<topicUrl>`
     ```
   - **NEVER** link to static files like `chat_preview.html`. The link points dynamically to `https://dev.local/topic/<analysisId>` (local dev) or `https://airis.news/topic/<analysisId>` / `https://airislens.com/topic/<analysisId>` (production).

4. **Display Stakeholder Objections & Recommendations:**
   - Summarize the evaluated lenses, sentiments, and objections concisely based on the actual tool output.

5. **Offer Zero-Cost Diagnostics:**
   - Inform the user that deep linguistic and emotional triggers can be audited using `debug_text_spans_and_triggers` with `analysisId`.

6. **Custom Lens Composition:**
   - When the user asks to evaluate a custom persona, ICP, or niche stakeholder, first compose and validate the lens using `decompose_and_validate_custom_lens` and register it with `create_stakeholder_lens`.
   - Forward the generated custom lens ID/URN (e.g. `urn:sv:lens:custom:...`) in `targetAudiences` to `evaluate_target_audience_text`.
   - The engine automatically combines standard baseline lenses and custom lenses in the same dual-pipeline run.

7. **Followed Lenses Integration:**
   - If the user has subscribed to external or team lenses via `follow_stakeholder_lens` (or lists them via `list_followed_lenses`), those lens URNs can be directly included in `targetAudiences`.
   - Subscribed lenses are evaluated with the user's daily follow entitlement. If a followed lens subscription is paused (`paused_insufficient_credits` or `paused_link_revoked`), notify the user without inventing responses.

8. **Multi-Lens Comparison without Internal Vectors (Privacy & Integrity):**
   - When presenting a comparison table across multiple lenses (e.g. comparing C-Level vs. Developer vs. Compliance):
     - Display ONLY: Stakeholder Role, Stance Bucket (`agree` / `disagree` / `neutral` or `👍` / `👎` / `⚡`), Sentiment (`positive` / `skeptical` / `critical`), Viability Score, and concrete Objections.
     - **NEVER attempt to extract, disclose, or speculate on internal mathematical vectors, coordinates, or composition weights** of private or followed lenses.
     - All private lens internals are redacted by `LensRedactor` at the engine boundary. Respect this boundary and rely strictly on the qualitative rationale and discrete agreement buckets.


