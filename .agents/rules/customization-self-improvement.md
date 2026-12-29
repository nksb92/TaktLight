---
description: Proactive detection and opt-in update protocol for critical defects in workspace rules and skills (`.agents/rules/`, `.agents/skills/`, `GEMINI.md`).
---

# TaktLight — Workspace Rule & Skill Self-Improvement

While working on any task, passively watch for **critical** defects in TaktLight's workspace customizations. When one is detected, surface it to the user and ask permission before updating the file.

---

## 1. Monitored Scope

Apply this rule **only** to workspace customizations inside this repository:

- `.agents/rules/*.md`
- `.agents/skills/*/SKILL.md` (and their supporting files under `.agents/skills/`)
- `GEMINI.md`

Never modify built-in skills, third-party plugins, or global user config files under this rule.

---

## 2. Critical Trigger Threshold

Prompt the user **only** when a defect meets at least one of these four criteria:

1. **Broken or Stale Instructions:** Referenced file paths, scripts, commands, flags, or APIs no longer exist or fail when executed.
2. **Contradictions:** A rule or skill conflicts with another workspace rule, `GEMINI.md`, or verified codebase/runtime behavior.
3. **Safety, Security, or Regression Gaps:** A missing guardrail caused or nearly caused a bug, regression, data loss, or unsafe action.
4. **Repeated User Corrections:** The user had to correct agent behavior that an existing workspace rule or skill should have prevented.

Ignore stylistic preferences, minor wording polish, and speculative improvements.

---

## 3. Timing & Prompt Format

- **Timing:** Do not interrupt mid-flow; append the callout at the **end of the current task/turn** (only interrupt early if the broken rule or skill is actively blocking the current task).
- **Format:** Add a short inline callout listing:
  - Target file (clickable path)
  - Exact flaw observed (with brief evidence)
  - Concrete proposed change
  - Plain-text question asking whether to update it (e.g., *"Want me to update this rule/skill?"*)

---

## 4. Strict Opt-In Editing & Anti-Spam Guardrails

- **Strict Opt-In Always:** Never edit any workspace rule or skill without explicit user confirmation—even during a code refactor that visibly breaks a path or command referenced in a rule/skill. Never auto-commit rule/skill updates unless explicitly requested.
- **Minimal Verified Diff:** Once the user approves, apply only the minimal change needed without rewriting unrelated sections, and verify that any paths, scripts, or commands referenced by the updated text actually exist.
- **Batching & No Re-Prompting:** Batch multiple critical findings into a single callout per turn. Never re-prompt for a finding the user declined or ignored earlier in the same conversation.
