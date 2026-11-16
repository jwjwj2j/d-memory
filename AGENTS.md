## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.

### Project memory

Building, packaging, versioning, retrieval/Prompt changes, or deleting build artifacts → read `docs/agents/project-memory.md` first. It carries the working build recipes, the error catalog (`out\probe`, `.tauri`, APK version label), and the artifact-verification rules. See `docs/agents/project-memory.md`.
