/**
 * Genie talks to Twiggy only through the MCP server, over Streamable HTTP,
 * with the signed-in user's own bearer token: exactly the path Claude Desktop
 * or Cursor take. There is no private shortcut into the commerce code.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { ToolSpec } from "./llm/types.js";

export interface ToolOutcome { ok: boolean; data: any; text: string; duration_ms: number }

export class McpToolClient {
  private constructor(private client: Client, readonly tools: ToolSpec[]) {}

  static async connect(mcpUrl: string, token: string): Promise<McpToolClient> {
    const client = new Client({ name: "genie-web-agent", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    const { tools } = await client.listTools();
    return new McpToolClient(client, tools.map((t) => ({ name: t.name, description: t.description ?? "", input_schema: t.inputSchema as Record<string, unknown> })));
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const started = Date.now();
    try {
      const res: any = await this.client.callTool({ name, arguments: args });
      const text = (res.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
      let data: any = res.structuredContent;
      if (!data) {
        try { data = JSON.parse(text); } catch { data = res.isError ? { error: { code: "INVALID_ARGUMENTS", message: text } } : { text }; }
      }
      return { ok: !res.isError, data, text, duration_ms: Date.now() - started };
    } catch (err: any) {
      // Schema validation failures from the server arrive as protocol errors.
      const data = { error: { code: "INVALID_ARGUMENTS", message: String(err?.message ?? err) } };
      return { ok: false, data, text: JSON.stringify(data), duration_ms: Date.now() - started };
    }
  }

  async close() {
    await this.client.close().catch(() => {});
  }
}
