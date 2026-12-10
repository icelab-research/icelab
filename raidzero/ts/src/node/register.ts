// zero-code start, like `node -r dd-trace/init`:
//   RAIDZERO_INGEST_KEY=rzi_… OTEL_SERVICE_NAME=api node --import @raidzero/sdk/node/register app.js
// starts the sdk from the environment before the app's own `import`s run, so
// they are instrumented too. with no key it does nothing.

import { init } from "./index";

init();
