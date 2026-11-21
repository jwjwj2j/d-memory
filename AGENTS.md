## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: root `GLOSSARY.md` + `docs/adr/`. See `docs/agents/domain.md`.

### Project memory

Building, packaging, versioning, retrieval/Prompt changes, or deleting build artifacts → read `docs/agents/project-memory.md` first. It carries the working build recipes, the error catalog (`out\probe`, `.tauri`, APK version label), and the artifact-verification rules. See `docs/agents/project-memory.md`.

### Error prompts (pre-flight)

Before any build, packaging, versioning or delete task → read `docs/agents/error-prompts.md` and apply its §0 pre-flight block as the first message. It carries the cross-project environment guardrails (probe race, read-only `CARGO_HOME`, PowerShell encoding, recycle bin, ACL, long paths) plus this repo's exact commands. External mirror: `jwjwj2j/deeperror`.

### Working constraints

Hard rules for every task in this repo:

1. **Deleting directories or clearing caches** → first list what will be removed, its size and impact, then wait for confirmation.
2. **Calling an artifact "latest"** → prove it from the package itself (`ProductVersion`, `versionName`/`versionCode`, embedded `tauri.conf.json`), not from the file name or a verbal claim.
3. **Starting a build** → use the recipes in `docs/agents/project-memory.md` §3 verbatim, including their environment variables.
4. **Meeting a build failure** → look up the error string in the §4 index before changing any configuration.
5. **Handing off an installer** → give absolute path, byte size, timestamp and version evidence.

