import { describe, expect, it } from "vitest";
import { describeError } from "./errors.js";

describe("describeError", () => {
  it("returns a plain Error's message", () => {
    expect(describeError(new Error("smtp down"))).toBe("smtp down");
  });

  it("stringifies non-Error values", () => {
    expect(describeError("plain string")).toBe("plain string");
    expect(describeError(42)).toBe("42");
  });

  it("appends the cause chain, message by message", () => {
    const dns = new Error("getaddrinfo ENOTFOUND smtp.example.com");
    const connect = new Error("connect failed", { cause: dns });
    const wrapper = new Error("Failed to send \"entry-1.epub\"", { cause: connect });

    expect(describeError(wrapper)).toBe(
      'Failed to send "entry-1.epub": connect failed: getaddrinfo ENOTFOUND smtp.example.com',
    );
  });

  it("stops on a circular cause chain instead of looping forever", () => {
    const a: Error & { cause?: unknown } = new Error("a");
    const b: Error & { cause?: unknown } = new Error("b", { cause: a });
    a.cause = b; // circular

    expect(describeError(a)).toBe("a: b");
  });
});
