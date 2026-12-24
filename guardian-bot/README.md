# Chatly Guardian

A Mineflayer bot for a Minecraft Java server. It connects using offline-mode identity, answers `Ai-Pong` and `Ai-Pong <question>` in public chat through Chatly AI, and exposes `/health` for service checks.

## Railway variables

- `MC_HOST` — Minecraft server hostname
- `MC_PORT` — Minecraft server port
- `MC_USERNAME` — bot nickname (default `Chatly_Guardian`)
- `MC_VERSION` — Minecraft version (default `1.21.11`)
- `CHATLY_AI_URL` — OpenAI-compatible Chatly endpoint
- `CHATLY_AI_MODEL` — model name (default `glm-4.7-flash`)
- `GUARDIAN_ADMIN` — displayed admin nickname (default `Dimonix`)

## Important limitations

- The bot only connects while the Aternos server is already online. It does not start or keep the server awake.
- Offline-mode usernames are not authenticated and can be impersonated. The bot does not trust chat nickname alone for privileged actions.
- Spectator mode requires an administrator to set it on the server. The bot does not have OP by default.
- It does not automatically ban, kick, or teleport anyone. The Bedrock review room and admin-confirmed teleport still need secure server-side integration and its coordinates or an in-world setup mechanism.
- It can observe protocol-visible chat/entities, not a player's screen or every client-side action. Movement anomalies alone are not proof of cheating.

## Security activity page

Open `/security` on the deployed Guardian service. Enter the existing `GUARDIAN_CONTROL_TOKEN` to view the latest observed player events. The page uses the token only in the current tab and does not ask for Minecraft account passwords.

The service stores up to 500 events in its persistent `/data` volume:
- player join and leave;
- public chat activity (message text is not stored);
- command names (arguments are not stored);
- observed game-mode changes.

The history is not a full server audit. Mineflayer can only observe events while the bot is connected. It does not record every block interaction or client-side action. On an offline-mode server, a username is not proof of account ownership; the same nickname can be impersonated. Do not use this history alone to decide who owns an account or to punish a player.
