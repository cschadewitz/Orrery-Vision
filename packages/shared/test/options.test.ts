import { describe, expect, it } from "vitest";
import { isAlwaysOption, visibleOptions } from "../src/options.js";

describe("always options", () => {
  it("hides standing grants and keeps one-time choices", () => {
    const options = [
      { id: "allow", label: "Allow once" },
      { id: "deny", label: "Deny" },
      { id: "allow_always", label: "Allow always" },
      { id: "ok", label: "Always allow this command" },
    ];
    expect(options.filter(isAlwaysOption).map((option) => option.id)).toEqual(["allow_always", "ok"]);
    expect(visibleOptions(options).map((option) => option.id)).toEqual(["allow", "deny"]);
  });
});
