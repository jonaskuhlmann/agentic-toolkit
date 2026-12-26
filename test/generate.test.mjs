// Generation parity with the baseline manifest. The manifest holds the SHA-256 of
// every file the former Python CLI (toolkit.py @ 9c865d9) generated; Python was
// removed in Phase 7, so this manifest plus the explicit deviation lists below is
// the byte-identity guard (PRD R3 with addenda A1-A3).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { MODEL_TIERS, TOOL_GROUPS, pyJsonDumps, renderRole, roleContent, roleExtension } from "../lib/roles.ts";
import { ProfileError, collectOutputs, loadProfile } from "../lib/profiles.ts";

const TOOLKIT = fileURLToPath(new URL("..", import.meta.url));
const BIN = join(TOOLKIT, "bin", "agentic-toolkit.ts");
// Skills renamed after the baseline, with their renamed files. The baseline keys
// are translated to the new paths, so unchanged files of a renamed skill stay
// byte-identical to the baseline. create-tdd and iterate-tdd follow HumanLayer's
// create-tech-design and iterate-tech-design names; task artifacts keep the
// NN-tdd- file name and the design-tdd type.
const RENAMED_SKILLS = {
  "create-tdd": {
    name: "create-tech-design",
    files: {
      "references/tdd_template.md": "references/tech_design_template.md",
      "references/tdd_final_answer_resolved.md": "references/tech_design_final_answer_resolved.md",
    },
  },
  "iterate-tdd": {
    name: "iterate-tech-design",
    files: { "references/tdd_final_answer_resolved.md": "references/tech_design_final_answer_resolved.md" },
  },
};

/** The current path of a baseline output path, after the skill renames. */
function renamedBaselinePath(skillsDir, path) {
  for (const [old, { name, files }] of Object.entries(RENAMED_SKILLS)) {
    const prefix = `${skillsDir}/${old}/`;
    if (path.startsWith(prefix)) {
      const relative = path.slice(prefix.length);
      return `${skillsDir}/${name}/${files[relative] ?? relative}`;
    }
  }
  return path;
}

const RAW_MANIFEST = JSON.parse(readFileSync(new URL("./fixtures/baseline-manifest.json", import.meta.url), "utf8"));
const MANIFEST = Object.fromEntries(
  Object.entries(RAW_MANIFEST).map(([host, variants]) => {
    const skillsDir = JSON.parse(readFileSync(new URL(`../profiles/${host}/profile.json`, import.meta.url), "utf8")).skills_dir;
    return [host, Object.fromEntries(Object.entries(variants).map(([variant, entries]) => [
      variant,
      Object.fromEntries(Object.entries(entries).map(([path, hash]) => [renamedBaselinePath(skillsDir, path), hash])),
    ]))];
  }),
);
const HOSTS = ["claude-code", "copilot-vscode", "codex-cli"];
const VARIANTS = { default: [], optional: ["setup-worktree"] };
// CLI selections (Phase 3 amendment): the worktree workflow is part of the CLI
// default, so plain `generate` writes the baseline *optional* set (default 74 files
// plus setup-worktree); --no-worktree writes the baseline default set, and
// --include-optional setup-worktree is a no-op alias of the default.
const CLI_SELECTIONS = {
  "default (includes setup-worktree)": { flags: [], manifest: "optional" },
  "--include-optional setup-worktree": { flags: ["--include-optional", "setup-worktree"], manifest: "optional" },
  "--no-worktree": { flags: ["--no-worktree"], manifest: "default" },
};

// Skills whose generated SKILL.md may intentionally differ from the baseline.
// Every entry must be named and reviewed (PRD addendum A1). All other files of a
// listed skill (references, scripts) and all roles stay byte-identical.
// Phase 2: setup and configure-workspaces use the npx CLI and .agentic-toolkit/.
// Phase 3: setup-worktree calls the installed worktree script; create-plan and
// iterate-plan name the configured worktree location instead of an external base.
// Phase 6 (addendum A3): create-task starts a task with branch and worktree;
// create-research and create-research-questions use the pinned reference
// repositories of a team workspace (create-research-questions added beyond the
// outline so research planning also points into the references).
// Phase 7: describe-pr drops its retained walkthrough paragraph (R11), and the
// shared boundary text "with the saved external base" now reads "at the configured
// worktree location" in every skill that still carried it (moved from Phase 3).
const EXPECTED_DEVIATIONS = [
  "setup", "configure-workspaces", "setup-worktree", "create-plan", "iterate-plan",
  "create-task", "create-research", "create-research-questions",
  "describe-pr",
  "ci-commit", "create-design-discussion", "create-prd", "create-structure-outline",
  "create-tech-design", "implement-outline", "implement-plan", "iterate-design-discussion",
  "iterate-implementation", "iterate-prd", "iterate-research",
  "iterate-research-questions", "iterate-structure-outline", "iterate-tech-design",
  "review-artifact-comments",
];

// Baseline reference files of listed skills whose content intentionally differs
// from the baseline. Every entry must be named and reviewed, with its reason.
// Structure outline Phase 5: in a documentation workspace each plan phase names its
// code repositories and their verification commands (Repositories: / Verification:).
// Skill rename (create-tdd to create-tech-design): the PRD final answers name the
// next skill as /create-tech-design. describe-pr update from HumanLayer: the final
// answer announces the CI watch (step 8) for a verified, authorized PR.
// create-task copies the ticket unchanged: its final answer drops the statement on
// generated sections (initial understanding, rationale).
const CHANGED_REFERENCES = [
  "create-task/references/new_task_final_answer.md",
  "create-plan/references/plan_template.md",
  "create-prd/references/prd_final_answer_resolved.md",
  "iterate-prd/references/prd_final_answer_resolved.md",
  "describe-pr/references/describe_pr_final_answer.md",
];

// Baseline files intentionally no longer generated (PRD R11, addendum A1): the
// dormant PR walkthrough assets of describe-pr. The task template of create-task:
// the ticket sets the structure, the frontmatter stands in SKILL.md.
const REMOVED_FILES = [
  "create-task/references/task_template.md",
  "describe-pr/references/pr_walkthrough_example.html",
  "describe-pr/scripts/inject-walkthrough-diffs.sh",
];

// Skills added after the baseline (BA test flow, Open Knowledge Format): none of their files is in the
// manifest, so they are excluded from the byte-identity comparison and added to
// the expected file set from their core source. Every entry must be registered
// in each host profile.
const ADDED_SKILLS = ["create-test-plan", "run-acceptance", "okf-generate", "okf-consume"];

// Skills only one host gets: use-task needs the session id of Claude Code.
const HOST_ONLY_SKILLS = { "claude-code": ["use-task"] };
const addedSkills = (host) => [...ADDED_SKILLS, ...(HOST_ONLY_SKILLS[host] ?? [])];

// Reference files added to baseline skills after the baseline: the test protocol
// of an unattended run. Like added skills they have no baseline entry.
const ADDED_REFERENCES = [
  "implement-plan/references/test_protocol_template.md",
  "implement-outline/references/test_protocol_template.md",
];
// Roles added after the baseline; every host profile registers them.
const ADDED_ROLES = ["tester-agent"];

// Roles whose generated file intentionally differs from the baseline, per host.
// Every entry must be named and reviewed; the only allowed difference is the
// added model line, so the file minus that line still matches the baseline.
// agent-model-pinning-per-host: every core role declares a model tier, which the
// Claude Code profile maps to a model line; Copilot and Codex roles stay unchanged.
// implementer-agent no longer declares a tier and uses the model of the session.
const EXPECTED_ROLE_DEVIATIONS = {
  "claude-code": [
    "codebase-analyzer", "codebase-locator", "codebase-pattern-finder",
    "implementation-reviewer", "web-search-researcher",
  ],
};

// Roles whose body intentionally changed, on every host (structure outline Phase 4,
// documentation-repo worktrees): implementer-agent carries the Documentation Repo
// rule block. Its hash matches no baseline entry; the shared rule-block test in
// test-flow-skills.test.mjs checks its content.
const EXPECTED_ROLE_BODY_CHANGES = ["implementer-agent"];

/** Generated paths of the expected role deviations for one host. */
function roleDeviationPaths(host) {
  const { rolesDir, roleFormat } = loadProfile(host);
  return [...(EXPECTED_ROLE_DEVIATIONS[host] ?? []), ...EXPECTED_ROLE_BODY_CHANGES].map((name) => `${rolesDir}/${name}${roleExtension(roleFormat)}`);
}

/** A generated Markdown role file without its model frontmatter line. */
// Strips the model and tools lines the claude-code profile adds to role frontmatter.
function withoutModelLine(content) {
  const text = content.toString("utf8");
  const end = text.indexOf("\n---\n", 4);
  assert.ok(text.startsWith("---\n") && end > 0, "role file has no frontmatter");
  const frontmatter = text.slice(0, end + 1).split("\n").filter((line) => !line.startsWith("model: ") && !line.startsWith("tools: "));
  return Buffer.from(frontmatter.join("\n") + text.slice(end + 1), "utf8");
}

// Baseline output counts per host after the removal (addendum A1): 71 files for
// the baseline default selection, 72 with setup-worktree.
const BASELINE_COUNTS = { default: 71, optional: 72 };

const sha256 = (content) => createHash("sha256").update(content).digest("hex");

function hashTree(root, prefix = "", result = {}) {
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) hashTree(root, relative, result);
    else if (entry.isFile()) result[relative] = sha256(readFileSync(join(root, relative)));
    else assert.fail(`unexpected non-regular output entry: ${relative}`);
  }
  return result;
}

/** Generated paths of everything added after the baseline for one host. */
function addedPaths(host) {
  const { skillsDir, rolesDir, roleFormat } = loadProfile(host);
  return [
    ...addedSkills(host).flatMap((name) =>
      Object.keys(hashTree(join(TOOLKIT, "core", "skills", name))).map((relative) => `${skillsDir}/${name}/${relative}`),
    ),
    ...ADDED_REFERENCES.map((path) => `${skillsDir}/${path}`),
    ...ADDED_ROLES.map((name) => `${rolesDir}/${name}${roleExtension(roleFormat)}`),
  ];
}

// Exact output counts per host: the baseline counts plus every added file.
const expectedCounts = (host) => Object.fromEntries(
  Object.entries(BASELINE_COUNTS).map(([variant, count]) => [variant, count + addedPaths(host).length]),
);

function withoutDeviations(host, entries) {
  const { skillsDir } = loadProfile(host);
  const excluded = new Set([
    ...EXPECTED_DEVIATIONS.map((name) => `${skillsDir}/${name}/SKILL.md`),
    ...CHANGED_REFERENCES.map((path) => `${skillsDir}/${path}`),
    ...REMOVED_FILES.map((path) => `${skillsDir}/${path}`),
    ...roleDeviationPaths(host),
  ]);
  const addedPrefixes = addedSkills(host).map((name) => `${skillsDir}/${name}/`);
  for (const path of addedPaths(host)) excluded.add(path);
  return Object.fromEntries(
    Object.entries(entries)
      .filter(([path]) => !excluded.has(path) && !addedPrefixes.some((prefix) => path.startsWith(prefix)))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

function expectedPaths(host, variant) {
  const { skillsDir } = loadProfile(host);
  const removed = new Set(REMOVED_FILES.map((path) => `${skillsDir}/${path}`));
  const baseline = Object.keys(MANIFEST[host][variant]).filter((path) => !removed.has(path));
  return [...baseline, ...addedPaths(host)].sort();
}

function hashOutputs(outputs) {
  return Object.fromEntries([...outputs].map(([path, content]) => [path, sha256(content)]));
}

function runCli(args) {
  return spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

let scratch;
let target;

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "agentic-toolkit-generate-"));
  target = join(scratch, "target");
  execFileSync("git", ["init", "-q", target]);
});

after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe("baseline manifest equality", () => {
  for (const host of HOSTS) {
    for (const [variant, optional] of Object.entries(VARIANTS)) {
      test(`${host} ${variant}: collectOutputs matches the Python baseline`, () => {
        const actual = withoutDeviations(host, hashOutputs(collectOutputs(loadProfile(host), optional)));
        assert.deepEqual(actual, withoutDeviations(host, MANIFEST[host][variant]));
      });
    }
    for (const [label, { flags, manifest }] of Object.entries(CLI_SELECTIONS)) {
      test(`${host} CLI generate ${label}: writes the Python baseline ${manifest} set`, () => {
        const output = join(scratch, `out-${host}-${flags.join("") || "plain"}`);
        const args = [target, "--operation", "generate", "--host", host, "--output-dir", output, ...flags];
        const result = runCli([...args, "--non-interactive", "--authorize"]);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, new RegExp(`Generated ${expectedCounts(host)[manifest]} file\\(s\\) in `));
        const written = hashTree(output);
        assert.deepEqual(Object.keys(written).sort(), expectedPaths(host, manifest));
        assert.deepEqual(withoutDeviations(host, written), withoutDeviations(host, MANIFEST[host][manifest]));
      });
    }
  }

  test("the CLI default set is the baseline default set plus exactly the setup-worktree skill", () => {
    for (const host of HOSTS) {
      const { skillsDir } = loadProfile(host);
      const added = Object.keys(MANIFEST[host].optional).filter((path) => !(path in MANIFEST[host].default));
      assert.deepEqual(added, [`${skillsDir}/setup-worktree/SKILL.md`]);
    }
  });

  test("--no-worktree cannot be combined with worktree selections", () => {
    for (const extra of [["--include-optional", "setup-worktree"], ["--worktree-location", "home"]]) {
      const result = runCli([target, "--operation", "generate", "--host", "claude-code", "--no-worktree", ...extra]);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /argument --no-worktree: not allowed/);
    }
  });

  test("deviation list only names known skills", () => {
    const known = new Set(loadProfile("claude-code").skills.map(([name]) => name).concat("setup-worktree"));
    for (const name of EXPECTED_DEVIATIONS) assert.ok(known.has(name), name);
  });

  test("every listed deviation actually differs from the baseline", () => {
    for (const host of HOSTS) {
      const { skillsDir } = loadProfile(host);
      const actual = hashOutputs(collectOutputs(loadProfile(host), VARIANTS.optional));
      for (const name of EXPECTED_DEVIATIONS) {
        const path = `${skillsDir}/${name}/SKILL.md`;
        assert.ok(path in MANIFEST[host].optional, `${host}: ${path} is not a baseline file`);
        assert.notEqual(actual[path], MANIFEST[host].optional[path], `${host}: ${name} is listed as a deviation but matches the baseline`);
      }
    }
  });

  test("every changed reference file is a baseline file that actually differs", () => {
    for (const host of HOSTS) {
      const { skillsDir } = loadProfile(host);
      const actual = hashOutputs(collectOutputs(loadProfile(host), VARIANTS.optional));
      for (const path of CHANGED_REFERENCES) {
        const full = `${skillsDir}/${path}`;
        assert.ok(!path.endsWith("/SKILL.md"), `${path}: SKILL.md changes belong in EXPECTED_DEVIATIONS`);
        assert.ok(full in MANIFEST[host].optional, `${host}: ${full} is not a baseline file`);
        assert.ok(full in actual, `${host}: ${full} is no longer generated`);
        assert.notEqual(actual[full], MANIFEST[host].optional[full], `${host}: ${path} is listed as changed but matches the baseline`);
      }
    }
  });

  test("role deviation list only names known roles of known hosts", () => {
    for (const [host, names] of Object.entries(EXPECTED_ROLE_DEVIATIONS)) {
      assert.ok(HOSTS.includes(host), host);
      const known = new Set(loadProfile(host).roles.map(([name]) => name));
      for (const name of names) assert.ok(known.has(name), `${host}: ${name}`);
    }
  });

  test("a changed role body differs from the baseline on every host", () => {
    for (const host of HOSTS) {
      const outputs = collectOutputs(loadProfile(host), VARIANTS.optional);
      const { rolesDir, roleFormat } = loadProfile(host);
      for (const name of EXPECTED_ROLE_BODY_CHANGES) {
        const path = `${rolesDir}/${name}${roleExtension(roleFormat)}`;
        assert.ok(path in MANIFEST[host].optional, `${host}: ${path} is not a baseline file`);
        assert.notEqual(sha256(outputs.get(path)), MANIFEST[host].optional[path], `${host}: ${path} is listed as changed but matches the baseline`);
        assert.match(outputs.get(path).toString("utf8"), /Documentation Repo Worktrees/);
      }
    }
  });

  test("every listed role deviation differs from the baseline only by its model and tools lines", () => {
    for (const host of HOSTS) {
      const outputs = collectOutputs(loadProfile(host), VARIANTS.optional);
      for (const path of roleDeviationPaths(host).filter((item) => !EXPECTED_ROLE_BODY_CHANGES.some((name) => item.includes(`/${name}.`)))) {
        assert.ok(path in MANIFEST[host].optional, `${host}: ${path} is not a baseline file`);
        const content = outputs.get(path);
        assert.notEqual(sha256(content), MANIFEST[host].optional[path], `${host}: ${path} is listed as a deviation but matches the baseline`);
        assert.match(content.toString("utf8"), /^---\n(?:.*\n)*model: "[^"\n]+"\n---\n/, `${host}: ${path} has no model line`);
        assert.equal(sha256(withoutModelLine(content)), MANIFEST[host].optional[path], `${host}: ${path} differs beyond its model and tools lines`);
      }
    }
  });

  test("every removed file is a baseline file", () => {
    for (const host of HOSTS) {
      const { skillsDir } = loadProfile(host);
      for (const path of REMOVED_FILES) assert.ok(`${skillsDir}/${path}` in MANIFEST[host].default, `${host}: ${path}`);
    }
  });

  test("the file set is the baseline set minus the removed files plus the added skills", () => {
    for (const host of HOSTS) {
      for (const [variant, optional] of Object.entries(VARIANTS)) {
        const actual = Object.keys(hashOutputs(collectOutputs(loadProfile(host), optional))).sort();
        assert.deepEqual(actual, expectedPaths(host, variant));
        assert.equal(actual.length, expectedCounts(host)[variant], `${host} ${variant}`);
        assert.equal(Object.keys(MANIFEST[host][variant]).length, BASELINE_COUNTS[variant] + REMOVED_FILES.length);
      }
    }
  });

  test("a host-only skill is registered in its host and in no other", () => {
    for (const [host, names] of Object.entries(HOST_ONLY_SKILLS)) {
      for (const other of HOSTS) {
        const registered = new Map(loadProfile(other).skills);
        for (const name of names) assert.equal(registered.has(name), other === host, `${other}: ${name}`);
      }
    }
  });

  test("every added skill, reference and role is registered in each profile and absent from the baseline", () => {
    for (const host of HOSTS) {
      const profile = loadProfile(host);
      const registered = new Map(profile.skills);
      const roles = new Map(profile.roles);
      for (const name of ADDED_ROLES) assert.equal(roles.get(name), `core/agents/${name}.md`, `${host}: ${name}`);
      const outputs = collectOutputs(profile, VARIANTS.optional);
      for (const path of addedPaths(host)) {
        assert.ok(outputs.has(path), `${host}: ${path} is not generated`);
        assert.ok(!(path in MANIFEST[host].optional), `${host}: ${path} is a baseline file`);
      }
      for (const name of addedSkills(host)) {
        assert.equal(registered.get(name), `core/skills/${name}`, `${host}: ${name}`);
        assert.ok(!EXPECTED_DEVIATIONS.includes(name), `${name} is not a baseline deviation`);
        const prefix = `${profile.skillsDir}/${name}/`;
        for (const variant of Object.keys(VARIANTS)) {
          const inBaseline = Object.keys(MANIFEST[host][variant]).filter((path) => path.startsWith(prefix));
          assert.deepEqual(inBaseline, [], `${host} ${variant}: ${name}`);
        }
      }
    }
  });
});

describe("determinism", () => {
  test("repeated collection yields identical bytes", () => {
    for (const host of HOSTS) {
      const first = collectOutputs(loadProfile(host), ["setup-worktree"]);
      const second = collectOutputs(loadProfile(host), ["setup-worktree"]);
      assert.deepEqual([...first.keys()], [...second.keys()]);
      for (const [path, content] of first) assert.ok(content.equals(second.get(path)), path);
    }
  });

  test("rerun into the same output directory writes nothing", () => {
    const output = join(scratch, "rerun");
    const args = [target, "--operation", "generate", "--host", "codex-cli", "--output-dir", output, "--non-interactive", "--authorize"];
    assert.equal(runCli(args).status, 0);
    const second = runCli(args);
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /Generated 0 file\(s\) in /);
    assert.match(second.stdout, /^unchanged: /m);
  });
});

describe("rejections", () => {
  test("unknown optional skill is rejected by collectOutputs", () => {
    assert.throws(() => collectOutputs(loadProfile("claude-code"), ["nope"]), {
      name: "ProfileError",
      message: "unknown optional skills: nope",
    });
  });

  test("unknown optional skill is rejected by the CLI without writes", () => {
    const output = join(scratch, "unknown-optional");
    const result = runCli([
      target, "--operation", "generate", "--host", "claude-code", "--output-dir", output,
      "--include-optional", "nope", "--non-interactive", "--authorize",
    ]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /unknown optional skills: nope/);
    assert.throws(() => readdirSync(output), { code: "ENOENT" });
  });

  test("unknown host is rejected", () => {
    assert.throws(() => loadProfile("nope"), ProfileError);
  });

  test("output directory inside the target is rejected", () => {
    const result = runCli([
      target, "--operation", "generate", "--host", "claude-code",
      "--output-dir", join(target, "out"), "--non-interactive", "--authorize",
    ]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /outside the target and toolkit trees/);
  });

  test("output directory inside the toolkit is rejected", () => {
    const result = runCli([
      target, "--operation", "generate", "--host", "claude-code",
      "--output-dir", join(TOOLKIT, "out"), "--non-interactive", "--authorize",
    ]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /outside the target and toolkit trees/);
  });

  test("changed existing output requires a hash-bound approval", () => {
    const output = join(scratch, "approval");
    const args = [target, "--operation", "generate", "--host", "claude-code", "--output-dir", output, "--non-interactive", "--authorize"];
    assert.equal(runCli(args).status, 0);
    const relative = ".claude/agents/codebase-locator.md";
    const expected = readFileSync(join(output, relative));
    writeFileSync(join(output, relative), "local edit\n");
    const refused = runCli(args);
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /existing generated output requires approval: \.claude\/agents\/codebase-locator\.md/);
    const approval = `${relative}=${sha256(Buffer.from("local edit\n"))}:${sha256(expected)}`;
    const approved = runCli([...args, "--approve-change", approval]);
    assert.equal(approved.status, 0, approved.stderr);
    assert.match(approved.stdout, /^update: \.claude\/agents\/codebase-locator\.md$/m);
    assert.ok(readFileSync(join(output, relative)).equals(expected));
  });

  test("without --authorize non-interactive generation writes nothing", () => {
    const output = join(scratch, "unauthorized");
    const result = runCli([target, "--operation", "generate", "--host", "claude-code", "--output-dir", output, "--non-interactive"]);
    assert.equal(result.status, 2);
    assert.match(result.stdout, /Cancelled; no output files written\./);
    assert.throws(() => readdirSync(output), { code: "ENOENT" });
  });
});

describe("Python compatibility helpers", () => {
  test("pyJsonDumps escapes like json.dumps with ensure_ascii", () => {
    assert.equal(pyJsonDumps("a\u2014b\u007f\u2028\ud83d\ude00\"\n"), '"a\\u2014b\\u007f\\u2028\\ud83d\\ude00\\"\\n"');
  });

  test("roleContent derives description from a Purpose section", () => {
    const [description, body] = roleContent("# Role\n\n## Purpose\n  Does   things\nwell.\n\n## Next\nx\n\n", "role");
    assert.equal(description, "Does things well.");
    assert.equal(body, "# Role\n\n## Purpose\n  Does   things\nwell.\n\n## Next\nx\n");
  });

  test("roleContent rejects mismatched names", () => {
    assert.throws(() => roleContent('---\nname: "other"\ndescription: "d"\n---\nbody\n', "role"), ProfileError);
  });
});

describe("tool access", () => {
  const role = (extra) => `---\nname: "role"\ndescription: "d"\n${extra}---\n\nbody\n`;

  test("the tool group vocabulary", () => {
    assert.deepEqual([...TOOL_GROUPS].sort(), ["edit", "read", "search", "shell", "skill", "todo", "web"]);
  });

  test("roleContent returns the declared tool groups in order", () => {
    assert.deepEqual(roleContent(role('tool_access: ["shell", "read"]\n'), "role"), ["d", "body\n", null, ["shell", "read"]]);
  });

  test("roleContent rejects unknown, duplicate, empty and non-list tool access", () => {
    for (const value of ['["write"]', '["read", "read"]', "[]", '"read"', "null", "read"]) {
      assert.throws(() => roleContent(role(`tool_access: ${value}\n`), "role"), { name: "ProfileError" }, value);
    }
  });

  test("only the claude-code profile maps tool groups", () => {
    const names = loadProfile("claude-code").toolNames;
    assert.deepEqual(Object.keys(names).sort(), [...TOOL_GROUPS].sort());
    assert.deepEqual([...names.search], ["Grep", "Glob"]);
    assert.equal(loadProfile("copilot-vscode").toolNames, null);
    assert.equal(loadProfile("codex-cli").toolNames, null);
  });

  test("every core role gets the HumanLayer tool list on claude-code and none elsewhere", () => {
    const expected = {
      "codebase-analyzer": "Read, Grep, Glob, Bash, Skill",
      "codebase-locator": "Grep, Glob, Bash, Skill",
      "codebase-pattern-finder": "Grep, Glob, Read, Bash, Skill",
      "implementation-reviewer": "Read, Grep, Glob, Bash, Skill",
      "implementer-agent": "Read, Edit, Write, Grep, Glob, Bash, TodoWrite, Skill",
      "tester-agent": "Read, Grep, Glob, Bash, Skill",
      "web-search-researcher": "WebSearch, WebFetch, TodoWrite, Read, Grep, Glob, Bash, Skill",
    };
    const profile = loadProfile("claude-code");
    assert.deepEqual(profile.roles.map(([name]) => name).sort(), Object.keys(expected));
    for (const [name, source] of profile.roles) {
      assert.match(renderRole(profile, name, source).toString("utf8"), new RegExp(`^tools: "${expected[name]}"$`, "m"), name);
      for (const host of ["copilot-vscode", "codex-cli"]) {
        const content = renderRole(loadProfile(host), name, source).toString("utf8");
        assert.doesNotMatch(content, /^tools:|tool_access/m, `${host}: ${name}`);
      }
    }
  });

  test("renderRole writes no tools line without a profile map or role declaration", () => {
    const source = "core/agents/codebase-locator.md";
    const profile = { ...loadProfile("claude-code"), toolNames: null };
    assert.doesNotMatch(renderRole(profile, "codebase-locator", source).toString("utf8"), /^tools:/m);
  });
});

describe("model tiers", () => {
  const role = (extra) => `---\nname: "role"\ndescription: "d"\n${extra}---\n\nbody\n`;

  test("the tier vocabulary is fast and standard", () => {
    assert.deepEqual([...MODEL_TIERS].sort(), ["fast", "standard"]);
  });

  test("roleContent returns the declared tier", () => {
    for (const tier of MODEL_TIERS) {
      assert.deepEqual(roleContent(role(`model_tier: "${tier}"\n`), "role"), ["d", "body\n", tier, null]);
    }
  });

  test("roleContent returns a null tier when none is declared", () => {
    assert.deepEqual(roleContent(role(""), "role"), ["d", "body\n", null, null]);
    assert.equal(roleContent("# Role\n\n## Purpose\nDoes things.\n", "role")[2], null);
  });

  test("roleContent rejects an unknown metadata key", () => {
    assert.throws(() => roleContent(role('model: "haiku"\n'), "role"), {
      name: "ProfileError",
      message: "invalid role identity or description: role",
    });
  });

  test("roleContent rejects unknown, non-string, and null tiers", () => {
    for (const value of ['"strong"', '"Fast"', '""', "1", "null", '["fast"]']) {
      assert.throws(() => roleContent(role(`model_tier: ${value}\n`), "role"), { name: "ProfileError" }, value);
    }
    assert.throws(() => roleContent(role("model_tier: fast\n"), "role"), {
      name: "ProfileError",
      message: "invalid role metadata: role",
    });
  });

  test("only the claude-code profile maps model tiers", () => {
    assert.deepEqual({ ...loadProfile("claude-code").modelTiers }, { fast: "haiku", standard: "sonnet" });
    assert.equal(loadProfile("copilot-vscode").modelTiers, null);
    assert.equal(loadProfile("codex-cli").modelTiers, null);
  });

  test("renderRole writes the mapped model for claude-code only", () => {
    const source = "core/agents/tester-agent.md";
    const claude = renderRole(loadProfile("claude-code"), "tester-agent", source).toString("utf8");
    assert.match(claude, /^---\nname: "tester-agent"\ndescription: "[^\n]+"\ntools: "[^\n]+"\nmodel: "sonnet"\n---\n\n/);
    const copilot = renderRole(loadProfile("copilot-vscode"), "tester-agent", source).toString("utf8");
    assert.match(copilot, /^---\nname: "tester-agent"\ndescription: "[^\n]+"\n---\n\n/);
    const codex = renderRole(loadProfile("codex-cli"), "tester-agent", source).toString("utf8");
    assert.doesNotMatch(codex, /^model/m);
    for (const content of [copilot, codex]) assert.doesNotMatch(content, /model_tier/);
  });

  test("every core role but implementer-agent declares the tier the claude-code profile maps to its model", () => {
    const expected = {
      "codebase-analyzer": "sonnet",
      "codebase-locator": "haiku",
      "codebase-pattern-finder": "haiku",
      "implementation-reviewer": "sonnet",
      // No tier: it implements with the model of the session that delegates to it.
      "implementer-agent": null,
      "tester-agent": "sonnet",
      "web-search-researcher": "haiku",
    };
    const profile = loadProfile("claude-code");
    assert.deepEqual(profile.roles.map(([name]) => name).sort(), Object.keys(expected));
    for (const [name, source] of profile.roles) {
      const [, , tier] = roleContent(readFileSync(join(TOOLKIT, source), "utf8"), name);
      const content = renderRole(profile, name, source).toString("utf8");
      const model = expected[name];
      if (model === null) assert.equal(tier, null, `${name} declares a model tier`);
      else assert.ok(MODEL_TIERS.has(tier), `${name} declares no model tier`);
      const line = model === null ? "" : `model: "${model}"\\n`;
      assert.match(content, new RegExp(`^---\\nname: "${name}"\\ndescription: "[^\\n]+"\\ntools: "[^\\n]+"\\n${line}---\\n\\n`), name);
    }
  });

  describe("loadProfile model_tiers validation", () => {
    // A scratch toolkit copy, so test profiles never land in the real profiles tree.
    let copy;
    let profiles;

    before(async () => {
      copy = mkdtempSync(join(tmpdir(), "agentic-toolkit-tiers-"));
      for (const part of ["lib", "core"]) cpSync(join(TOOLKIT, part), join(copy, part), { recursive: true });
      cpSync(join(TOOLKIT, "profiles"), join(copy, "profiles"), { recursive: true });
      profiles = await import(pathToFileURL(join(copy, "lib", "profiles.ts")).href);
    });

    after(() => {
      rmSync(copy, { recursive: true, force: true });
    });

    function withTiers(host, modelTiers) {
      const values = JSON.parse(readFileSync(join(TOOLKIT, "profiles", "claude-code", "profile.json"), "utf8"));
      values.id = host;
      if (modelTiers === undefined) delete values.model_tiers;
      else values.model_tiers = modelTiers;
      mkdirSync(join(copy, "profiles", host), { recursive: true });
      writeFileSync(join(copy, "profiles", host, "profile.json"), JSON.stringify(values));
      return () => profiles.loadProfile(host);
    }

    test("renderRole writes no model line for an untiered role", async () => {
      // Every shipped role is tiered, so the untiered case uses a scratch role source.
      writeFileSync(join(copy, "core", "agents", "untiered-role.md"), '---\nname: "untiered-role"\ndescription: "d"\n---\n\nbody\n');
      const roles = await import(pathToFileURL(join(copy, "lib", "roles.ts")).href);
      const profile = { roleFormat: "claude-agent", modelTiers: { fast: "haiku", standard: "sonnet" } };
      const content = roles.renderRole(profile, "untiered-role", "core/agents/untiered-role.md").toString("utf8");
      assert.equal(content, '---\nname: "untiered-role"\ndescription: "d"\n---\n\nbody\n');
    });

    test("an absent map yields null and a complete map is kept", () => {
      assert.equal(withTiers("tiers-absent", undefined)().modelTiers, null);
      assert.deepEqual({ ...withTiers("tiers-complete", { standard: "b", fast: "a" })().modelTiers }, { fast: "a", standard: "b" });
    });

    test("partial, extra-key, non-string, empty, and non-object maps are rejected", () => {
      const invalid = {
        partial: { fast: "haiku" },
        extra: { fast: "haiku", standard: "sonnet", strong: "opus" },
        nonstring: { fast: "haiku", standard: 1 },
        empty: { fast: "haiku", standard: " " },
        nullmap: null,
        list: ["haiku", "sonnet"],
      };
      for (const [label, value] of Object.entries(invalid)) {
        assert.throws(withTiers(`tiers-${label}`, value), {
          name: "ProfileError",
          message: "model_tiers must map every model tier to a host model",
        }, label);
      }
    });
  });
});
