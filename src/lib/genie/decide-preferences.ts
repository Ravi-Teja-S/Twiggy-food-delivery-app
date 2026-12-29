import { readSarvamStream } from "./sarvam";
import { preferenceTool, updatePreferences } from "./preferences";
import type { ShoppingCycleState } from "../shopping-constraints";

export async function decidePreferences(
  text: string, current: ShoppingCycleState, signal: AbortSignal,
) {
  const decision = await readSarvamStream([
    { role: "system", content: [
      "Interpret only the latest diner message. Call update_preferences exactly once. Choose intent first. A request for food with a specific spice level is change_preferences with spice mild or spicy. Questions about how hot the dishes are are compare_dishes. Questions about limits or reasons for missing results are explain_filters. Requests for a list of restaurants are browse_restaurants. Omit other fields unless explicitly setting or changing a preference.",
      "A request for different heat is a change, including a follow-up at the same restaurant. A question about heat, comparison, dish name, order quantity, menu inquiry or hypothetical cost is not a preference. Do not interpret numbers in IDs or prices as limits. Do not infer vegetarian diet from a dish name. Preserve existing restrictions unless explicitly changed.",
    ].join("\n") },
    { role: "user", content: text },
  ], signal, [preferenceTool], "required");
  const [call] = decision.toolCalls;
  if (decision.toolCalls.length !== 1 || call?.name !== "update_preferences") {
    throw new Error("I couldn't verify your preferences. Please repeat your request.");
  }
  const { next, intent } = updatePreferences(current, JSON.parse(call.arguments));
  return { next, intent, promptTokens: decision.promptTokens, completionTokens: decision.completionTokens };
}
