/** Where a nudge opens: Ask, on it (app/src/lib/ask-nudge.ts). */
export const nudgeUrl = (id: string) => `/#/ask/nudge/${id}`;
/** Where a Team run's card and push open: Team chat, at its post (lib/team-posts.ts). */
export const teamChatUrl = (postId: number) => `/#/team/chat/${postId}`;
/** Where a sign-in reminder's card and push open: the account's page on Sources (app/src/lib/sources-ask.ts). */
export const accountUrl = (connectorId: string) => `/#/settings/sources?account=${encodeURIComponent(connectorId)}`;
