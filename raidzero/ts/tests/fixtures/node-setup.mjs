// what an app passes to `node --import` when it needs options the
// environment can't carry, like `redactPaths`.
import { init } from "@raidzero/sdk/node";

init({ captureConsole: true, redactPaths: ["/invite/:token", "/reset/:token"] });
