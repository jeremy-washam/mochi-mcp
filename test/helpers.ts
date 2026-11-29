/** Parses an MCP HTTP response (JSON or a single SSE message) into the JSON-RPC message. */
export async function rpcResult(res: Response): Promise<any> {
  const text = await res.text();
  const data = text.trim().startsWith("{")
    ? text
    : text.split("\n").find((l) => l.startsWith("data:"))!.slice(5);
  return JSON.parse(data);
}

export function rpcRequest(url: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
      Host: new URL(url).host,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

export const initializeBody = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
};
