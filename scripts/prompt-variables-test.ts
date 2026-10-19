/**
 * Prompt 变量模板契约测试：
 * 1. 行为用例（提取/合并/填充/解析）；
 * 2. 主进程副本（electron/main/sqlitedb/promptVariables.ts）与渲染层事实源
 *    （src/lib/promptVariables.ts）行为一致性断言——防两处漂移。
 * 运行：pnpm tsx scripts/prompt-variables-test.ts
 */
import * as renderer from "../src/lib/promptVariables";
import * as main from "../electron/main/sqlitedb/promptVariables";

let passed = 0;
let failed = 0;

function check(name: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
  } else {
    failed++;
    console.error(`✗ ${name}\n  expected: ${e}\n  actual:   ${a}`);
  }
}

type Mod = typeof renderer;

function behaviorSuite(mod: Mod, label: string): void {
  const t = (name: string, actual: unknown, expected: unknown) =>
    check(`${label}·${name}`, actual, expected);

  // extractVariables
  t("extract basic", mod.extractVariables("你好 {{name}}，{{age}} 岁"), ["name", "age"]);
  t("extract dedup keeps order", mod.extractVariables("{{b}} {{a}} {{b}}"), ["b", "a"]);
  t("extract chinese name", mod.extractVariables("写一篇{{主题}}的短文"), ["主题"]);
  t("extract dotted/dashed", mod.extractVariables("{{user.name}} {{my-var_1}}"), [
    "user.name",
    "my-var_1",
  ]);
  t("skip triple braces", mod.extractVariables("{{{json}}} {{ok}}"), ["ok"]);
  t("skip js template", mod.extractVariables("${notVar} {{ok}}"), ["ok"]);
  t("skip numeric-leading", mod.extractVariables("{{1bad}} {{ok}}"), ["ok"]);
  t("empty content", mod.extractVariables(""), []);
  t("no vars", mod.extractVariables("plain text"), []);

  // mergeVariablesMeta
  t("merge keeps old meta", mod.mergeVariablesMeta(
    [{ name: "a", label: "甲", defaultValue: "1", required: false }, { name: "x", label: "旧" }],
    ["a", "b"]
  ), [
    { name: "a", label: "甲", defaultValue: "1", required: false },
    { name: "b", required: true },
  ]);
  t("merge empty prev", mod.mergeVariablesMeta([], ["n"]), [{ name: "n", required: true }]);
  t("merge drops removed", mod.mergeVariablesMeta([{ name: "gone" }], []), []);

  // fillTemplate
  t("fill basic", mod.fillTemplate("你好 {{name}}", { name: "世界" }), "你好 世界");
  t("fill keeps missing", mod.fillTemplate("{{a}} {{b}}", { a: "x" }), "x {{b}}");
  t("fill keeps empty value", mod.fillTemplate("{{a}}", { a: "" }), "{{a}}");
  t("fill chinese", mod.fillTemplate("写{{主题}}", { 主题: "秋天" }), "写秋天");

  // parseVariablesMeta
  t("parse valid", mod.parseVariablesMeta('[{"name":"a","label":"甲"}]'), [
    { name: "a", label: "甲", defaultValue: undefined, required: true },
  ]);
  t("parse invalid json", mod.parseVariablesMeta("{bad"), []);
  t("parse non-array", mod.parseVariablesMeta('{"name":"a"}'), []);
  t("parse empty", mod.parseVariablesMeta(""), []);
  t("parse non-string", mod.parseVariablesMeta(123), []);
}

behaviorSuite(renderer, "renderer");
behaviorSuite(main, "main");

console.log(`\nprompt-variables-test: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
