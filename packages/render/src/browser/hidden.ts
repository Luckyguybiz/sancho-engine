// Models a plan hides (hide_models: "Battery_Film", "Hub.Stage"), resolved like the Studio player does: a name or a
// dotted path from Workspace. A zone part or lamp is hidden when its source path is that model or inside it.

/** Path prefixes of the hidden models, as zone records name them ("Workspace.Hub.Stage"). */
export function hiddenPrefixes(names: readonly string[]): string[] {
  return names.map((n) => n.trim()).filter(Boolean).map((n) => `Workspace.${n}`);
}

export function isHiddenPath(path: string | undefined, prefixes: readonly string[]): boolean {
  return !!path && prefixes.some((h) => path === h || path.startsWith(h + '.'));
}
