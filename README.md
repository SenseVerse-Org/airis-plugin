# Airis MCP Plugin

Extract and visualize interactive **Decision Points** in any conversation with trade-offs or choices — providing a fast graphical voting UI (`ui://airis/decision-pane` MCP Apps, Antigravity Sidecar, and universal web fallback `decisionUrl`) with multi-stakeholder lens perspectives.

## Remote MCP Endpoint

- **Streamable HTTP:** `https://airislens.com/mcp`
- **Landing & Direct Zip:** `https://airislens.com/plugins/airis`

## Quick Install

- **Antigravity:**
  ```bash
  agy plugin install https://github.com/SenseVerse-Git/airis-plugin
  ```
- **Claude Code:**
  ```bash
  claude plugin marketplace add https://github.com/SenseVerse-Git/airis-plugin
  ```
- **Cursor / Windsurf / Gemini CLI:** Add `https://airislens.com/mcp` in your `mcp.json` (see `mcp_config.json`).
