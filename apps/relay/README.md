# AGY Relay · 自托管云端登录直连中继

`apps/relay` 是零第三方运行时依赖的轻量 Node 22 中继服务，用于让你通过**自有域名 + 自有公网服务器**实现：

- 桌面端主动建立加密反向 WebSocket 隧道（无需公网 IP、无需路由器端口映射、无需 Tailscale/VPN）；
- 手机端（iOS / Android）只需输入中继地址 + 账号密码登录，自动列出名下全部在线电脑并一键直连（完整透传 REST API 与实时 SSE 流）。

## 1. 服务器一键部署（Docker + Caddy 自动 HTTPS）

1. 将域名（如 `relay.example.com`）的 DNS `A` 记录解析到你的公网服务器 IP，确保放行 `80` 和 `443` 端口。
2. 将 `apps/relay` 目录上传到服务器（例如 `/opt/agy-relay`），复制 `.env.example` 为 `.env` 并填写配置：

```env
RELAY_DOMAIN=relay.example.com
RELAY_ADMIN_USER=admin
RELAY_ADMIN_PASS=请换成你的强密码
RELAY_ALLOW_REGISTRATION=false
```

3. 启动服务（Caddy 会自动申请并续期 Let's Encrypt HTTPS 证书）：

```bash
cd /opt/agy-relay
docker compose up -d
```

4. 验证健康检查：

```bash
curl https://relay.example.com/relay/health
# {"ok":true,"service":"agy-relay","onlineHosts":0,"allowRegistration":false}
```

> 如果服务器已占用 80/443（如已有 Nginx），可只运行 `agy-relay` 容器（映射 `127.0.0.1:8787:8787`），并在现有 Nginx 中反代到 `http://127.0.0.1:8787`（记得给 `/relay/agent/ws` 开 WebSocket Upgrade，给 `/t/` 关 `proxy_buffering off` 并设 `proxy_read_timeout 86400s`）。

## 2. 桌面端与手机端连接

1. **桌面端**：打开 AGY Desktop → **设置 → 局域网 WebUI → 云端中继（Relay 登录直连）**，填入 `https://relay.example.com` 与账号密码，点击 **登录并连接云端**。
2. **手机端（iOS / Android）**：打开 AGY Remote，在 **云端账号直连** 页填入同一地址与账号密码，点击 **登录并发现我的电脑**，即可看到在线电脑列表并一键直连。
