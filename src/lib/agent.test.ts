import { describe, expect, it } from "vitest";
import { parseExplicitBudget, shouldAskClarifyingQuestion } from "@/lib/agent";

describe("Genie request parsing", () => {
  it("extracts explicit rupee and natural-language budgets", () => {
    expect(parseExplicitBudget("something spicy under ₹300, arrives in 30 minutes")).toBe(300);
    expect(parseExplicitBudget("dessert under 1,500")).toBe(1500);
    expect(parseExplicitBudget("keep the total within Rs. 450")).toBe(450);
  });

  it("does not mistake an ETA limit for a food budget", () => {
    expect(parseExplicitBudget("arrive in under 30 minutes")).toBeUndefined();
  });

  it("asks one clarifying question for vague or context-free follow-ups", () => {
    expect(shouldAskClarifyingQuestion("something nice", true)).toBe(true);
    expect(shouldAskClarifyingQuestion("make it two", true)).toBe(true);
    expect(shouldAskClarifyingQuestion("make it two", false)).toBe(false);
    expect(shouldAskClarifyingQuestion("spicy dosa under 300", true)).toBe(false);
  });
});
