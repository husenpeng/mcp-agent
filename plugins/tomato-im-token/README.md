# tomato-im-token

English | [中文](README.zh.md)

Share one sign-in between the Feishu and creator features and renew it before it expires.

- Prepare the sign-in automatically when the Feishu or creator feature opens
- Refresh before expiry, so you never sign in again
- Both features share one session, so a refresh in either takes effect immediately in the other

No extra action is needed after enabling it; the session is maintained in the background.

## Local development

- `IM_BFF_BASE_URL`: the BFF origin the JWT exchange calls (locally `http://127.0.0.1:3000`, for `POST /api/v1/creator-mcp/token`); when unset it falls back to the `TOMATO_WEB_URL` injected by the desktop shell.
- The BFF needs `IM_SERVICE_API_BASE_URL` pointing at the local im_service (for example `http://127.0.0.1:8013`) plus the internal token; im_service needs `CREATOR_MCP_JWT_SECRET` to sign, which a local run can inject explicitly.