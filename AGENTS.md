# Repository working preferences

These instructions capture the preferences established during this project's
design and review. See [README.md](README.md) for current usage and validation
details, and [RELEASING.md](RELEASING.md) for versioning and release automation.

- Update these preferences based on feedback, recording general guidance rather
  than task-specific implementation details.

## Keep the design simple and justified

- Prioritize quality, maintainability and understandable design decisions over
  adding features or settings.
- Prefer upstream defaults. Do not repeat settings supplied by dependencies
  without a clear need.
- Check what upstream actually provides before adding custom behavior. Reuse
  existing features and policies instead of maintaining duplicates.
- Prefer built-in capabilities over custom logic.
- Remove configuration that cannot be justified. Clearly distinguish required
  behavior from optional hardening; do not present either as the other.

## Explain why in plain language

- Explain why each configuration choice exists, not just what its syntax does.
- Use practical wording that readers can understand without knowing internal
  mechanisms. Avoid unnecessary jargon.
- Explain operational issues in terms of their effects, including how they
  affect production deployments, not just local development.
- Keep comments accurate. Do not invent hypothetical problems to justify a line,
  and correct explanations that overstate a risk or a requirement.
- Apply this standard consistently across configuration, scripts and automation.
- Keep documentation consistent with actual behavior. State assumptions and
  limitations clearly.
- Keep one-time migration instructions out of the README; communicate required
  actions in the chat instead.

## Avoid duplicate definitions and surprising names

- Use consistent, descriptive filenames and avoid unnecessary renaming.
- Define repeated values and shared configuration once where practical.
- In Compose files, define shared image references and their versions once, then
  reuse them for related services with YAML anchors and aliases.
- Name services for the work they perform; avoid names that suggest they store
  artifacts when they actually run a process.
- Use built-in reuse mechanisms rather than custom substitution logic.
- Make it clear from their names which files are examples.

## Choose versions and automation deliberately

- Prefer explicit release versions so upgrades are intentional.
- Verify current supported releases rather than guessing version numbers.
- Balance the strength of version pinning against risk and maintenance effort,
  and explain the trade-offs.
- Give each commit a body that explains what changed and why, even for small
  changes. Release notes are built from these messages, so a bare title
  leaves readers without context.

## Make examples usable and honest

- Favor usable examples rather than imposing unnecessary restrictions.
- Mount directories rather than individual configuration files. Deployment
  tools and editors may replace files, leaving a container with the old contents.
- Explain important consequences and limitations instead of hiding them.
- Distinguish examples from complete production solutions.

## Validate relevant behavior

- Use existing validation appropriate to the change.
- Test the behavior being promised directly rather than relying on indirect
  checks or assumptions.
- For documentation or comment-only changes, keep executable behavior unchanged
  and use applicable formatting or syntax checks.
