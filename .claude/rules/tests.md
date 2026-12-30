---
paths:
  - "src/**/*.test.ts"
  - "src/**/*.test.tsx"
  - "src/test/**"
---

# Tests

Vitest. Anything that touches data runs against a real MongoDB in memory, never against mocked models:

```ts
import { setupTestDb, teardownTestDb, clearCollections } from "@/test/db";
import { makeUser, makeGroup } from "@/test/factories";

beforeAll(setupTestDb);
afterAll(teardownTestDb);
beforeEach(clearCollections);
```

- Test data comes from `src/test/factories`. Missing a field? Add it to that `*Overrides` type.
- Other services are replaced where they enter, in `src/lib/integrations/`:
  `vi.mock("@/lib/integrations/push", () => import("@/test/fakes/push"));`, then read `getPushCalls()`. There are fakes
  for `push` and `storage`.
- `src/test/setup.ts` replaces `firebase-admin`, `next/link`, `next/image` and `next/navigation` for every test.
- Tests run in jsdom. A route that signs or reads a mobile token needs `// @vitest-environment node` as its first line,
  otherwise it fails with "plaintext must be an instance of Uint8Array".
- `src/test/globalSetup.ts` sets the environment variables. A new required one in `src/env.ts` goes there too.
