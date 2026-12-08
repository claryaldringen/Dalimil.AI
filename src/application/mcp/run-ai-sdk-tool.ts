import type { Tool } from "ai";

/** Runs a tool of the in-app chat directly, without a model. */
export async function runAiSdkTool<Input, Output>(
  tool: Tool<Input, Output>,
  input: Input,
): Promise<Output> {
  if (!tool.execute) throw new Error("Tool has no execute function");
  return (await tool.execute(input, {
    toolCallId: "mcp",
    messages: [],
  })) as Output;
}
