// What a customer reads when an action fails (components/loading-button.tsx messageOf): the shop's own message, or
// a readable fallback in place of the browser's English errors.
import { describe, expect, it } from "vitest";
import { DEFAULT_ACTION_ERROR, messageOf } from "@/components/loading-button";

describe("messageOf", () => {
  it("shows the message the shop wrote", () => {
    expect(messageOf(new Error("Falta una foto"), "x")).toBe("Falta una foto");
  });

  it("never shows a browser error: no connection, an answer that is not JSON, an aborted request", () => {
    let notJson: unknown;
    try { JSON.parse("<html>"); } catch (reason) { notJson = reason; }
    for (const reason of [new TypeError("Failed to fetch"), notJson, new DOMException("The user aborted a request.", "AbortError")]) expect(messageOf(reason, "Inténtalo de nuevo")).toBe("Inténtalo de nuevo");
  });

  it("falls back for anything without a readable message", () => {
    expect(messageOf(new Error(""))).toBe(DEFAULT_ACTION_ERROR);
    expect(messageOf("nope")).toBe(DEFAULT_ACTION_ERROR);
    expect(messageOf(new Error("x".repeat(300)))).toBe(DEFAULT_ACTION_ERROR);
  });
});
