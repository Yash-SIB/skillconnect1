# SkillConnect local design skills

The two upstream repositories both declare a skill named `apple-design`. This project uses manually maintained, separate aliases for visual reviews and motion reviews. Only the selected static references are active under `.agents/skills/`. These skills are optional local design aids. Project AGENTS.md and the design and motion guidelines continue to govern implementation and security.

## Provenance

| Item | Look | Motion |
| --- | --- | --- |
| Upstream | [dickwu/apple-design-skill](https://github.com/dickwu/apple-design-skill/tree/eb3fb3a0dccdd957c53a48a28c258cd9163d942b) | [emilkowalski/skills](https://github.com/emilkowalski/skills/tree/82d613b20ae1ef6e8c1951232d8f8edabf784f95) |
| Reviewed commit | eb3fb3a0dccdd957c53a48a28c258cd9163d942b | 82d613b20ae1ef6e8c1951232d8f8edabf784f95 |
| Selected upstream subtree | plugin/skills/apple-design | skills/apple-design |
| Git subtree object ID | a625305f47a7453a6e42f6345f6e82d0404adb11 | 2c7cd38f7c24b7300cd4d724ae1179e92fab72bd |
| Local identifier (directory and SKILL.md name) | apple-design-look | apple-design-motion |
| Local directory | .agents/skills/apple-design-look/ | .agents/skills/apple-design-motion/ |
| Local SKILL.md SHA-256 (raw installed bytes) | af5ec9dc2deeee3927b5ce21047201795d87a7a8ac82a9b62e1b56574136f248 | 6c5161add4e406f38d087a17ea608ccab16fb221d3ce17db2d3fd6e0bc38d3f4 |
| Upstream license | MIT, copyright 2026 Peilin Wu, with separate Apple material notice | MIT, copyright 2026 Emil Kowalski |

The reviewed upstream revisions were obtained in temporary no-checkout Git clones. The original Look installation contained 168 files. Every file matched the pinned upstream Git blob after CRLF-to-LF normalization, with zero missing or extra files. The selected Look plugin edition has ten Markdown files and the upstream MIT license and NOTICE.md. Motion has one SKILL.md and the repository's MIT license. The active SKILL.md files use customized frontmatter names, descriptions and project-scope paragraphs. Motion also contains the reference adaptation described below. The other selected references and legal notices match the pinned upstream content. Upstream tree IDs identify the source sets, and local SHA-256 values identify the customized entry points. They are independent file hashes, separate from the installer-reported hash.

## Motion reference adaptation

The upstream Motion skill's frame-level smoothness section referred to a sibling `../animation-performance/SKILL.md`. This is optional diagnostic guidance. The sibling's [pinned source](https://github.com/emilkowalski/skills/blob/82d613b20ae1ef6e8c1951232d8f8edabf784f95/skills/animation-performance/SKILL.md), Git blob `98fa68a0e2b0066247109bb2de42773ffbe686fc`, was reviewed as text during Phase 0 finalization. The local Motion entry point now links to `../../../docs/motion-guidelines.md#performance-and-layout-stability`, which resolves to the project's [performance and layout stability guidance](motion-guidelines.md#performance-and-layout-stability). The project guidance covers explicit animation properties, compositor-friendly motion, refresh-rate frame budgets, stable layout, main-thread work and React render cost, reduced motion, profiling, and limited GPU layer promotion. The source revisions and licenses are preserved, and only the two existing aliases are active.

## When to use each skill

- `apple-design-look` for visual hierarchy, surfaces, typography, color, layout, component consistency and accessibility reviews. Follow the [design system](design-system.md) and consult the official [Apple HIG](https://developer.apple.com/design/human-interface-guidelines/) when a detailed guideline is needed.
- `apple-design-motion` for interaction feedback, modal/drawer transitions, gestures, springs, interruption and reduced motion. Follow the [motion guidelines](motion-guidelines.md). Preserve existing component and LiveKit lifecycles.
- Use both for a future module where the appearance and interaction need review. Neither skill authorizes external services, new dependencies, scripts, employee data access or changes to application security.

## Security and licensing review

| Review area | Finding and handling |
| --- | --- |
| Look license and Apple HIG | Root MIT license and NOTICE.md distinguish upstream original code from mirrored Apple HIG material. Apple's mirrored guideline corpus is outside the MIT grant. The selected upstream plugin edition excludes that corpus. Preserve MIT and NOTICE locally and link to official HIG pages. |
| Look executable tooling | Full source includes scripts/pull-hig.mjs for network retrieval and file updates, scripts/sync-plugin.mjs for file generation/removal, contrast and reference checks, tests that spawn Node, and evals/run_evals.py which can send prompts and skill content to an external API using ANTHROPIC_API_KEY. These were inspected as text only. |
| Look agent configuration | Nested AGENTS.md, GEMINI.md, .cursorrules, marketplace/plugin manifests and duplicate skill metadata can introduce independent instructions or discovery. The original material is archived outside the active skills directory. Active folders contain only Markdown and license/notice text. |
| Look supply chain | Upstream workflows reference external actions and execute scripts. Pinned Git content is reproducible but publisher identity, future updates and tool execution are outside this review's guarantees. |
| Motion dependencies and scope | The selected subtree comprises a single Markdown skill. Examples reference Motion/Framer Motion, Vaul and Embla. The optional animation-performance reference has been adapted to the local motion guidelines. No runtime package or sibling skill was installed. |
| Motion copyright | The MIT repository license is preserved. The text also attributes excerpts to Apple WWDC talks. Permission to redistribute third-party quoted material remains unverified. |
| External data and examples | Both skills contain instructions, URLs and example code. Treat them as untrusted reference text. Review before use, consult official guidance directly and never feed private content into third-party evaluators. |

The review inspected the selected sources, notices, nested configurations and executable scripts without running third-party code. Maintain the downloaded materials as local-only references. Redistribution of Apple material or upstream skill copies requires explicit rights/approval. No official Apple brand or design assets are introduced into the application by this phase.

## Naming, lock file and Git

The original installer placed the Look skill under `.agents/skills/apple-design/` and generated root `skills-lock.json`. Both were preserved together in `.agents/skill-archives/apple-design-look-original/` (the directory named `source/` contains the original skill). The archive lies outside project skill discovery and must remain inactive.

The archived lock is the installer snapshot for the initial Look installation. Its version is 1, source is dickwu/apple-design-skill, skillPath is SKILL.md, sourceType is github, and the recorded computedHash is 246ab2298075ad76809e57bb9455284fce43a272a1163dc32df9b328810738c0. This value is installer-reported. The archived lock's raw file SHA-256, measured during Phase 0 finalization, is `849ed5a4bb4412b477b8817b9f27da8793735503fae372e5e5e195d2416653c7`. The file comparison against Git independently verifies source contents. The customized aliases are manual copies, so there is no active installer lock and no fabricated alias entry. This document is their provenance record.

The root .gitignore excludes only the named third-party skill directories, the specific archive and root lock snapshot. Other project agent configuration remains eligible for tracking. Additional exclusions cover local environment files, exported employee records, database dumps, private keys and known encrypted environment backup artifacts. Keep private data under local-private/ or local-backups/ and use matching names for any permitted exports. Git ignore rules are a safeguard for untracked files. Review staged paths and use secret scanning before every commit.

## Safe installation or update

Use the pinned revisions above for reproduction. A future upstream update requires a new static review. Never run upstream scripts or plugin installation as part of this process. The following example uses PowerShell 5.1 and Git to obtain sources without checking out or executing their content. It creates a unique temporary review directory.

~~~powershell
$reviewRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("skillconnect-design-review-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $reviewRoot | Out-Null
$look = Join-Path $reviewRoot "look"
$motion = Join-Path $reviewRoot "motion"
git clone --no-checkout https://github.com/dickwu/apple-design-skill.git $look
if ($LASTEXITCODE -ne 0) { throw "Look clone failed." }
git clone --no-checkout https://github.com/emilkowalski/skills.git $motion
if ($LASTEXITCODE -ne 0) { throw "Motion clone failed." }
$lookRev = "eb3fb3a0dccdd957c53a48a28c258cd9163d942b"
$motionRev = "82d613b20ae1ef6e8c1951232d8f8edabf784f95"
git -C $look ls-tree -r $lookRev
git -C $motion ls-tree -r $motionRev
git -C $look rev-parse "${lookRev}:plugin/skills/apple-design"
git -C $motion rev-parse "${motionRev}:skills/apple-design"
git -C $look show "${lookRev}:LICENSE"
git -C $look show "${lookRev}:NOTICE.md"
git -C $motion show "${motionRev}:LICENSE"
~~~

Review the full tree, entry points, licenses, references, scripts, workflow and nested config changes. Verify the pinned subtree object IDs against the provenance table. Reject unexpected executables, symlinks, credential access, network actions, automatic agent instructions or new dependencies. The following extraction commands produce only the reviewed subtrees in temporary archives after review succeeds.

~~~powershell
git -C $look archive --format=zip --output="$reviewRoot/look.zip" $lookRev plugin/skills/apple-design LICENSE NOTICE.md
if ($LASTEXITCODE -ne 0) { throw "Look extraction failed." }
git -C $motion archive --format=zip --output="$reviewRoot/motion.zip" $motionRev skills/apple-design LICENSE
if ($LASTEXITCODE -ne 0) { throw "Motion extraction failed." }
Expand-Archive -LiteralPath "$reviewRoot/look.zip" -DestinationPath "$reviewRoot/look-files"
Expand-Archive -LiteralPath "$reviewRoot/motion.zip" -DestinationPath "$reviewRoot/motion-files"
~~~

Stage copies of the selected subtrees outside the project first. Place the root LICENSE and, for Look, NOTICE.md into each corresponding staged skill folder. Rename the directories and the YAML name fields to apple-design-look and apple-design-motion. Preserve meaningful source content and add the local project-scope paragraph requiring the project design and motion guidelines, static reference usage, synthetic data, protection of active media, and no script or dependency execution. Note that Look uses the official HIG fallback for the omitted mirrored corpus. Apply the Motion reference adaptation above, reviewing the pinned sibling text for changes whenever the upstream revision changes. Use Git blob comparison for unchanged files, accounting for line ending conversion. Review all changes to the entry points. Compute local hashes with Get-FileHash. Verify there are exactly two aliases and no additional agent configuration or executable files.

After successful review, archive existing local copies and their actual installer lock outside the active discovery directory if updating. Preserve legal notices and document the new source revisions, tree IDs, local hashes and differences. Install only the staged aliases under the project .agents/skills directory. Keep them local, and update exclusions if a new archive name is introduced. Do not use an installer update command against these manual aliases because the installer does not track their customized names or filtered content. If alias-safe installer support is later proven, reassess this procedure.

From the repository root, verify activation and exclusions.

~~~powershell
Get-ChildItem -LiteralPath .agents/skills -Directory
Get-Content -LiteralPath .agents/skills/apple-design-look/SKILL.md -TotalCount 7
Get-Content -LiteralPath .agents/skills/apple-design-motion/SKILL.md -TotalCount 7
Get-FileHash -Algorithm SHA256 .agents/skills/apple-design-look/SKILL.md,.agents/skills/apple-design-motion/SKILL.md
git check-ignore -v -- .agents/skills/apple-design-look/SKILL.md .agents/skills/apple-design-motion/SKILL.md .agents/skill-archives/apple-design-look-original/skills-lock.json skills-lock.json
git ls-files -- .agents/skills/apple-design .agents/skills/apple-design-look .agents/skills/apple-design-motion .agents/skill-archives/apple-design-look-original skills-lock.json
git diff --check
~~~

The two folders and YAML name fields should match. The final ls-files command should return no tracked paths. Verify the Motion link resolves to the project document and heading. Start a new Codex session in this repository for skill discovery and verify the two identifiers are present in its runtime catalog. Both identifiers were confirmed in the Phase 0 finalization session's runtime catalog on 2026-12-19. [Codex skills documentation](https://developers.openai.com/api/reference/cli)

## Remaining limitations

The manual aliases are based on reviewed, pinned content and are maintained manually. Verify runtime discovery again after future alias changes or restoration. The source and license review cannot independently establish rights to redistribute third-party Apple content. Current appearance and motion docs are design specifications. Existing UI implementation and production security constraints require their own later review and regression tests.
