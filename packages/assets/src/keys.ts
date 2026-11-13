// File stem of an asset in the library, the same in Node and in the browser:
// rbxassetid://123 and http://www.roblox.com/asset/?id=123 -> 123, union:123 -> union_123, rbxasset://a/b.mesh -> a_b.mesh.
export function libraryKey(id: string): string {
  const u = /^union:(?:.*id=)?(\d+)$/.exec(id);
  if (u) return `union_${u[1]}`;
  const m = /(?:id=|rbxassetid:\/\/)(\d+)/.exec(id);
  if (m) return m[1];
  return id.replace(/^rbxasset:\/\//, '').replace(/^union:/, 'union_').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '_');
}
