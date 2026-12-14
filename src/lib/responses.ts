/** MCP tool content builders. */

export function textResult(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

/** JSON text for every client, plus the same object as `structuredContent` for tools with an output schema. */
export function structuredResult(data: Record<string, unknown>) {
  return { ...textResult(data), structuredContent: data };
}

export function errorResult(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true as const };
}

export type ToolResult = ReturnType<typeof textResult> | ReturnType<typeof structuredResult> | ReturnType<typeof errorResult>;
