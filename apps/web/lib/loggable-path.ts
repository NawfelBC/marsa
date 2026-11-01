/**
 * The path as the request log keeps it: the reset and invite pages carry a live sign-in token in their URL,
 * and their actions post to it, so the token is replaced before anything is written.
 */
export function loggablePath(path: string): string {
  return path.replace(/^\/(login\/reset|invite)\/[^/]+\/?$/, '/$1/[token]');
}
