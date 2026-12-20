import { expect, test } from "@playwright/test";

test("taps", () => {
  expect(process.env.GATE_FIXTURE_FAIL ? 1 : 2).toBe(2);
});
