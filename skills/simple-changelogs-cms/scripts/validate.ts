#!/usr/bin/env bun
import { resolve } from "node:path";
import { localize } from "./lib/localization.ts";
import { validateRepository } from "./lib/schema.ts";

const root = resolve(process.argv[2] ?? process.cwd());
const errors = await validateRepository(root);
try {
  const result = await localize(root, "cms", { kind: "check" });
  if (result.work && result.problems) {
    errors.push(
      ...result.problems,
      ...result.work.map(
        ({ source, locale, id, status }) =>
          `${source}/${locale}: ${id} (${status})`
      )
    );
  }
} catch (error) {
  errors.push(error instanceof Error ? error.message : String(error));
}

if (errors.length > 0) {
  for (const error of errors) {
    console.error(error);
  }
  process.exitCode = 1;
} else {
  console.log(`CMS changelog validation passed: ${root}`);
}
