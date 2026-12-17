#!/usr/bin/env bun
import {
  localizationDistribution,
  localize,
  renderLocalizedMarkdown,
} from "./lib/localization.ts";

const usage =
  "Usage: bun scripts/localize.ts plan|check [REPO] or render|render-markdown SOURCE LOCALE [REPO]";

try {
  const owner = await localizationDistribution(import.meta.dir);
  const [command, a, b, c, extra] = process.argv.slice(2);
  if (
    (command === "render" || command === "render-markdown") &&
    a &&
    b &&
    extra === undefined
  ) {
    const result = await localize(c ?? ".", owner, {
      kind: "render",
      locale: b,
      source: a,
    });
    if (command === "render-markdown") {
      if (result.format !== "markdown" || !result.releases) {
        throw new Error("render-markdown is only for Markdown history");
      }
      console.log(renderLocalizedMarkdown(result.releases, result.links));
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
  } else if ((command === "plan" || command === "check") && b === undefined) {
    const result = await localize(a ?? ".", owner, { kind: command });
    console.log(JSON.stringify(result, null, 2));
    if (command === "check" && !result.ok) {
      process.exitCode = 1;
    }
  } else {
    throw new Error(usage);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
