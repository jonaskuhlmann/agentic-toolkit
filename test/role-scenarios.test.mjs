// Role scenario guide: structural checks a Markdown linter cannot make. Every
// `/skill-name` the guide mentions is a skill folder in core/skills and is
// registered in every host profile, the README section "Who Runs Which Skill"
// names the guide by path, every `task.ts` subcommand and flag the guide names
// exists in the usage of core/bin/task.ts, every role card is complete, every
// known limit is a follow-up candidate, the relative links (including the BA
// guide) resolve, and the guide keeps its required sections in order.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { listHosts, loadProfile } from "../lib/profiles.mjs";

const TOOLKIT = fileURLToPath(new URL("..", import.meta.url));
const GUIDE_PATH = "docs/role-scenarios.md";
const guide = readFileSync(join(TOOLKIT, GUIDE_PATH), "utf8");
const readme = readFileSync(join(TOOLKIT, "README.md"), "utf8");

/**
 * Skill names the guide invokes as `/name`. A slash that follows a word
 * character, a dot, a slash or an angle bracket is part of a path
 * (`tasks/<slug>/`, `.agentic-toolkit/bin`), not a command.
 */
function invokedSkills(text) {
  return new Set([...text.matchAll(/(?<![\w./<>~-])\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\b/g)].map((match) => match[1]));
}

/** Body of a level-2 section, up to the next level-2 heading. */
function section(text, heading) {
  const parts = text.split(new RegExp(`^## ${heading}$`, "m"));
  assert.equal(parts.length, 2, `exactly one section "## ${heading}"`);
  return parts[1].split(/^## /m)[0];
}

describe("role scenario guide skill names", () => {
  const skills = invokedSkills(guide);

  test("the guide names the skills of both routes", () => {
    for (const name of ["create-task", "create-design-discussion", "iterate-design-discussion", "create-prd", "iterate-prd", "create-test-plan", "run-acceptance"]) {
      assert.ok(skills.has(name), `/${name} is named`);
    }
  });

  test("every /skill-name in the guide is a folder in core/skills", () => {
    for (const name of skills) {
      assert.ok(existsSync(join(TOOLKIT, "core", "skills", name, "SKILL.md")), `/${name} is not a toolkit skill`);
    }
  });

  test("every skill the guide names is registered in each host profile", () => {
    const hosts = listHosts();
    assert.ok(hosts.length > 0, "host profiles exist");
    for (const host of hosts) {
      const profile = loadProfile(host);
      const registered = new Set([...profile.skills, ...profile.optionalSkills].map(([name]) => name));
      for (const name of skills) assert.ok(registered.has(name), `${host}: /${name} is not registered`);
    }
  });
});

describe("iterate-design-discussion resolves open questions one at a time", () => {
  const skill = readFileSync(join(TOOLKIT, "core", "skills", "iterate-design-discussion", "SKILL.md"), "utf8");

  test("the Initial Check offers feedback or the open questions one at a time", () => {
    const body = section(skill, "Initial Check");
    assert.match(body, /^1\. Provide specific feedback or changes to incorporate$/m);
    assert.match(body, /^2\. Resolve the open design questions one at a time\b/m);
    assert.match(body, /Open\s+Questions\s+One\s+at\s+a\s+Time/, "option 2 points to the mode");
  });

  test("the mode asks exactly one question and moves resolved questions", () => {
    const body = section(skill, "Open Questions One at a Time");
    assert.match(body, /"Design Questions"/, "questions come from the Design Questions list");
    assert.match(body, /Exactly one question per message/);
    assert.match(body, /"Resolved Design Questions"/);
    assert.match(body, /options not chosen/);
    assert.match(body, /resolved\s+template/, "ends with the resolved template");
  });

  test("the guide describes the mode where it lists the iterate skills", () => {
    const row = section(guide, "Principles").split("\n").find((line) => line.startsWith("| Design discussion |"));
    assert.ok(row, "Principles table has a design discussion row");
    assert.match(row, /\/iterate-design-discussion/);
    assert.match(row, /\| yes, with option 2 \|$/);
    assert.ok(!section(guide, "Known Limits").includes("iterate-design-discussion"), "no stale known limit");
  });
});

describe("role scenario guide task.ts commands", () => {
  const script = ["task.ts", "task/check.ts"].map((file) => readFileSync(join(TOOLKIT, "core", "bin", ...file.split("/")), "utf8")).join("\n");

  /** Subcommand -> flags, read from the USAGE constant of task.ts. */
  function usage() {
    const block = script.match(/^const USAGE =([\s\S]*?);$/m);
    assert.ok(block, "task.ts has a USAGE constant");
    const commands = new Map();
    for (const [, name, rest] of block[1].matchAll(/task\.ts ([a-z]+)([^"\\]*)/g)) {
      const flags = commands.get(name) ?? new Set();
      for (const [flag] of rest.matchAll(/--[a-z][a-z-]*/g)) flags.add(flag);
      commands.set(name, flags);
    }
    return commands;
  }

  /** Every `task.ts <subcommand> ...` the guide names, up to the end of its code span or line. */
  function guideCommands() {
    return [...guide.matchAll(/task\.ts ([a-z]+)([^`\n|]*)/g)].map(([text, name, rest]) => ({
      text,
      name,
      flags: [...rest.matchAll(/--[a-z][a-z-]*/g)].map(([flag]) => flag),
    }));
  }

  test("the usage lists the subcommands the guide relies on", () => {
    const commands = usage();
    assert.ok(commands.get("status")?.has("--assignees"), "status --assignees");
    assert.ok(commands.has("start"), "start");
    assert.ok(commands.has("check"), "check");
  });

  test("every task.ts subcommand and flag in the guide exists in the usage", () => {
    const commands = usage();
    const named = guideCommands();
    assert.ok(named.length > 0, "the guide names task.ts commands");
    for (const { text, name, flags } of named) {
      assert.ok(commands.has(name), `unknown subcommand in "${text}"`);
      for (const flag of flags) assert.ok(commands.get(name).has(flag), `unknown flag ${flag} in "${text}"`);
    }
  });

  test("the assignee comparison the guide documents matches task.ts check", () => {
    const inspect = script.slice(script.indexOf("export async function inspectTask("));
    const body = inspect.slice(0, inspect.indexOf("\n}\n"));
    assert.match(body, /const user = git\(root, "config", "user\.name"\)\.stdout;/, "check reads git config user.name");
    assert.match(body, /!assignees\.includes\(user\)/, "exact membership in the assignee list");
    assert.match(body, /\(you: \$\{user\}\)/, "the warning names you");
    const placeholders = section(guide, "Principles");
    assert.match(placeholders, /compares the `git config user\.name` of the checkout\s+it runs in with the assignee list, exactly and case-sensitively/);
    assert.match(placeholders, /`\(you: <name>\)`/);
  });

  test("the guide names the handover and the start command", () => {
    const texts = guideCommands().map(({ text }) => text);
    assert.ok(texts.includes("task.ts status <slug> --assignees <dev>"), "handover command");
    assert.ok(texts.includes("task.ts start <slug>"), "start command");
  });
});

describe("role scenario guide role cards and limits", () => {
  const ROLES = ["Product Owner (PO)", "Business Analyst (BA)", "Tester", "Developer (Dev)"];

  /** Body of a level-3 heading inside "## Role Cards", up to the next heading. */
  function card(role) {
    const parts = section(guide, "Role Cards").split(new RegExp(`^### ${role.replace(/[()]/g, "\\$&")}$`, "m"));
    assert.equal(parts.length, 2, `exactly one card "### ${role}"`);
    return parts[1].split(/^#{2,3} /m)[0];
  }

  test("every role card has its steps, its handover and what it confirms", () => {
    for (const role of ROLES) {
      const body = card(role);
      assert.match(body, /^\| When \| Step \| Skill \| Where \|$/m, `${role}: table "When | Step | Skill | Where"`);
      const rows = body.split("\n").filter((line) => line.startsWith("| ") && !/^\| (When|---) /.test(line));
      assert.ok(rows.length > 0, `${role}: at least one step`);
      for (const row of rows) assert.equal(row.split(" | ").length, 4, `${role}: four columns in "${row}"`);
      assert.match(body, /^You hand over to: \S/m, `${role}: "You hand over to:"`);
      assert.match(body, /^You confirm: \S/m, `${role}: "You confirm:"`);
    }
  });

  test("no section is left as a placeholder", () => {
    assert.ok(!guide.includes("Not written yet"), "placeholder text");
    assert.ok(!/later revision/.test(guide), "reference to a later revision");
  });

  test("the test scenarios name the acceptance and rework skills", () => {
    const skills = invokedSkills(guide);
    for (const name of ["run-acceptance", "iterate-implementation", "describe-pr"]) assert.ok(skills.has(name), `/${name} is named`);
  });

  test("every known limit is marked as a follow-up task candidate", () => {
    const items = section(guide, "Known Limits").split(/^- /m).slice(1);
    assert.ok(items.length >= 5, "the known limits from the research are listed");
    for (const item of items) assert.match(item, /Follow-up task\s+candidate\./, `follow-up marker in "${item.slice(0, 40)}"`);
  });
});

describe("role scenario guide links and sections", () => {
  test("the guide links the BA guide, and every relative link resolves", () => {
    const links = [...guide.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map((match) => match[1]).filter((target) => !/^[a-z]+:/.test(target));
    assert.ok(links.includes("../core/skills/create-test-plan/references/ba_guide.md"), "link to the BA guide");
    for (const target of links) assert.ok(existsSync(join(TOOLKIT, "docs", target)), `link target ${target} exists`);
  });

  test('the README section "Who Runs Which Skill" names the guide by path', () => {
    const body = section(readme, "Who Runs Which Skill");
    assert.ok(body.includes(`\`${GUIDE_PATH}\``), `README names ${GUIDE_PATH}`);
    assert.ok(existsSync(join(TOOLKIT, GUIDE_PATH)), `${GUIDE_PATH} exists`);
  });

  test("the guide keeps its required sections in order", () => {
    const headings = [...guide.matchAll(/^(#{1,3}) (.+)$/gm)].map((match) => `${match[1]} ${match[2]}`);
    const required = [
      "# Who Runs Which Skill: Scenarios for PO, BA, Tester and Dev",
      "## Principles",
      "## Roles",
      "## Who Runs Which Skill",
      "## Choosing a Route",
      "## Scenarios",
      "### Scenario A: Simple change",
      "### Scenario B: Complex change",
      "### Handing over to Dev",
      "### Implementation path by setup",
      "### Scenario C: Test and acceptance",
      "### Scenario D: Rework after acceptance",
      "## Role Cards",
      "### Product Owner (PO)",
      "### Business Analyst (BA)",
      "### Tester",
      "### Developer (Dev)",
      "## Known Limits",
    ];
    const positions = required.map((heading) => headings.indexOf(heading));
    for (const [index, position] of positions.entries()) assert.notEqual(position, -1, required[index]);
    assert.deepEqual([...positions].sort((a, b) => a - b), positions, "section order");
  });
});
