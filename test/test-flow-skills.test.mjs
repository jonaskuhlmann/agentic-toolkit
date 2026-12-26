// BA test flow skills: structural checks a Markdown linter cannot make. Each
// skill is registered in every host profile, its frontmatter name matches its
// folder, its reference links resolve, the test plan template keeps the
// sections and case keys that later steps parse, every test-management
// adapter declares each contract operation once, the test run template keeps
// its parsed structure including the bug items and the retest field, and the shared test-management references are
// byte-identical in every skill that carries them. The task skills name their
// task.ts status call. Both implement skills carry the same rules for a run
// without a person.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { listHosts, loadProfile } from "../lib/profiles.ts";

const TOOLKIT = fileURLToPath(new URL("..", import.meta.url));
const SKILLS_ROOT = join(TOOLKIT, "core", "skills");
const TEST_FLOW_SKILLS = ["create-test-plan", "run-acceptance"];
const EXPLICIT_ONLY = "Only use when the user explicitly invokes this skill by name.";

const read = (...parts) => readFileSync(join(SKILLS_ROOT, ...parts), "utf8");

/** Parse the leading YAML frontmatter of simple `key: value` lines. */
function frontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(match, "frontmatter block");
  return Object.fromEntries(
    match[1].split("\n").map((line) => {
      const index = line.indexOf(":");
      return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
    }),
  );
}

describe("test flow skill registration", () => {
  test("every host profile registers each test flow skill as a default skill", () => {
    const hosts = listHosts();
    assert.deepEqual(hosts, ["claude-code", "codex-cli", "copilot-vscode"]);
    for (const host of hosts) {
      const profile = loadProfile(host);
      const skills = new Map(profile.skills);
      const optional = new Map(profile.optionalSkills);
      for (const name of TEST_FLOW_SKILLS) {
        assert.equal(skills.get(name), `core/skills/${name}`, `${host}: ${name}`);
        assert.ok(!optional.has(name), `${host}: ${name} is not optional`);
      }
    }
  });

  for (const name of TEST_FLOW_SKILLS) {
    test(`${name}: frontmatter names the folder and limits invocation to explicit use`, () => {
      const meta = frontmatter(read(name, "SKILL.md"));
      assert.equal(meta.name, name);
      assert.equal(meta.description, EXPLICIT_ONLY);
    });

    test(`${name}: every reference link resolves and every reference file is linked`, () => {
      const skill = read(name, "SKILL.md");
      const linked = new Set([...skill.matchAll(/\]\((references\/[^)\s]+)\)/g)].map((match) => match[1]));
      for (const path of linked) assert.ok(existsSync(join(SKILLS_ROOT, name, path)), `${name}: ${path}`);
      const files = readdirSync(join(SKILLS_ROOT, name, "references"), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(join(SKILLS_ROOT, name), join(entry.parentPath, entry.name)).split(sep).join("/"));
      for (const path of files) assert.ok(linked.has(path), `${name}: ${path} is not linked from SKILL.md`);
    });
  }
});

describe("test plan template", () => {
  const template = read("create-test-plan", "references", "test_plan_template.md");

  test("frontmatter carries the task keys, the test-plan type and the story", () => {
    const meta = frontmatter(template);
    assert.deepEqual(Object.keys(meta), ["task", "type", "repo", "branch", "sha", "story"]);
    assert.equal(meta.type, "test-plan");
  });

  test("the sections later steps parse are present in order", () => {
    const headings = [...template.matchAll(/^(#{1,3}) (.+)$/gm)].map((match) => `${match[1]} ${match[2]}`);
    const required = ["# Test Plan: [Title]", "## Test Goals", "## Scope and Out of Scope", "## Test Cases", "## Zephyr Sync"];
    const positions = required.map((heading) => headings.indexOf(heading));
    for (const [index, position] of positions.entries()) assert.notEqual(position, -1, required[index]);
    assert.deepEqual([...positions].sort((a, b) => a - b), positions, "section order");
  });

  test("each case is a TC-NN section with the fixed key list and arrow steps", () => {
    const cases = template.split(/^### /m).slice(1);
    assert.ok(cases.length >= 1, "at least one example case");
    for (const block of cases) {
      assert.match(block, /^TC-\d{2} \S/, "case heading TC-NN <title>");
      const body = block.split(/^## /m)[0];
      const keys = [...body.matchAll(/^- (\w+):/gm)].map((match) => match[1]);
      assert.deepEqual(keys, ["story", "priority", "preconditions", "steps"]);
      const steps = [...body.matchAll(/^ {2}\d+\. (.+)$/gm)].map((match) => match[1]);
      assert.ok(steps.length >= 1, "at least one step");
      for (const step of steps) assert.equal(step.split(" -> ").length, 2, step);
    }
  });

  test("the Zephyr Sync section starts unsynced", () => {
    const section = template.split(/^## Zephyr Sync$/m)[1];
    assert.match(section, /^\s*Not synced yet\.$/m);
  });
});

describe("test management contract and adapters", () => {
  const references = ["create-test-plan", "references"];
  const contract = read(...references, "test-management", "contract.md");
  const AVAILABILITY = new Set(["available", "unavailable", "unverified"]);

  /** Rows of the first Markdown table after a heading, as arrays of trimmed cells. */
  function tableAfter(text, heading) {
    const section = text.split(new RegExp(`^${heading}$`, "m"))[1];
    assert.ok(section, heading);
    const rows = [];
    for (const line of section.split("\n").slice(1)) {
      if (!line.startsWith("|")) {
        if (rows.length) break;
        continue;
      }
      rows.push(line.slice(1, -1).split("|").map((cell) => cell.trim()));
    }
    assert.ok(rows.length > 2, `${heading}: table with rows`);
    return rows.slice(2);
  }

  const unquote = (cell) => /^`([^`]+)`$/.exec(cell)?.[1] ?? assert.fail(`code cell expected: ${cell}`);
  const operations = tableAfter(contract, "## Operations").map(([cell]) => unquote(cell));

  test("the contract declares the six operations of the test flow", () => {
    assert.deepEqual(operations, [
      "create_or_update_test_case",
      "link_test_case_to_story",
      "create_test_execution",
      "set_step_result",
      "attach_evidence",
      "create_and_link_bug",
    ]);
    for (const operation of operations) assert.match(contract, new RegExp(`^### ${operation}$`, "m"), operation);
  });

  const adapters = readdirSync(join(SKILLS_ROOT, ...references, "test-management")).filter((file) => file !== "contract.md");

  test("the Zephyr adapter is present", () => {
    assert.deepEqual(adapters, ["zephyr.md"]);
  });

  for (const adapter of adapters) {
    test(`${adapter} declares every contract operation exactly once with a valid availability`, () => {
      const rows = tableAfter(read(...references, "test-management", adapter), "## Availability");
      assert.deepEqual(rows.map(([cell]) => unquote(cell)), operations);
      for (const [operation, availability, route] of rows) {
        assert.ok(AVAILABILITY.has(unquote(availability)), `${operation}: ${availability}`);
        assert.ok(route, `${operation}: route`);
      }
    });
  }

  test("the config template is valid JSON with exactly the documented keys", () => {
    const config = JSON.parse(read(...references, "test_management_config_template.json"));
    const documented = tableAfter(contract, "## Test-management config").map(([cell]) => unquote(cell));
    assert.deepEqual(Object.keys(config), documented);
    assert.equal(Object.keys(config)[0], "schema_version");
    assert.equal(config.schema_version, 1);
    assert.deepEqual(Object.keys(config.step_statuses), ["passed", "failed", "blocked"]);
    assert.deepEqual(Object.keys(config.issue_types), ["test_case", "bug"]);
    assert.deepEqual(Object.keys(config.link_types), ["tests", "bug_of_execution"]);
  });

  test("the skill names the required transfer operations and the sync format", () => {
    const skill = read("create-test-plan", "SKILL.md");
    for (const operation of ["create_or_update_test_case", "link_test_case_to_story"]) {
      assert.ok(skill.includes(`\`${operation}\``), operation);
    }
    assert.match(skill, /^- gate: .+ confirmed by .+ on \d{4}-\d{2}-\d{2}$/m);
    assert.match(skill, /^- TC-\d{2} -> \S+ \| story \S+ \| fp [0-9a-f]{12} \| synced \d{4}-\d{2}-\d{2}$/m);
  });
});

describe("test run template and run-acceptance", () => {
  const template = read("run-acceptance", "references", "test_run_template.md");
  const skill = read("run-acceptance", "SKILL.md");

  test("frontmatter carries the task keys, the test-run type and the run fields", () => {
    const meta = frontmatter(template);
    assert.deepEqual(Object.keys(meta), [
      "task",
      "type",
      "repo",
      "branch",
      "sha",
      "run",
      "plan",
      "retest_of",
      "zephyr_execution",
      "tester",
      "environment",
    ]);
    assert.equal(meta.type, "test-run");
  });

  test("the sections later steps parse are present in order", () => {
    const headings = [...template.matchAll(/^(#{1,3}) (.+)$/gm)].map((match) => `${match[1]} ${match[2]}`);
    assert.deepEqual(headings, ["# Test Run: [run ID]", "## Cases", "## Results", "## Bugs", "## Gaps", "## Summary"]);
  });

  test("case lines pin key and fingerprint, results rows use the fixed columns and values", () => {
    const cases = template.split(/^## Cases$/m)[1].split(/^## /m)[0];
    assert.match(cases, /^- TC-\d{2} -> \S+ \| fp [0-9a-f]{12} \| .+$/m);
    const results = template.split(/^## Results$/m)[1].split(/^## /m)[0];
    const rows = results.split("\n").filter((line) => line.startsWith("|"));
    assert.equal(rows[0], "| Case | Step | Result | Evidence | Comment |");
    assert.ok(rows.length >= 3, "header, separator and an example row");
    for (const row of rows.slice(2)) {
      const cells = row.slice(1, -1).split("|").map((cell) => cell.trim());
      assert.equal(cells.length, 5, row);
      assert.match(cells[0], /^TC-\d{2}$/);
      assert.match(cells[1], /^\d+$/);
      assert.ok(["passed", "failed", "blocked"].includes(cells[2]), cells[2]);
      assert.match(cells[3], /^(evidence\/\d{4}-\d{2}-\d{2}-[a-z]\/tc\d{2}-step\d+\.\w+|none \(.+\))$/);
    }
  });

  const BUG_ITEM = /^- TC-\d{2} step \d+ -> (\S+) \| (created|not created|discarded|linked from \d{4}-\d{2}-\d{2}-[a-z]) \| .+$/;

  test("bug items name case, step, key, status and title", () => {
    const bugs = template.split(/^## Bugs$/m)[1].split(/^## /m)[0];
    const items = bugs.split("\n").filter((line) => line.startsWith("- "));
    assert.ok(items.length >= 1, "an example bug item");
    for (const item of items) assert.match(item, BUG_ITEM);
    for (const status of ["created", "not created", "discarded", "linked from <run ID>"]) {
      assert.ok(bugs.includes(status), `documented status: ${status}`);
    }
  });

  test("the retest field and the aborted status are part of the template", () => {
    assert.match(frontmatter(template).retest_of, /\bnone\b/);
    const summary = template.split(/^## Summary$/m)[1];
    assert.match(summary, /\baborted on YYYY-MM-DD\b/);
    assert.match(summary, /\(passed, failed, blocked, aborted, not run\)/);
  });

  test("the skill writes bug items in the template format and starts retests", () => {
    assert.ok(skill.includes("`create_and_link_bug`"), "create_and_link_bug");
    const written = [...skill.matchAll(/`(- TC-NN step N -> [^`]+)`/g)].map((match) => match[1]);
    const statuses = written.map((item) => item.split(" | ")[1]);
    assert.deepEqual(statuses.sort(), ["created", "discarded", "linked from <retested run ID>", "not created"]);
    for (const item of written) {
      const example = item.replace("TC-NN step N", "TC-01 step 2").replace(/<[^>]+>/g, (slot) =>
        slot === "<retested run ID>" ? "2026-11-25-a" : slot.includes("key") ? "ABC-456" : "Title",
      );
      assert.match(example, BUG_ITEM, item);
    }
    assert.ok(skill.includes("`retest_of`"), "retest_of field");
    assert.ok(skill.includes("`failed` or `aborted`"), "retest suggests failed and aborted cases");
  });

  test("the skill names the run operations, the sync line it parses and the evidence path", () => {
    for (const operation of ["create_test_execution", "set_step_result", "attach_evidence"]) {
      assert.ok(skill.includes(`\`${operation}\``), operation);
    }
    assert.match(skill, /^- TC-\d{2} -> \S+ \| story \S+ \| fp [0-9a-f]{12} \| synced \d{4}-\d{2}-\d{2}$/m);
    assert.ok(skill.includes("`evidence/<run ID>/tcNN-stepN.<ext>`"), "evidence path");
    assert.ok(skill.includes("`YYYY-MM-DD-<letter>`"), "run ID format");
  });

  test("the sync line format is the same in both skills", () => {
    const syncLine = /^- TC-\d{2} -> .+$/m;
    assert.equal(skill.match(syncLine)[0], read("create-test-plan", "SKILL.md").match(syncLine)[0]);
  });
});

describe("shared test-management references", () => {
  const SHARED = join("references", "test-management");
  const owner = "create-test-plan";
  const files = readdirSync(join(SKILLS_ROOT, owner, SHARED)).sort();

  for (const name of TEST_FLOW_SKILLS.filter((skill) => skill !== owner)) {
    test(`${name} carries byte-identical copies of every shared reference`, () => {
      assert.deepEqual(readdirSync(join(SKILLS_ROOT, name, SHARED)).sort(), files);
      for (const file of files) {
        assert.ok(
          readFileSync(join(SKILLS_ROOT, name, SHARED, file)).equals(readFileSync(join(SKILLS_ROOT, owner, SHARED, file))),
          `${name}: ${file} differs from ${owner}`,
        );
      }
    });
  }

  test("shared references link only to files inside the shared folder", () => {
    for (const file of files) {
      const text = read(owner, SHARED, file);
      for (const [, target] of text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
        if (/^[a-z]+:/.test(target)) continue;
        assert.ok(!target.includes("/"), `${file}: ${target} leaves the shared folder`);
        assert.ok(files.includes(target), `${file}: ${target}`);
      }
    }
  });
});

// Task status (structure outline Phase 4): each skill that writes a task
// artifact or starts a stage names its task.ts status call with the state it sets.
describe("task status calls", () => {
  const CALLS = {
    "create-task": "--init",
    "create-research": "--state research",
    "create-design-discussion": "--state design",
    "create-prd": "--state design",
    "create-structure-outline": "--state outline",
    "create-plan": "--state plan",
    "implement-plan": "--state implementing",
    "implement-outline": "--state implementing",
    "run-acceptance": "--state acceptance",
  };

  for (const [name, call] of Object.entries(CALLS)) {
    test(`${name}: names task.ts status ${call}`, () => {
      const skill = read(name, "SKILL.md").replace(/\s+/g, " ");
      assert.ok(skill.includes(`\`bun .agentic-toolkit/bin/task.ts status <task-slug> ${call}\``), `${name}: ${call}`);
      assert.match(skill, /--responsible` or `--assignees` only on explicit user request/, name);
    });
  }
});

// Code repositories per plan phase (structure outline Phase 5): the plan skills and
// the template name the Repositories: line and the Verification: list that later
// steps read.
describe("plan repositories per phase", () => {
  for (const name of ["create-plan", "iterate-plan"]) {
    test(`${name}: names the Repositories: line and the Verification: list`, () => {
      const skill = read(name, "SKILL.md").replace(/\s+/g, " ");
      assert.match(skill, /`Repositories:` line/, name);
      assert.match(skill, /`Verification:` list/, name);
      assert.ok(skill.includes("`` - <repository>: `<command>` ``"), name);
      assert.match(skill, /`Repositories: none`/, name);
    });
  }

  test("the plan template carries both lines in each phase", () => {
    const template = read("create-plan", "references/plan_template.md");
    assert.equal(template.match(/^Repositories: /gm)?.length, 2);
    assert.equal(template.match(/^Verification:$/gm)?.length, 2);
  });
});

// Documentation workspace (E2E findings): create-task captures in the Documentation
// Repo without a task worktree, and create-research reads the own repositories
// under the workspace root only.
describe("documentation workspace guidance", () => {
  const DETECTION = "`bun .agentic-toolkit/bin/workspace.ts status` prints a line starting with `documentation <name> (this repository)`";

  test("create-task captures in tasks/ on the listed branch without a worktree", () => {
    const skill = read("create-task", "SKILL.md").replace(/\s+/g, " ");
    assert.ok(skill.includes(DETECTION), "detection signal");
    assert.ok(skill.includes("capture directly in `tasks/<task-slug>/` on its listed branch"), "capture location");
    assert.ok(skill.includes("Create no task branch and no worktree for the documentation repository"), "no worktree");
    assert.ok(skill.includes("do not run `worktree.ts` during capture"), "no worktree.ts");
    assert.ok(skill.includes("`bun .agentic-toolkit/bin/worktree.ts <task-slug> --repo <repository>`"), "--repo later");
    assert.ok(skill.includes("Never capture a task in a code worktree."), "never in a code worktree");
    assert.ok(skill.includes("Outside a Documentation Repo, when `.agentic-toolkit/bin/worktree.ts` is installed"), "worktree flow scoped");
  });

  test("create-task copies the ticket and adds no content of its own", () => {
    const skill = read("create-task", "SKILL.md").replace(/\s+/g, " ");
    assert.ok(skill.includes("Add no content: no interpretation, summary, rationale, observed state, or open questions"), "no additions");
    assert.ok(skill.includes("Do not open links in the ticket, search the code, or research anything else."), "no research");
    assert.doesNotMatch(read("create-task", "SKILL.md"), /^## (Original Input|Source Material|Initial Understanding|Rationale|Open Questions|References)$/m);
  });

  test("create-research reads own repositories under the workspace root", () => {
    assert.match(read("create-research", "SKILL.md"), /^## Code Repositories in a Documentation Workspace$/m);
    const skill = read("create-research", "SKILL.md").replace(/\s+/g, " ");
    assert.ok(skill.includes(DETECTION), "detection signal");
    assert.ok(skill.includes("the `own` repositories that status lists"), "own repositories");
    assert.ok(skill.includes("`tasks/<task-slug>/status.json` has a `binding`"), "binding");
    assert.ok(skill.includes("`<workspace_root>/worktrees/<repository>/<task-slug>/`"), "bound worktrees");
    assert.ok(skill.includes("`<workspace_root>/repos/<repository>/`"), "main clones");
    assert.ok(skill.includes("Cite code findings as `<repository>@<short commit>:<file>:<line>`"), "citation");
    assert.ok(skill.includes("own repositories are never pinned there"), "not refs.lock");
    assert.ok(skill.includes("setup rerun menu or `--workspace-repo`, not configure-workspaces"), "adding a repository");
    assert.ok(skill.includes("Outside a Documentation Repo, without `refs.lock`, research only the current repository"), "scoped rule");
    assert.ok(skill.includes("never parent folders, other workspaces, or repository remote URLs"), "search scope");
    assert.ok(skill.includes("no `git --git-dir=<remote>` and no fetch for research"), "no remote reads");
  });

  // 1.2.3 retest: research read another task's worktree and worded absence as
  // absolute. Both research skills carry the same section and scope rules.
  for (const name of ["create-research", "iterate-research"]) {
    test(`${name} reads own instructions first, skips other worktrees, words absence locally`, () => {
      assert.match(read(name, "SKILL.md"), /^## Code Repositories in a Documentation Workspace$/m);
      const skill = read(name, "SKILL.md").replace(/\s+/g, " ");
      assert.ok(skill.includes(DETECTION), "detection signal");
      assert.ok(skill.includes("`tasks/<task-slug>/status.json` has a `binding`"), "binding");
      assert.ok(skill.includes("read its own `CLAUDE.md`, `AGENTS.md` or README"), "own instructions first");
      assert.ok(skill.includes("Never search another task's worktree under `<workspace_root>/worktrees/` unless the user names it"), "other worktrees");
      assert.ok(skill.includes("\"not found in this workspace\""), "absence wording");
      assert.ok(skill.includes("add an open question naming possible sources outside the workspace"), "open question");
      assert.ok(!skill.includes("as not in this workspace"), "old absence wording removed");
    });
  }

  test("both research skills share one Documentation Repo section", () => {
    const section = (name) => {
      const text = read(name, "SKILL.md");
      const start = text.indexOf("## Code Repositories in a Documentation Workspace");
      return text.slice(start, text.indexOf("\n## ", start + 1));
    };
    assert.equal(section("iterate-research"), section("create-research"));
  });
});

// Structure outline Phase 4 (D15): every skill and role that changes, commits or
// describes code carries the same Documentation Repo rule block, so the rule applies
// on every host. The block is a section of the skill text, byte-identical everywhere.
const RULE_BLOCK_FILES = [
  ["skills", "implement-plan", "SKILL.md"],
  ["skills", "implement-outline", "SKILL.md"],
  ["skills", "iterate-implementation", "SKILL.md"],
  ["skills", "ci-commit", "SKILL.md"],
  ["skills", "describe-pr", "SKILL.md"],
  ["agents", "implementer-agent.md"],
  ["agents", "tester-agent.md"],
];

describe("Documentation Repo rule block", () => {
  const section = (text) => /^## Documentation Repo Worktrees\n[\s\S]*?(?=^## )/m.exec(text)?.[0];
  const blocks = RULE_BLOCK_FILES.map((parts) => [parts.join("/"), section(readFileSync(join(TOOLKIT, "core", ...parts), "utf8"))]);

  test("each affected skill and the implementer role carry the identical section", () => {
    for (const [name, block] of blocks) assert.ok(block, `${name} has the section`);
    for (const [name, block] of blocks) assert.equal(block, blocks[0][1], `${name} matches ${blocks[0][0]}`);
  });

  test("the section states the per-repository rules", () => {
    const block = blocks[0][1];
    for (const rule of [
      "workspace.ts status",
      "`documentation`",
      "Never guess a path",
      "read AGENTS.md / CLAUDE.md in worktree(repo)",
      "only inside worktree(repo)",
      "always git -C worktree(repo) ...; never a bare git status",
      "change only tasks/<task-slug>/",
      "never tasks/",
      "one separate commit of tasks/<task-slug>/",
      "no push",
      "one per bound repository",
      "never opened as the session folder",
    ]) assert.ok(block.includes(rule), rule);
  });

  test("the section is host-neutral and its files are registered in every host profile", () => {
    for (const host of listHosts()) {
      const profile = loadProfile(host);
      for (const [name] of RULE_BLOCK_FILES.map((parts) => [parts.slice(1).join("/")])) {
        const entry = [...profile.skills, ...profile.roles].some(([key]) => name.includes(key));
        assert.ok(entry, `${host}: ${name} is registered`);
      }
    }
    assert.doesNotMatch(blocks[0][1], /Claude|Copilot|Codex|VS Code/);
  });
});

// A run without a person (task.ts run): both implement skills carry the same
// section and the same test protocol template.
describe("unattended run", () => {
  const SKILLS = ["implement-plan", "implement-outline"];
  const section = (name) => /^## Unattended Run\n[\s\S]*?(?=^## )/m.exec(read(name, "SKILL.md"))?.[0];
  const flat = () => section("implement-plan").replace(/\s+/g, " ");

  test("both implement skills carry the identical section", () => {
    assert.ok(section("implement-plan"), "implement-plan has the section");
    assert.equal(section("implement-outline"), section("implement-plan"));
  });

  test("the section applies only with the hint in the prompt", () => {
    assert.match(flat(), /applies only when the prompt that invoked this skill says `unattended run`/);
    assert.match(flat(), /Without that hint, ignore the whole section/);
  });

  test("the section replaces the places where the skills wait for a person", () => {
    for (const rule of [
      "the prompt is the approval of the plan or outline",
      "do not ask for manual verification or confirmation",
      "the prompt authorizes the code commits",
      "Never push, never open a pull request, and never commit the task folder",
      "The `implementer-agent` ticks no box and sets no ✅",
      "instead of the final answer template",
      "After a phase that did not pass, start no further phase",
    ]) assert.ok(flat().includes(rule), rule);
  });

  test("another agent tests, with at most 2 rounds of correction", () => {
    for (const role of ["`implementer-agent`", "`tester-agent`"]) assert.ok(flat().includes(role), role);
    assert.ok(flat().includes("at most 2 rounds"), "rounds");
    assert.ok(flat().includes("`Verification:` list and every automated checkbox yourself"), "own checks");
  });

  test("the whole suite comes last, once for each commit, and a red one can be corrected", () => {
    for (const rule of [
      "comes last, only when the `tester-agent` reports no `failed` checkbox and every other command is green",
      "Run it once for each commit",
      "A red command counts as a `failed` checkbox: go back to step 4 while a round is left",
      "pass on what the `implementer-agent` reported about checks with a deliberate fault",
    ]) assert.ok(flat().includes(rule), rule);
  });

  test("commit, then test protocol, then check mark", () => {
    const positions = ["6. Commit the code", "7. Write the test protocol", "8. Only for a passed phase"]
      .map((step) => flat().indexOf(step));
    assert.ok(!positions.includes(-1), "all three steps");
    assert.deepEqual([...positions].sort((a, b) => a - b), positions);
  });

  test("the answer has the format that task.ts run reads", () => {
    assert.ok(flat().includes('{"result": "passed | failed | blocked", "reason": "<one sentence that names the phase>"}'));
  });

  test("both skills link the same test protocol template", () => {
    const path = "references/test_protocol_template.md";
    for (const name of SKILLS) assert.ok(section(name).includes(`](${path})`), name);
    assert.equal(read("implement-outline", path), read("implement-plan", path));
    const headings = [...read("implement-plan", path).matchAll(/^(#{2,3}) (.+)$/gm)].map((match) => `${match[1]} ${match[2]}`);
    assert.deepEqual(headings, ["## Phase [N]: [Phase Title]", "### Checked by the agent", "### Open for you", "### Deviations from the plan"]);
  });
});

// Test runs cost most of the time of a phase: the implementer runs the files of its phase,
// the main session the whole suite once before the commit.
describe("no test run twice", () => {
  const flat = (...parts) => readFileSync(join(TOOLKIT, "core", ...parts), "utf8").replace(/\s+/g, " ");
  const includesAll = (text, rules) => { for (const rule of rules) assert.ok(text.includes(rule), rule); };

  test("the implementer runs the test files of its phase and leaves the whole suite to its caller", () => {
    includesAll(flat("agents", "implementer-agent.md"), [
      "run only the test files that this phase or correction adds, changes or affects",
      "Do not run the whole suite",
      "the session that called you runs the whole suite once before the commit",
    ]);
  });

  test("the main session runs the whole suite once, after the test files of the phase are green", () => {
    for (const name of ["implement-plan", "implement-outline"]) {
      includesAll(flat("skills", name, "SKILL.md"), ["are green, run the whole suite once", "Do not repeat it before the commit unless the code has changed since"]);
    }
    includesAll(flat("skills", "iterate-implementation", "SKILL.md"), ["the test files of the fix; when they are green, run the whole suite once before the commit"]);
  });

  test("a test is checked with a deliberate fault at most once, outside the worktree, and the tester reads the evidence", () => {
    includesAll(flat("agents", "implementer-agent.md"), [
      "at most once for each test",
      "into a copy outside the worktree, never into the worktree",
      "Run only this one test, by file and name",
      "Report the fault, the command and the output",
      "only after the test or the code it tests has changed",
    ]);
    includesAll(flat("agents", "tester-agent.md"), ["Do not run the whole suite", "Do not repeat a check with a deliberate fault. Read the evidence"]);
  });
});
