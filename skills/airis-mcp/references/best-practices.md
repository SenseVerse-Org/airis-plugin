# Airis MCP Best Practices & Multi-Lens Iteration Guide

This guide describes proven workflows for combining Airis MCP tools to achieve consensus across divergent stakeholder perspectives.

---

## 1. Core Workflow: Custom Lens → Multi-Lens Vote → Draft Iteration

When drafting high-stakes messaging (B2B sales pitches, fundraising memos, public statements, regulatory disclosures), follow this 4-step loop:

```
[ Unstructured Persona / Spec ]
            │
            ▼ (Step 1)
   decompose_and_validate_custom_lens
            │
            ▼ (Step 2)
        create_stakeholder_lens
            │
            ▼ (Step 3)
   evaluate_target_audience_text ───► Multi-Lens Comparison
            │
       [Objections?]
        ├── Yes ──► (Step 4) Iterate copy addressing specific points ──┐
        └── No  ──► Final High-Resonance Copy                          │
            ▲                                                          │
            └──────────────────────────────────────────────────────────┘
```

### Step 1: Decompose Arbitrary Unstructured Profiles
Do not manually guess 18-dimensional Schwartz value vectors or psychometric sliders. Instead, feed the raw stakeholder source material (job specification, interview transcript, ICP profile) into:

```json
// Tool: decompose_and_validate_custom_lens
{
  "text": "The Chief Information Security Officer (CISO) is accountable for regulatory compliance (NIS2, ISO 27001), zero data leakage, and supplier risk audits. Highly skeptical of cloud AI tools that claim automatic access to codebases without on-premise governance guarantees.",
  "title": "Enterprise CISO"
}
```

The tool extracts orthogonal dimensions (Demographic, Professional, Value-Based, Psychological, Situational, Political, Experiential, Sociocultural) and validates them mathematically against empirical survey baselines, returning a traffic-light status (`green` / `yellow` / `red`).

### Step 2: Register & Persist the Custom Lens
Once the validity index is satisfactory (`>= 70`, status `green` or `yellow`), register the lens:

```json
// Tool: create_stakeholder_lens
{
  "name": "Enterprise CISO",
  "role": "Chief Information Security Officer",
  "fundamentalStance": "Strict auditability, data privacy, and zero tolerance for unverified third-party LLM data ingestion.",
  "dimensions": ["Professional", "Value-Based", "Psychological", "Situational"],
  "riskAppetite": -0.85,
  "backlashSens": 0.90
}
```

The server returns the created lens with a unique ID (e.g. `urn:sv:lens:custom:enterprise-ciso`).

### Step 3: Multi-Lens Vote & Comparison
Evaluate your communication draft against multiple distinct stakeholder groups simultaneously:
- Your newly created custom lens (`urn:sv:lens:custom:enterprise-ciso`)
- Baseline lenses (e.g. `corporate-pr-chief`, `pr-agency-owner`)
- Followed third-party lenses (if subscribed via `follow_stakeholder_lens`)

```json
// Tool: evaluate_target_audience_text
{
  "text": "Introducing Our AI Assistant: It connects directly to your company database and analyzes all internal emails in real-time to generate automated executive summaries.",
  "type": "feature_pitch",
  "targetAudiences": [
    "urn:sv:lens:custom:enterprise-ciso",
    "corporate-pr-chief",
    "pr-agency-owner"
  ]
}
```

### Step 4: Multi-Lens Comparison Table & Iteration
Analyze the output to construct a Multi-Lens Comparison Table:

| Stakeholder Lens | Stance Bucket | Sentiment | Viability | Primary Objection / Critical Trigger |
|---|---|---|---|---|
| **Enterprise CISO** | 👎 Disagree (`-1.0`) | Highly Critical | 22/100 | *"Unconstrained access to internal emails without role-based access control (RBAC) violates GDPR & ISO 27001."* |
| **Corporate PR Chief** | ⚡ Neutral (`0.0`) | Skeptical | 48/100 | *"Risk of employee backlash and surveillance stigma if rolled out without explicit opt-in policy."* |
| **PR Agency Owner** | 👍 Agree (`+1.0`) | Positive | 76/100 | *"Strong time-saving narrative for C-suite reporting workflows."* |

#### Addressing Objections in Draft Iteration:
Refine the copy to resolve the CISO and PR Chief objections:
- Add explicit on-prem encryption, audit logging, and RBAC guarantees.
- Emphasize employee privacy and opt-in transparency.
- Re-run `evaluate_target_audience_text`.
- Repeat until all stakeholders reflect positive or neutral stance buckets.

---

## 2. Multi-Lens Comparison without Leaking Internal Vectors

When comparing stakeholder perspectives:
1. **Never speculate on internal mathematical values:** The backend redacts all 18D Schwartz vectors and composition weights for non-owners.
2. **Focus on qualitative rationale & discrete stance buckets:** The discrete buckets (`👍` agree, `👎` disagree, `⚡` neutral) provide clear, defensible stakeholder signals without risking vector inversion attacks.
3. **Use the Canvas Deeplink:** Provide the returned Canvas link so human decision-makers can explore the interactive stance radar and visual SVG card directly.
