import type * as acp from "@agentclientprotocol/sdk";
import type { AcpMcpServerInput } from "./types.ts";

export function formatAcpMcpServers(
  servers: AcpMcpServerInput[],
  options?: { allowHttp?: boolean; allowSse?: boolean },
): acp.McpServer[] {
  const allowHttp = options?.allowHttp !== false;
  const allowSse = options?.allowSse !== false;
  const formatted: acp.McpServer[] = [];
  for (const srv of servers) {
    if (srv.enabled === false) continue;
    const name = srv.name.trim();
    if (!name) continue;
    if (srv.transport === "stdio") {
      const command = srv.command?.trim();
      if (!command) continue;
      formatted.push({
        name,
        command,
        args: srv.args ?? [],
        env: Object.entries(srv.env ?? {}).map(([k, v]) => ({ name: k, value: String(v) })),
      });
    } else if (srv.transport === "http" || srv.transport === "sse") {
      if (srv.transport === "http" && !allowHttp) continue;
      if (srv.transport === "sse" && !allowSse) continue;
      const url = srv.url?.trim();
      if (!url) continue;
      formatted.push({
        type: srv.transport,
        name,
        url,
        headers: Object.entries(srv.headers ?? {}).map(([k, v]) => ({
          name: k,
          value: String(v),
        })),
      });
    }
  }
  return formatted;
}
