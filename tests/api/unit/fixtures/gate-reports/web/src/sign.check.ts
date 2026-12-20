import { expect, it } from "vitest";

import { sign } from "./sign";

it("names a positive number", () => {
  expect(sign(2)).toBe("positive");
});

it("names a negative number", () => {
  expect(sign(-2)).toBe(process.env.GATE_FIXTURE_FAIL ? "wrong" : "negative");
});
