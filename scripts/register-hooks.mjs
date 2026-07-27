// Installs the resolve hook used by `npm run test:scrape`.
// Kept separate from ts-hooks.mjs because `register()` must run in the main
// thread before the module graph the hook is meant to affect is loaded.
import { register } from "node:module";
import { pathToFileURL } from "node:url";

register("./ts-hooks.mjs", pathToFileURL(import.meta.filename));
