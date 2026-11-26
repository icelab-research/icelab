import { expect, test } from "bun:test";
import {
  IceLabMedia,
  IceLabMediaError,
  IceLabMediaPollTimeoutError,
  IceLabMediaRequestTimeoutError,
  RaidzeroMedia,
  RaidzeroMediaError,
  RaidzeroMediaPollTimeoutError,
  RaidzeroMediaRequestTimeoutError,
} from "../src/index.js";

test("ice lab and legacy constructors keep their identities", () => {
  expect(IceLabMedia).toBe(RaidzeroMedia);
  expect(IceLabMediaError).toBe(RaidzeroMediaError);
  expect(IceLabMediaPollTimeoutError).toBe(RaidzeroMediaPollTimeoutError);
  expect(IceLabMediaRequestTimeoutError).toBe(RaidzeroMediaRequestTimeoutError);
});
