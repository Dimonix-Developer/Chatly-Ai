# Chatly AI Player

A separate Mineflayer-based player for the Dimonix Fabric Java server.

## Render / Railway

Set the service root directory to `ai-player` and start command to `npm start`.

Variables:
- `MC_HOST=chatlyserver.mcsh.gg` (the bot discovers the endpoint using the `_minecraft._tcp` DNS SRV record; no manual port variable is used)
- `MC_USERNAME=chatly_ai`
- `MC_VERSION=26.4.1`
- `BOT_OWNER=Dimonix`
- `CHATLY_AI_URL=https://chatly-cloud-api-xvqu.onrender.com/v1/chat/completions`
- `CHATLY_AI_MODEL=cht-1`

The service exposes `/health`. It follows the owner by default and understands owner chat commands:
- `следуй за мной`
- `исследуй`
- `стой`
- `chatly_ai <question>`

## Compatibility notes

This service uses the `@wp2508/mineflayer` fork, which declares support for Java 26.4.1 (protocol 779). A Fabric server can still require client-side Fabric mods or custom login/network handshakes; if this server requires those, a protocol bot may be refused and a compatible client-side mod/bridge will be needed. The bot uses an offline-mode nickname, not a Microsoft account, and the server must permit offline bot connections. It has no operator permissions by default.
